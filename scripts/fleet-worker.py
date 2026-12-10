#!/usr/bin/env python3
"""Standalone fleet-check sync worker (Python 3 stdlib only, zero pip deps).

Polls a fleet-check server (e.g. deployed on Vercel) for queued sync jobs,
runs script_fetch_only.py either locally (when running on gor@debian) or over
SSH (when running on a VPN laptop), extracts only the columns fleet-check uses,
and uploads the compact JSON records back to /api/sync/worker.
"""
import argparse
import io
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

_COL_RE = re.compile(r"^([A-Z]+)")


def _local_tag(tag):
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _col_index(letters):
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _find_sheet_path(zf, preferred_name="Bots"):
    names = set(zf.namelist())
    if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        rel_id = None
        for el in wb.iter():
            if _local_tag(el.tag) == "sheet" and el.attrib.get("name") == preferred_name:
                for k, v in el.attrib.items():
                    if k == "id" or k.endswith("}id"):
                        rel_id = v
                        break
                break
        if rel_id:
            rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
            for el in rels.iter():
                if _local_tag(el.tag) == "Relationship" and el.attrib.get("Id") == rel_id:
                    target = (el.attrib.get("Target") or "").lstrip("/")
                    if target and not target.startswith("xl/"):
                        target = "xl/" + target
                    if target in names:
                        return target
    sheets = [
        zf.getinfo(n)
        for n in names
        if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)
    ]
    if not sheets:
        raise RuntimeError("No worksheet found inside Excel file.")
    sheets.sort(key=lambda info: info.file_size, reverse=True)
    return sheets[0].filename


def _load_shared_strings(zf):
    if "xl/sharedStrings.xml" not in zf.namelist():
        return None
    shared = []
    with zf.open("xl/sharedStrings.xml") as f:
        for event, elem in ET.iterparse(f, events=("end",)):
            if _local_tag(elem.tag) == "si":
                parts = []
                for sub in elem.iter():
                    if _local_tag(sub.tag) == "t" and sub.text:
                        parts.append(sub.text)
                shared.append("".join(parts))
                elem.clear()
    return shared


def _cell_value(cell_elem, shared):
    t = cell_elem.attrib.get("t", "n")
    if t == "inlineStr":
        parts = []
        for sub in cell_elem.iter():
            if _local_tag(sub.tag) == "t" and sub.text:
                parts.append(sub.text)
        return "".join(parts)
    val = None
    for sub in cell_elem:
        if _local_tag(sub.tag) == "v":
            val = sub.text or ""
            break
    if val is None or val == "":
        return ""
    if t == "s":
        try:
            return shared[int(val)] if shared else ""
        except (ValueError, IndexError):
            return ""
    if t == "b":
        return "TRUE" if val == "1" else "FALSE"
    return val


def parse_xlsx_bytes(xlsx_bytes, wanted_columns, wanted_prefixes):
    """Stream-parse an .xlsx buffer and keep only columns fleet-check needs."""
    wanted_set = set(wanted_columns or [])
    prefixes = tuple(wanted_prefixes or [])

    def is_wanted(name):
        return bool(name) and (name in wanted_set or name.startswith(prefixes))

    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as zf:
        sheet_path = _find_sheet_path(zf)
        shared = _load_shared_strings(zf)

        idx_name = None
        all_names = []
        seen_names = set()
        records = []

        with zf.open(sheet_path) as f:
            for event, elem in ET.iterparse(f, events=("end",)):
                if _local_tag(elem.tag) != "row":
                    continue
                is_header = idx_name is None
                if is_header:
                    idx_name = {}
                    rec = None
                else:
                    rec = {}

                for cell in elem:
                    if _local_tag(cell.tag) != "c":
                        continue
                    ref = cell.attrib.get("r", "")
                    m = _COL_RE.match(ref)
                    if not m:
                        continue
                    cidx = _col_index(m.group(1))
                    val = _cell_value(cell, shared)
                    if is_header:
                        if val:
                            if val not in seen_names:
                                seen_names.add(val)
                                all_names.append(val)
                            if is_wanted(val):
                                idx_name[cidx] = val
                    else:
                        col = idx_name.get(cidx)
                        if col is not None and val != "":
                            rec[col] = val

                if not is_header and rec and str(rec.get("id", "")).strip():
                    records.append(rec)
                elem.clear()

    if not idx_name:
        raise RuntimeError("No known columns found in Excel header row.")
    if not records:
        raise RuntimeError("No bot rows found in Excel file.")

    return records, all_names


def api_post(base_url, token, payload, timeout=30):
    url = base_url.rstrip("/") + "/api/sync/worker"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "fleet-check-worker/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code}: {body[:300]}") from e


def _remote_path_expr(p):
    if p == "~":
        return '"$HOME"'
    if p.startswith("~/"):
        return '"$HOME"/' + shlex.quote(p[2:])
    return shlex.quote(p)


class SshContext:
    def __init__(self, args):
        self.args = args
        self.temp_dir = tempfile.mkdtemp(prefix="fleet-worker-ssh-")
        if os.name != "nt":
            os.chmod(self.temp_dir, 0o700)
        self.key_copy = None
        self.askpass_path = None

        if args.key_path:
            kp = os.path.expanduser(args.key_path)
            if not os.path.exists(kp):
                raise RuntimeError(f"SSH key not found: {kp}")
            self.key_copy = os.path.join(self.temp_dir, "jump_key")
            shutil.copyfile(kp, self.key_copy)
            if os.name != "nt":
                os.chmod(self.key_copy, 0o600)

        if args.target_pass:
            if os.name == "nt":
                self.askpass_path = os.path.join(self.temp_dir, "askpass.cmd")
                with open(self.askpass_path, "w", encoding="utf-8") as f:
                    f.write("@echo off\r\necho %FLEET_SSH_PASS%\r\n")
            else:
                self.askpass_path = os.path.join(self.temp_dir, "askpass.sh")
                with open(self.askpass_path, "w", encoding="utf-8") as f:
                    f.write('#!/bin/sh\nprintf "%s\\n" "$FLEET_SSH_PASS"\n')
                os.chmod(self.askpass_path, 0o700)

    def ssh_cmd(self, remote_cmd):
        a = self.args
        cmd = [
            "ssh",
            "-T",
            "-e", "none",
            "-p", str(a.target_port),
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=30",
            "-o", "ServerAliveInterval=15",
            "-o", "ServerAliveCountMax=3",
        ]
        if a.jump_host:
            proxy = [
                "ssh",
                "-p", str(a.jump_port),
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=accept-new",
                "-o", "ConnectTimeout=12",
            ]
            if self.key_copy:
                proxy.extend(["-i", shlex.quote(self.key_copy) if os.name != "nt" else f'"{self.key_copy}"'])
            proxy.extend(["-W", "%h:%p", f"{a.jump_user}@{a.jump_host}"])
            cmd.extend(["-o", f"ProxyCommand={' '.join(proxy)}"])

        if a.target_pass:
            cmd.extend([
                "-o", "PreferredAuthentications=password",
                "-o", "PubkeyAuthentication=no",
                "-o", "NumberOfPasswordPrompts=1",
            ])
        elif self.key_copy and not a.jump_host:
            cmd.extend(["-i", self.key_copy, "-o", "BatchMode=yes"])

        cmd.extend([f"{a.target_user}@{a.target_host}", remote_cmd])
        return cmd

    def env(self):
        env = os.environ.copy()
        if self.askpass_path:
            env["SSH_ASKPASS"] = self.askpass_path
            env["SSH_ASKPASS_REQUIRE"] = "force"
            env["DISPLAY"] = env.get("DISPLAY") or ":0"
            env["FLEET_SSH_PASS"] = self.args.target_pass
        return env

    def close(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)


def stream_process_with_updates(cmd, env, cwd, args, job_id, phase):
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        cwd=cwd,
        env=env,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    pending_lines = []
    lock = threading.Lock()
    cancelled = threading.Event()
    done = threading.Event()

    def reader():
        try:
            for line in proc.stdout:
                line = line.rstrip("\r\n")
                if line:
                    print(line, flush=True)
                    with lock:
                        pending_lines.append(line)
        finally:
            done.set()

    t = threading.Thread(target=reader, daemon=True)
    t.start()

    while not done.is_set():
        time.sleep(1.5)
        with lock:
            batch = pending_lines[:]
            pending_lines.clear()
        try:
            res = api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": phase,
                "logsAppend": batch,
            })
            if res.get("cancelled"):
                cancelled.set()
                proc.terminate()
                break
        except Exception as e:
            print(f"[worker] log flush warning: {e}", file=sys.stderr)

    t.join(timeout=5)
    rc = proc.wait()
    with lock:
        tail = pending_lines[:]
        pending_lines.clear()
    if tail:
        try:
            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": phase,
                "logsAppend": tail,
            })
        except Exception:
            pass

    if cancelled.is_set():
        raise RuntimeError("Job cancelled from web UI.")
    if rc != 0:
        raise RuntimeError(f"Script exited with code {rc}.")


def run_job(args, job_payload):
    job = job_payload["job"]
    job_id = job["id"]
    wanted_cols = job_payload.get("wantedColumns") or []
    wanted_prefixes = job_payload.get("wantedPrefixes") or []

    ssh_ctx = None
    try:
        if args.mode == "local":
            script_path = os.path.expanduser(args.script)
            excel_path = os.path.expanduser(args.excel)
            if not os.path.exists(script_path):
                raise RuntimeError(f"Script not found: {script_path}")

            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": "running_script",
                "logsAppend": [f"Running {script_path} locally on {args.worker_name}..."],
            })
            stream_process_with_updates(
                [sys.executable, "-u", script_path],
                os.environ.copy(),
                os.path.dirname(script_path) or None,
                args,
                job_id,
                "running_script",
            )
            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": "parsing",
                "logsAppend": [f"Reading {excel_path}..."],
            })
            with open(excel_path, "rb") as f:
                xlsx_bytes = f.read()
            file_name = os.path.basename(excel_path) or "bot_details_fetch.xlsx"
        else:
            ssh_ctx = SshContext(args)
            script_dir = os.path.posix.dirname(args.script)
            script_name = os.path.posix.basename(args.script)
            inner = f"cd {_remote_path_expr(script_dir)} && python3 -u {shlex.quote(script_name)}"
            remote_cmd = f"bash -lc {shlex.quote(inner)}"

            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": "running_script",
                "logsAppend": [f"Connecting via SSH to {args.target_user}@{args.target_host}..."],
            })
            stream_process_with_updates(
                ssh_ctx.ssh_cmd(remote_cmd),
                ssh_ctx.env(),
                None,
                args,
                job_id,
                "running_script",
            )
            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "phase": "downloading_excel",
                "logsAppend": [f"Downloading {args.excel}..."],
            })
            dl_cmd = f"sh -c {shlex.quote(f'cat {_remote_path_expr(args.excel)}')}"
            res = subprocess.run(
                ssh_ctx.ssh_cmd(dl_cmd),
                env=ssh_ctx.env(),
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=120,
            )
            if res.returncode != 0:
                err_txt = res.stderr.decode("utf-8", errors="replace").strip()
                raise RuntimeError(f"Failed to download Excel over SSH: {err_txt or res.returncode}")
            xlsx_bytes = res.stdout
            file_name = os.path.posix.basename(args.excel) or "bot_details_fetch.xlsx"

        if not xlsx_bytes:
            raise RuntimeError("Generated Excel file is empty.")

        api_post(args.url, args.token, {
            "action": "update",
            "jobId": job_id,
            "workerName": args.worker_name,
            "script": args.script,
            "phase": "parsing",
            "logsAppend": [f"Extracting fleet columns from {len(xlsx_bytes) / (1024 * 1024):.2f} MB sheet..."],
        })
        records, column_names = parse_xlsx_bytes(xlsx_bytes, wanted_cols, wanted_prefixes)

        api_post(args.url, args.token, {
            "action": "update",
            "jobId": job_id,
            "workerName": args.worker_name,
            "script": args.script,
            "status": "completed",
            "fileName": file_name,
            "records": records,
            "columnNames": column_names,
            "logsAppend": [f"Uploaded {len(records)} bot(s) ({len(column_names)} columns)."],
        }, timeout=60)
        print(f"[worker] Job #{job_id} completed ({len(records)} bots).", flush=True)
    except Exception as exc:
        print(f"[worker] Job #{job_id} failed: {exc}", file=sys.stderr, flush=True)
        try:
            api_post(args.url, args.token, {
                "action": "update",
                "jobId": job_id,
                "workerName": args.worker_name,
                "script": args.script,
                "status": "failed",
                "error": str(exc),
            })
        except Exception:
            pass
    finally:
        if ssh_ctx is not None:
            ssh_ctx.close()


def main():
    p = argparse.ArgumentParser(description="fleet-check remote sync worker")
    p.add_argument("--url", default=os.getenv("FLEET_SYNC_URL", ""), help="Base URL of fleet-check app (e.g. https://your-app.vercel.app)")
    p.add_argument("--token", default=os.getenv("FLEET_SYNC_TOKEN") or os.getenv("ADMIN_TOKEN", ""), help="FLEET_SYNC_TOKEN / ADMIN_TOKEN")
    p.add_argument("--mode", choices=["local", "ssh"], default=os.getenv("FLEET_WORKER_MODE", "local"))
    p.add_argument("--worker-name", default=os.getenv("FLEET_WORKER_NAME", socket.gethostname()))
    p.add_argument("--script", default=os.getenv("FLEET_REMOTE_SCRIPT", "~/helper_scripts/script_fetch_only.py"))
    p.add_argument("--excel", default=os.getenv("FLEET_REMOTE_EXCEL", "~/helper_scripts/bot_details_fetch.xlsx"))
    p.add_argument("--poll-sec", type=float, default=3.0)
    # SSH-mode flags
    p.add_argument("--jump-user", default=os.getenv("FLEET_SSH_JUMP_USER", ""))
    p.add_argument("--jump-host", default=os.getenv("FLEET_SSH_JUMP_HOST", ""))
    p.add_argument("--jump-port", type=int, default=int(os.getenv("FLEET_SSH_JUMP_PORT", "22")))
    p.add_argument("--key-path", default=os.getenv("FLEET_SSH_KEY_PATH", ""))
    p.add_argument("--target-user", default=os.getenv("FLEET_SSH_TARGET_USER", ""))
    p.add_argument("--target-host", default=os.getenv("FLEET_SSH_TARGET_HOST", ""))
    p.add_argument("--target-port", type=int, default=int(os.getenv("FLEET_SSH_TARGET_PORT", "22")))
    p.add_argument("--target-pass", default=os.getenv("FLEET_SSH_TARGET_PASS", ""))
    args = p.parse_args()

    if not args.url or not args.token:
        p.error("--url and --token (or FLEET_SYNC_URL and FLEET_SYNC_TOKEN) are required.")
    if args.mode == "ssh" and (not args.target_host or not args.target_user):
        p.error("--target-host and --target-user are required in ssh mode.")

    print(f"[worker] Started '{args.worker_name}' (mode={args.mode}) polling {args.url}", flush=True)
    while True:
        try:
            payload = api_post(args.url, args.token, {
                "action": "poll",
                "workerName": args.worker_name,
                "script": args.script,
            })
            if payload.get("job"):
                print(f"[worker] Picked up job #{payload['job']['id']}", flush=True)
                run_job(args, payload)
                continue
        except KeyboardInterrupt:
            print("\n[worker] Stopped.", flush=True)
            break
        except Exception as e:
            print(f"[worker] Poll error: {e}", file=sys.stderr, flush=True)
        time.sleep(args.poll_sec)


if __name__ == "__main__":
    main()

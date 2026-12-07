"""Bot Fleet Check — local read-only Flask backend for bot_details_fetch.xlsx."""

from collections import Counter
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import threading
import time
import xml.parsers.expat
import zipfile

from flask import Flask, jsonify, render_template, request
from werkzeug.utils import secure_filename

# ==============================================================================
# CONFIGURATION BLOCK
# ==============================================================================
BASE_DIR = Path(__file__).resolve().parent
CONFIG = {
    "XLSX_CANDIDATE_PATHS": [
        os.environ.get("BOT_XLSX_PATH", "").strip(),
        str(BASE_DIR.parent / "bot_details_fetch.xlsx"),
        str(BASE_DIR / "bot_details_fetch.xlsx"),
        str(Path.home() / "Downloads" / "bot_details_fetch.xlsx"),
    ],
    "RUNS_DIR": BASE_DIR / "runs",
    "SHEET_NAME": "Bots",
    "EXPECTED_PLC_IP": "10.70.0.76",
    "DEFAULT_DISK_THRESHOLD": 85.0,
    "CRITICAL_DISK_PCT": 95.0,
    "DEFAULT_RAM_THRESHOLD": 85.0,
    "CELL_DISPLAY_LIMIT": 300,
    "HOST": "127.0.0.1",
    "PORT": int(os.environ.get("PORT", "5050")),
}

DEFAULT_VISIBLE_COLUMNS = [
    "id",
    "type",
    "ip",
    "vda_version",
    "fw_differs",
    "bot_time_local",
    "map_group",
    "map_modified",
    "plc_status",
    "plc_ab_master_ip",
    "ram_use",
    "disk_use",
    "forward_top_speed",
]

COMPUTED_COLUMN_META = [
    {"name": "type", "label": "Type", "group": "Identity"},
    {"name": "fw_differs", "label": "FW components", "group": "Firmware versions"},
    {"name": "plc_status", "label": "PLC configured", "group": "PLC"},
    {"name": "ram_use", "label": "RAM in use", "group": "System"},
    {"name": "disk_use", "label": "Disk use", "group": "System"},
    {"name": "forward_top_speed", "label": "Forward top speed", "group": "Speed (BOOTS)"},
]

COMPUTED_COLUMN_NAMES = {c["name"] for c in COMPUTED_COLUMN_META}

IDENTITY_COLS = {
    "id", "ip", "api_version", "vda_version", "collected_at",
    "vv_description", "speed_config_dir", "speed_config_error",
    "firmware_configs_error", "camera_configs_raw",
}
TIME_COLS = {"bot_time_local", "bot_time_utc", "time_drift_sec", "ntp_synced", "time_error"}
FW_VERSIONS_PREFIX = "fw.PTS.basic_info.versions."
HTM_SPEED_COL = "speed.M5FBOOTS.common_configs.movement_parameters.without_load.forward_top_speed"
VTM_SPEED_COL = "speed.C56BOOTS.common_configs.movement_parameters.without_load.forward_top_speed"

NUL_RE = re.compile(rb"\x00")
CTRL_RE = re.compile(rb"[\x01-\x08\x0b\x0c\x0e-\x1f]")
PCT_ALL_RE = re.compile(r"\((\d+(?:\.\d+)?)%\)")
PCT_ROOT_FB_RE = re.compile(r"use=(\d+(?:\.\d+)?)%")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 128 * 1024 * 1024  # 128 MB max upload

_CACHE_LOCK = threading.Lock()
_ACTIVE_PATH: Path | None = None
_PARSED_CACHE: dict[str, dict] = {}


def resolve_initial_xlsx_path() -> Path:
    """Find the active xlsx path from CONFIG or the latest saved run."""
    for candidate in CONFIG["XLSX_CANDIDATE_PATHS"]:
        if candidate:
            p = Path(candidate).expanduser()
            if p.is_file():
                return p
    runs_dir: Path = CONFIG["RUNS_DIR"]
    if runs_dir.is_dir():
        runs = sorted(runs_dir.glob("*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
        if runs:
            return runs[0]
    searched = [c for c in CONFIG["XLSX_CANDIDATE_PATHS"] if c]
    raise FileNotFoundError(f"bot_details_fetch.xlsx not found. Searched: {', '.join(searched)}")


def _sanitize_xml_chunk(chunk: bytes) -> bytes:
    """Replace NUL bytes with U+2400 ('␀') and strip invalid XML 1.0 control bytes."""
    if b"\x00" in chunk:
        chunk = NUL_RE.sub("␀".encode("utf-8"), chunk)
    return CTRL_RE.sub(b"", chunk)


def _col_index_to_letters(idx: int) -> str:
    out = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def _find_sheet_zip_path(zf: zipfile.ZipFile, sheet_name: str) -> str:
    """Resolve the worksheet XML path for sheet_name inside the xlsx archive."""
    default_path = "xl/worksheets/sheet1.xml"
    if "xl/workbook.xml" not in zf.namelist():
        return default_path

    rel_id = None
    parser = xml.parsers.expat.ParserCreate()

    def on_start(tag, attrs):
        nonlocal rel_id
        if tag.split("}")[-1] == "sheet" and attrs.get("name") == sheet_name:
            for k, v in attrs.items():
                if k.endswith(":id") or k == "r:id":
                    rel_id = v

    parser.StartElementHandler = on_start
    parser.Parse(_sanitize_xml_chunk(zf.read("xl/workbook.xml")), True)
    if not rel_id or "xl/_rels/workbook.xml.rels" not in zf.namelist():
        return default_path

    target = None
    rel_parser = xml.parsers.expat.ParserCreate()

    def on_rel_start(tag, attrs):
        nonlocal target
        if tag.split("}")[-1] == "Relationship" and attrs.get("Id") == rel_id:
            target = attrs.get("Target")

    rel_parser.StartElementHandler = on_rel_start
    rel_parser.Parse(_sanitize_xml_chunk(zf.read("xl/_rels/workbook.xml.rels")), True)
    if not target:
        return default_path
    normalized = target.lstrip("/")
    if not normalized.startswith("xl/"):
        normalized = f"xl/{normalized}"
    return normalized if normalized in zf.namelist() else default_path


def _load_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    strings: list[str] = []
    in_si = False
    in_t = False
    buf: list[str] = []
    parser = xml.parsers.expat.ParserCreate()

    def on_start(tag, _attrs):
        nonlocal in_si, in_t, buf
        local = tag.split("}")[-1]
        if local == "si":
            in_si = True
            buf = []
        elif local == "t" and in_si:
            in_t = True

    def on_char(data):
        if in_t:
            buf.append(data)

    def on_end(tag):
        nonlocal in_si, in_t
        local = tag.split("}")[-1]
        if local == "t":
            in_t = False
        elif local == "si" and in_si:
            strings.append("".join(buf))
            in_si = False

    parser.StartElementHandler = on_start
    parser.CharacterDataHandler = on_char
    parser.EndElementHandler = on_end

    with zf.open("xl/sharedStrings.xml") as f:
        while True:
            chunk = f.read(262144)
            if not chunk:
                break
            parser.Parse(_sanitize_xml_chunk(chunk), False)
        parser.Parse(b"", True)
    return strings


def _classify_column_group(name: str) -> str:
    """Assign each column name to a UI picker group."""
    if name in IDENTITY_COLS:
        return "Identity"
    if name in TIME_COLS:
        return "Time"
    if name.startswith(FW_VERSIONS_PREFIX):
        return "Firmware versions"
    if name.startswith("map_"):
        return "Map"
    if name.startswith("plc_"):
        return "PLC"
    if name.startswith("sys."):
        return "System"
    if name.startswith("app_"):
        return "Apps"
    if name.startswith("speed."):
        parts = name.split(".")
        variant = parts[1] if len(parts) > 1 else "other"
        return f"Speed ({variant})"
    if name.startswith("cam."):
        return "Camera"
    if name.startswith("fw."):
        parts = name.split(".")
        if len(parts) >= 3:
            return f"Firmware ({parts[1]}.{parts[2]})"
        if len(parts) == 2:
            return f"Firmware ({parts[1]})"
        return "Firmware (other)"
    return "Other"


def safe_float(val: str | None) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("unknown", "dead_bot", "nan", "none", "null", "n/a"):
        return None
    if s.upper().startswith("ERROR"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_disk_max_pct(disk_all: str, disk_root: str) -> float | None:
    """Extract the highest percent from sys.disk_all (or sys.disk_root fallback)."""
    pcts: list[float] = []
    if disk_all and not disk_all.upper().startswith("ERROR"):
        for m in PCT_ALL_RE.finditer(disk_all):
            v = safe_float(m.group(1))
            if v is not None:
                pcts.append(v)
    if not pcts and disk_root and not disk_root.upper().startswith("ERROR"):
        m = PCT_ROOT_FB_RE.search(disk_root)
        if m:
            v = safe_float(m.group(1))
            if v is not None:
                pcts.append(v)
    return max(pcts) if pcts else None


def _id_sort_key(bot_id: str) -> tuple[int, int | str]:
    return (0, int(bot_id)) if bot_id.isdigit() else (1, bot_id)


def _cap_text(text: str, limit: int | None = None) -> str:
    lim = limit or CONFIG["CELL_DISPLAY_LIMIT"]
    if len(text) <= lim:
        return text
    return text[: lim - 1] + "…"


def read_xlsx_sparse(path: Path) -> dict:
    """
    Tolerant streaming xlsx reader that parses all columns into sparse per-row dicts.
    Replaces NUL characters with '␀' and never fails on malformed control chars.
    """
    t0 = time.perf_counter()
    with zipfile.ZipFile(path, "r") as zf:
        sheet_xml_path = _find_sheet_zip_path(zf, CONFIG["SHEET_NAME"])
        shared_strings = _load_shared_strings(zf)

        headers: list[str] = []
        col_to_idx: dict[str, int] = {}
        rows: list[dict[int, str]] = []
        filled_counts: Counter[int] = Counter()

        row_num = 0
        col_seq = 0
        cur_row: dict[int, str] = {}
        cell_col = ""
        cell_type = ""
        in_val = False
        buf: list[str] = []

        parser = xml.parsers.expat.ParserCreate()

        def on_start(tag, attrs):
            nonlocal row_num, col_seq, cur_row, cell_col, cell_type, in_val, buf
            local = tag.split("}")[-1]
            if local == "row":
                r_attr = attrs.get("r")
                row_num = int(r_attr) if r_attr else row_num + 1
                col_seq = 0
                cur_row = {}
            elif local == "c":
                col_seq += 1
                ref = attrs.get("r", "")
                cell_col = ref.rstrip("0123456789") if ref else _col_index_to_letters(col_seq)
                cell_type = attrs.get("t", "")
                buf = []
                in_val = False
            elif local in ("v", "t"):
                in_val = True

        def on_char(data):
            if in_val:
                buf.append(data)

        def on_end(tag):
            nonlocal in_val
            local = tag.split("}")[-1]
            if local in ("v", "t"):
                in_val = False
            elif local == "c":
                val = "".join(buf)
                if cell_type == "s" and val.isdigit():
                    s_idx = int(val)
                    val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                val = val.replace("\x00", "␀").strip()
                if row_num == 1:
                    idx = len(headers)
                    headers.append(val)
                    col_to_idx[cell_col] = idx
                elif val != "":
                    idx = col_to_idx.get(cell_col)
                    if idx is not None:
                        cur_row[idx] = val
                        filled_counts[idx] += 1
            elif local == "row" and row_num > 1:
                if cur_row:
                    rows.append(cur_row)

        parser.StartElementHandler = on_start
        parser.CharacterDataHandler = on_char
        parser.EndElementHandler = on_end

        with zf.open(sheet_xml_path) as f:
            while True:
                chunk = f.read(262144)
                if not chunk:
                    break
                parser.Parse(_sanitize_xml_chunk(chunk), False)
            parser.Parse(b"", True)

    header_idx = {name: i for i, name in enumerate(headers) if name}
    if "id" not in header_idx:
        raise ValueError("Invalid sheet: required 'id' column not found on 'Bots' sheet.")

    return _build_parsed_dataset(path, headers, header_idx, rows, filled_counts, time.perf_counter() - t0)


def _build_parsed_dataset(
    path: Path,
    headers: list[str],
    header_idx: dict[str, int],
    rows: list[dict[int, str]],
    filled_counts: Counter[int],
    parse_sec: float,
) -> dict:
    """Compute per-type baselines, derived bot fields, and column catalog."""
    stat = path.stat()
    mtime_dt = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).astimezone()

    def get_raw(row: dict[int, str], col_name: str) -> str:
        idx = header_idx.get(col_name)
        return row.get(idx, "") if idx is not None else ""

    fw_cols = sorted(name for name in header_idx if name.startswith(FW_VERSIONS_PREFIX))

    # First pass: extract base fields
    prelim_bots: list[dict] = []
    for r_i, raw in enumerate(rows):
        bot_id = get_raw(raw, "id") or f"row-{r_i + 1}"
        api_version = get_raw(raw, "api_version") or "unknown"
        bot_type = "HTM" if api_version.upper().startswith("HTM") else "VTM"
        raw_bot_status = get_raw(raw, "bot_status")
        vda_version = get_raw(raw, "vda_version") or "unknown"
        is_dead = raw_bot_status == "dead_bot" or vda_version == "dead_bot"

        plc_raw_cfg = get_raw(raw, "plc_configured")
        plc_ip = get_raw(raw, "plc_ab_master_ip")
        if is_dead:
            plc_status = "n/a"
        elif plc_raw_cfg.lower() == "unknown" or plc_ip.lower() == "unknown":
            plc_status = "unknown"
        elif plc_ip.strip() == CONFIG["EXPECTED_PLC_IP"]:
            plc_status = "yes"
        else:
            plc_status = "no"

        fw_error = get_raw(raw, "firmware_configs_error")
        speed_col = HTM_SPEED_COL if bot_type == "HTM" else VTM_SPEED_COL
        fwd_speed = safe_float(get_raw(raw, speed_col))

        ram_use = safe_float(get_raw(raw, "sys.mem_used_pct"))
        disk_use = parse_disk_max_pct(get_raw(raw, "sys.disk_all"), get_raw(raw, "sys.disk_root"))

        size_num = safe_float(get_raw(raw, "map_size_bytes"))

        prelim_bots.append({
            "raw_row": raw,
            "id": bot_id,
            "type": bot_type,
            "ip": get_raw(raw, "ip") or "unknown",
            "api_version": api_version,
            "vda_version": vda_version,
            "is_dead": is_dead,
            "collected_at": get_raw(raw, "collected_at") or "unknown",
            "bot_time_local": get_raw(raw, "bot_time_local") or "unknown",
            "bot_time_utc": get_raw(raw, "bot_time_utc") or "unknown",
            "time_drift_sec": safe_float(get_raw(raw, "time_drift_sec")),
            "ntp_synced": get_raw(raw, "ntp_synced") or "unknown",
            "map_status": get_raw(raw, "map_status") or "unknown",
            "map_group": get_raw(raw, "map_group") or "unknown",
            "map_md5": get_raw(raw, "map_md5") or "unknown",
            "map_modified": get_raw(raw, "map_modified") or "unknown",
            "map_size_bytes": int(size_num) if size_num is not None else None,
            "plc_status": plc_status,
            "plc_ab_master_ip": plc_ip or ("n/a" if is_dead else "unknown"),
            "ram_use": ram_use,
            "disk_use": disk_use,
            "forward_top_speed": fwd_speed,
            "fw_error": fw_error,
        })

    # Compute per-type usual values among reachable bots
    usual_vda: dict[str, str | None] = {}
    usual_map_md5: dict[str, str | None] = {}
    usual_speed: dict[str, float | None] = {}
    usual_fw: dict[str, dict[str, str]] = {"HTM": {}, "VTM": {}}

    for typ in ("HTM", "VTM"):
        reach = [b for b in prelim_bots if b["type"] == typ and not b["is_dead"]]

        vdas = Counter(b["vda_version"] for b in reach if b["vda_version"] not in ("unknown", "dead_bot"))
        usual_vda[typ] = vdas.most_common(1)[0][0] if vdas else None

        maps = Counter(b["map_md5"] for b in reach if b["map_status"] == "ok" and b["map_md5"] not in ("unknown", ""))
        usual_map_md5[typ] = maps.most_common(1)[0][0] if maps else None

        spds = Counter(b["forward_top_speed"] for b in reach if b["forward_top_speed"] is not None)
        usual_speed[typ] = spds.most_common(1)[0][0] if spds else None

        # FW usual: most common value among readable bots of type (when at least one bot has the component)
        readable = [b for b in reach if not (b["fw_error"] and b["fw_error"] != "dead_bot")]
        if readable:
            for fw_col in fw_cols:
                vals = Counter(
                    get_raw(b["raw_row"], fw_col) or ""
                    for b in readable
                )
                if any(v != "" for v in vals):
                    usual_fw[typ][fw_col] = vals.most_common(1)[0][0]

    # Second pass: compute VDA and FW diff details per bot
    fw_component_diff_counts: Counter[str] = Counter()
    for b in prelim_bots:
        typ = b["type"]
        u_vda = usual_vda.get(typ)
        if b["is_dead"]:
            b["vda_status"] = "n/a"
            b["vda_unusual"] = False
        elif b["vda_version"] in ("unknown", "dead_bot"):
            b["vda_status"] = "unknown"
            b["vda_unusual"] = False
        elif u_vda and b["vda_version"] != u_vda:
            b["vda_status"] = "differs"
            b["vda_unusual"] = True
        else:
            b["vda_status"] = "match"
            b["vda_unusual"] = False

        if b["is_dead"]:
            b["fw_status"] = "n/a"
            b["fw_diff_count"] = 0
            b["fw_diffs"] = []
            b["fw_differs"] = "n/a"
        elif b["fw_error"] and b["fw_error"] != "dead_bot":
            b["fw_status"] = "unreadable"
            b["fw_diff_count"] = 0
            b["fw_diffs"] = []
            b["fw_differs"] = "unreadable"
        else:
            diffs = []
            for fw_col, usual_val in usual_fw[typ].items():
                actual_val = get_raw(b["raw_row"], fw_col)
                if actual_val != usual_val:
                    short_name = fw_col[len(FW_VERSIONS_PREFIX):]
                    diffs.append({
                        "component": short_name,
                        "value": actual_val or "missing",
                        "usual": usual_val or "absent (not installed)",
                    })
                    fw_component_diff_counts[short_name] += 1
            b["fw_diffs"] = diffs
            b["fw_diff_count"] = len(diffs)
            b["fw_status"] = "differs" if diffs else "match"
            b["fw_differs"] = f"{len(diffs)} differ" if diffs else "all match"

    prelim_bots.sort(key=lambda b: _id_sort_key(b["id"]))
    bot_by_id = {b["id"]: b for b in prelim_bots}

    # Build column catalog (computed + all raw sheet columns)
    total_bots = len(prelim_bots)
    columns_catalog = []
    seen_catalog_names = set()
    for cm in COMPUTED_COLUMN_META:
        columns_catalog.append({
            "name": cm["name"],
            "label": cm["label"],
            "group": cm["group"],
            "filled": total_bots,
            "total": total_bots,
            "is_default": cm["name"] in DEFAULT_VISIBLE_COLUMNS,
            "is_computed": True,
        })
        seen_catalog_names.add(cm["name"])

    for idx, col_name in enumerate(headers):
        if not col_name or col_name == "bot_status" or col_name in seen_catalog_names:
            continue
        seen_catalog_names.add(col_name)
        columns_catalog.append({
            "name": col_name,
            "label": col_name,
            "group": _classify_column_group(col_name),
            "filled": filled_counts.get(idx, 0),
            "total": total_bots,
            "is_default": col_name in DEFAULT_VISIBLE_COLUMNS,
            "is_computed": False,
        })

    return {
        "meta": {
            "file_name": path.name,
            "file_path": str(path),
            "mtime_ns": stat.st_mtime_ns,
            "size": stat.st_size,
            "last_modified_iso": mtime_dt.isoformat(timespec="seconds"),
            "last_modified_display": mtime_dt.strftime("%Y-%m-%d %H:%M:%S %Z"),
            "parse_ms": round(parse_sec * 1000),
            "total_columns": len(headers),
            "total_bots": total_bots,
        },
        "baselines": {
            "usual_vda": usual_vda,
            "usual_map_md5": usual_map_md5,
            "usual_speed": usual_speed,
            "usual_fw": usual_fw,
            "fw_component_diff_counts": dict(fw_component_diff_counts.most_common()),
        },
        "headers": headers,
        "header_idx": header_idx,
        "fw_cols": fw_cols,
        "bots": prelim_bots,
        "bot_by_id": bot_by_id,
        "columns_catalog": columns_catalog,
    }


def evaluate_bot_alerts(bot: dict, baselines: dict, disk_thresh: float, ram_thresh: float) -> list[dict]:
    """Evaluate all alert rules for one bot against current thresholds."""
    alerts: list[dict] = []
    typ = bot["type"]

    if bot["is_dead"]:
        alerts.append({"code": "dead_bot", "severity": "critical", "text": "dead_bot (SSH failed)"})
        return alerts

    if bot["disk_use"] is not None and bot["disk_use"] > disk_thresh:
        sev = "critical" if bot["disk_use"] >= CONFIG["CRITICAL_DISK_PCT"] else "warning"
        alerts.append({
            "code": "disk_high",
            "severity": sev,
            "text": f"disk {bot['disk_use']:.0f}% (> {disk_thresh:.0f}%)",
        })

    if bot["ram_use"] is not None and bot["ram_use"] > ram_thresh:
        alerts.append({
            "code": "ram_high",
            "severity": "warning",
            "text": f"RAM {bot['ram_use']:.1f}% (> {ram_thresh:.0f}%)",
        })

    usual_md5 = baselines["usual_map_md5"].get(typ)
    if bot["map_status"] != "ok":
        sev = "critical" if bot["map_status"] == "missing" else "warning"
        alerts.append({
            "code": "map_issue",
            "severity": sev,
            "text": f"map_status = {bot['map_status']} (group {bot['map_group']})",
        })
    elif usual_md5 and bot["map_md5"] != usual_md5:
        alerts.append({
            "code": "map_unusual",
            "severity": "warning",
            "text": f"map differs from {typ} usual (group {bot['map_group']})",
        })

    if bot["plc_status"] in ("no", "unknown"):
        ip_note = bot["plc_ab_master_ip"] if bot["plc_ab_master_ip"] != "unknown" else "empty/unknown"
        alerts.append({
            "code": "plc_issue",
            "severity": "warning",
            "text": f"PLC {bot['plc_status']} ({ip_note})",
        })

    u_vda = baselines["usual_vda"].get(typ)
    if u_vda and bot["vda_version"] not in ("unknown", "dead_bot") and bot["vda_version"] != u_vda:
        alerts.append({
            "code": "vda_unusual",
            "severity": "warning",
            "text": f"VDA {bot['vda_version']} != {u_vda}",
        })

    if bot["fw_status"] == "unreadable":
        alerts.append({"code": "fw_unreadable", "severity": "warning", "text": "firmware unreadable"})
    elif bot["fw_diff_count"] > 0:
        alerts.append({
            "code": "fw_differs",
            "severity": "warning",
            "text": f"{bot['fw_diff_count']} FW component(s) differ",
        })

    u_spd = baselines["usual_speed"].get(typ)
    if u_spd is not None and bot["forward_top_speed"] is not None and bot["forward_top_speed"] != u_spd:
        alerts.append({
            "code": "speed_unusual",
            "severity": "warning",
            "text": f"speed {bot['forward_top_speed']:g} != {u_spd:g}",
        })

    return alerts


def get_dataset(force_reload: bool = False) -> dict:
    """Return cached parsed dataset, auto-reloading if the underlying xlsx file changed."""
    global _ACTIVE_PATH
    with _CACHE_LOCK:
        if _ACTIVE_PATH is None or not _ACTIVE_PATH.is_file():
            _ACTIVE_PATH = resolve_initial_xlsx_path()
        path = _ACTIVE_PATH
        stat = path.stat()
        key = str(path)
        cached = _PARSED_CACHE.get(key)
        if (
            force_reload
            or cached is None
            or cached["meta"]["mtime_ns"] != stat.st_mtime_ns
            or cached["meta"]["size"] != stat.st_size
        ):
            cached = read_xlsx_sparse(path)
            _PARSED_CACHE[key] = cached
        return cached


def _list_saved_runs() -> list[dict]:
    """List saved xlsx runs in RUNS_DIR (plus active file if outside RUNS_DIR)."""
    runs_dir: Path = CONFIG["RUNS_DIR"]
    items = []
    seen_paths = set()
    if runs_dir.is_dir():
        for p in sorted(runs_dir.glob("*.xlsx"), key=lambda x: x.stat().st_mtime, reverse=True):
            st = p.stat()
            dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).astimezone()
            items.append({
                "name": p.name,
                "path": str(p),
                "size_mb": round(st.st_size / (1024 * 1024), 2),
                "modified_display": dt.strftime("%Y-%m-%d %H:%M:%S %Z"),
                "in_runs": True,
            })
            seen_paths.add(str(p.resolve()))
    if _ACTIVE_PATH and _ACTIVE_PATH.is_file() and str(_ACTIVE_PATH.resolve()) not in seen_paths:
        st = _ACTIVE_PATH.stat()
        dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).astimezone()
        items.insert(0, {
            "name": _ACTIVE_PATH.name,
            "path": str(_ACTIVE_PATH),
            "size_mb": round(st.st_size / (1024 * 1024), 2),
            "modified_display": dt.strftime("%Y-%m-%d %H:%M:%S %Z"),
            "in_runs": False,
        })
    return items


def _cell_value_for_column(dataset: dict, bot: dict, col_name: str, cap: bool = True):
    """Retrieve computed or raw cell value for a single column of a bot."""
    if col_name in COMPUTED_COLUMN_NAMES:
        val = bot.get(col_name)
        return val
    idx = dataset["header_idx"].get(col_name)
    if idx is None:
        return ""
    raw_val = bot["raw_row"].get(idx, "")
    return _cap_text(raw_val) if cap else raw_val


def _parse_thresholds() -> tuple[float, float]:
    disk_t = safe_float(request.args.get("disk_thresh"))
    ram_t = safe_float(request.args.get("ram_thresh"))
    return (
        disk_t if disk_t is not None else CONFIG["DEFAULT_DISK_THRESHOLD"],
        ram_t if ram_t is not None else CONFIG["DEFAULT_RAM_THRESHOLD"],
    )


def _bot_summary_dict(bot: dict, alerts: list[dict], baselines: dict) -> dict:
    typ = bot["type"]
    usual_md5 = baselines["usual_map_md5"].get(typ)
    map_unusual = (not bot["is_dead"]) and (
        bot["map_status"] != "ok" or (usual_md5 is not None and bot["map_md5"] != usual_md5)
    )
    return {
        "id": bot["id"],
        "type": typ,
        "ip": bot["ip"],
        "vda_version": bot["vda_version"],
        "vda_status": bot["vda_status"],
        "vda_unusual": bot["vda_unusual"],
        "usual_vda": baselines["usual_vda"].get(typ),
        "is_dead": bot["is_dead"],
        "fw_status": bot["fw_status"],
        "fw_diff_count": bot["fw_diff_count"],
        "fw_differs": bot["fw_differs"],
        "fw_diff_components": [d["component"] for d in bot["fw_diffs"]],
        "fw_diffs": bot["fw_diffs"],
        "bot_time_local": bot["bot_time_local"],
        "map_status": bot["map_status"],
        "map_group": bot["map_group"],
        "map_md5": bot["map_md5"],
        "map_modified": bot["map_modified"],
        "map_size_bytes": bot["map_size_bytes"],
        "map_unusual": map_unusual,
        "plc_status": bot["plc_status"],
        "plc_ab_master_ip": bot["plc_ab_master_ip"],
        "ram_use": bot["ram_use"],
        "disk_use": bot["disk_use"],
        "forward_top_speed": bot["forward_top_speed"],
        "alerts": alerts,
        "alert_count": len(alerts),
        "has_critical": any(a["severity"] == "critical" for a in alerts),
    }


def _filter_bots(summaries: list[dict]) -> list[dict]:
    typ = request.args.get("type", "all").upper()
    vda = request.args.get("vda", "all")
    search = request.args.get("search", "").strip().lower()
    only_alerts = request.args.get("only_alerts", "0") in ("1", "true", "yes")
    only_fw = request.args.get("only_fw", "0") in ("1", "true", "yes")
    only_vda = request.args.get("only_vda", "0") in ("1", "true", "yes")
    fw_comp = request.args.get("fw_comp", "").strip()

    out = []
    for b in summaries:
        if typ in ("HTM", "VTM") and b["type"] != typ:
            continue
        if vda != "all" and b["vda_version"] != vda:
            continue
        if only_alerts and b["alert_count"] == 0:
            continue
        if only_fw and not (b["fw_diff_count"] > 0 or b["fw_status"] == "unreadable"):
            continue
        if only_vda and not b["vda_unusual"]:
            continue
        if fw_comp and fw_comp not in b["fw_diff_components"]:
            continue
        if search:
            if search not in b["id"].lower() and search not in b["ip"].lower():
                continue
        out.append(b)
    return out


def _sort_key_value(val, sort_col: str):
    if sort_col == "id":
        s = str(val or "")
        return (0, int(s), "") if s.isdigit() else (1, 0, s)
    if val is None or val == "" or val in ("unknown", "n/a"):
        return (2, 0.0, "")
    if isinstance(val, (int, float)):
        return (0, float(val), "")
    num = safe_float(str(val))
    if num is not None and re.fullmatch(r"[-+]?\d+(?:\.\d+)?", str(val).strip()):
        return (0, num, "")
    return (1, 0.0, str(val).lower())


@app.route("/")
def index():
    return render_template("index.html")


def _compute_kpis(bots: list[dict]) -> dict:
    """Compute the 5 KPI card counts for a given (possibly filtered) list of bot summaries."""
    total = len(bots)
    htm_count = sum(1 for b in bots if b["type"] == "HTM")
    vtm_count = sum(1 for b in bots if b["type"] == "VTM")
    dead_count = sum(1 for b in bots if b["is_dead"])
    reachable_count = total - dead_count
    fw_wrong_bots = sum(1 for b in bots if b["fw_status"] == "differs")
    fw_unreadable_bots = sum(1 for b in bots if b["fw_status"] == "unreadable")
    fw_diff_bots = fw_wrong_bots + fw_unreadable_bots
    map_unusual_bots = sum(1 for b in bots if b["map_unusual"])
    plc_yes = sum(1 for b in bots if b["plc_status"] == "yes")
    plc_no = sum(1 for b in bots if b["plc_status"] == "no")
    plc_other = total - plc_yes - plc_no
    return {
        "total": total,
        "reachable": reachable_count,
        "htm": htm_count,
        "vtm": vtm_count,
        "dead": dead_count,
        "fw_differs": fw_diff_bots,
        "fw_wrong": fw_wrong_bots,
        "fw_unreadable": fw_unreadable_bots,
        "map_unusual": map_unusual_bots,
        "plc_yes": plc_yes,
        "plc_no": plc_no,
        "plc_other": plc_other,
    }


@app.route("/api/kpis")
def api_kpis():
    """Return KPI card counts filtered by type and vda query parameters."""
    try:
        ds = get_dataset()
        disk_t, ram_t = _parse_thresholds()
        baselines = ds["baselines"]
        summaries = [
            _bot_summary_dict(b, evaluate_bot_alerts(b, baselines, disk_t, ram_t), baselines)
            for b in ds["bots"]
        ]
        filtered = _filter_bots(summaries)
        return jsonify({
            "type": request.args.get("type", "all").upper() if request.args.get("type", "all").upper() in ("HTM", "VTM") else "all",
            "vda": request.args.get("vda", "all"),
            "kpis": _compute_kpis(filtered),
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/bots")
def api_bots():
    """Return summary rows, KPIs, baselines, map groups, and analysis chart datasets."""
    try:
        ds = get_dataset(force_reload=request.args.get("reload") == "1")
        disk_t, ram_t = _parse_thresholds()
        baselines = ds["baselines"]

        summaries = []
        for b in ds["bots"]:
            alerts = evaluate_bot_alerts(b, baselines, disk_t, ram_t)
            summaries.append(_bot_summary_dict(b, alerts, baselines))

        kpis = _compute_kpis(_filter_bots(summaries))

        # Map tab aggregation per type
        map_tables = {}
        for typ in ("HTM", "VTM"):
            typ_bots = [b for b in summaries if b["type"] == typ]
            u_md5 = baselines["usual_map_md5"].get(typ)
            groups: dict[tuple[str, str], list[dict]] = {}
            non_ok_bots = []
            dead_bots = []
            for b in typ_bots:
                if b["is_dead"]:
                    dead_bots.append({"id": b["id"], "ip": b["ip"]})
                    continue
                if b["map_status"] != "ok":
                    non_ok_bots.append({
                        "id": b["id"],
                        "ip": b["ip"],
                        "map_status": b["map_status"],
                        "map_group": b["map_group"],
                    })
                key = (b["map_md5"], b["map_group"])
                groups.setdefault(key, []).append(b)

            rows_out = []
            for (md5, mgrp), grp_bots in sorted(groups.items(), key=lambda kv: -len(kv[1])):
                mods = sorted(b["map_modified"] for b in grp_bots if b["map_modified"] != "unknown")
                mod_range = (
                    mods[0] if len(mods) == 1
                    else (f"{mods[0]} .. {mods[-1]}" if mods else "unknown")
                )
                sizes = [b["map_size_bytes"] for b in grp_bots if b["map_size_bytes"] is not None]
                rows_out.append({
                    "map_group": mgrp,
                    "map_md5": md5,
                    "is_usual": md5 == u_md5,
                    "count": len(grp_bots),
                    "size_bytes": sizes[0] if sizes else None,
                    "modified_range": mod_range,
                    "bots": [{"id": x["id"], "ip": x["ip"], "status": x["map_status"]} for x in grp_bots],
                })
            map_tables[typ] = {
                "usual_md5": u_md5,
                "distinct_maps": rows_out,
                "non_ok_bots": non_ok_bots,
                "dead_bots": dead_bots,
            }

        # Speed distribution per type
        speed_dist = {}
        for typ in ("HTM", "VTM"):
            u_spd = baselines["usual_speed"].get(typ)
            typ_reach = [b for b in summaries if b["type"] == typ and not b["is_dead"]]
            counts = Counter(
                "unknown" if b["forward_top_speed"] is None else f"{b['forward_top_speed']:g}"
                for b in typ_reach
            )
            u_str = f"{u_spd:g}" if u_spd is not None else None
            speed_dist[typ] = {
                "usual": u_str,
                "bars": [
                    {"value": val, "count": cnt, "is_usual": val == u_str}
                    for val, cnt in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
                ],
            }

        # FW & VDA per-type health breakdown
        fw_vda_report = {}
        for typ in ("HTM", "VTM"):
            typ_bots = [b for b in ds["bots"] if b["type"] == typ]
            typ_reach = [b for b in typ_bots if not b["is_dead"]]
            u_vda = baselines["usual_vda"].get(typ)

            vda_groups: dict[str, list[dict]] = {}
            for b in typ_reach:
                vda_groups.setdefault(b["vda_version"], []).append(b)
            vda_versions_out = []
            for ver, grp in sorted(vda_groups.items(), key=lambda kv: (kv[0] != u_vda, -len(kv[1]), kv[0])):
                is_usual_vda = ver == u_vda
                vda_versions_out.append({
                    "version": ver,
                    "count": len(grp),
                    "is_usual": is_usual_vda,
                    "bots": [] if is_usual_vda else [{"id": x["id"], "ip": x["ip"]} for x in grp],
                })
            vda_match_cnt = sum(1 for b in typ_reach if not b["vda_unusual"] and b["vda_version"] not in ("unknown", "dead_bot"))
            vda_wrong_cnt = sum(1 for b in typ_reach if b["vda_unusual"])

            readable_bots = [b for b in typ_reach if b["fw_status"] != "unreadable"]
            unreadable_bots = [
                {"id": b["id"], "ip": b["ip"], "vda_version": b["vda_version"], "fw_error": b["fw_error"]}
                for b in typ_reach if b["fw_status"] == "unreadable"
            ]
            differs_bots = [
                {
                    "id": b["id"],
                    "ip": b["ip"],
                    "vda_version": b["vda_version"],
                    "fw_diff_count": b["fw_diff_count"],
                    "fw_diffs": b["fw_diffs"],
                }
                for b in readable_bots if b["fw_status"] == "differs"
            ]

            comp_rows = []
            for fw_col, usual_val in baselines["usual_fw"].get(typ, {}).items():
                short_name = fw_col[len(FW_VERSIONS_PREFIX):]
                idx = ds["header_idx"][fw_col]
                variants_map: dict[str, list[dict]] = {}
                for b in readable_bots:
                    val = b["raw_row"].get(idx, "")
                    variants_map.setdefault(val, []).append(b)
                usual_cnt = len(variants_map.get(usual_val, []))
                wrong_cnt = len(readable_bots) - usual_cnt
                variants_out = []
                for val, grp in sorted(variants_map.items(), key=lambda kv: (kv[0] != usual_val, -len(kv[1]), kv[0])):
                    is_u = val == usual_val
                    variants_out.append({
                        "value": val or "absent (not installed)",
                        "count": len(grp),
                        "is_usual": is_u,
                        "bots": [] if is_u else [{"id": x["id"], "ip": x["ip"]} for x in grp],
                    })
                comp_rows.append({
                    "component": short_name,
                    "usual": usual_val or "absent (not installed)",
                    "usual_count": usual_cnt,
                    "wrong_count": wrong_cnt,
                    "has_diff": wrong_cnt > 0,
                    "variants": variants_out,
                })
            comp_rows.sort(key=lambda c: (not c["has_diff"], -c["wrong_count"], c["component"]))

            fw_vda_report[typ] = {
                "vda": {
                    "usual": u_vda,
                    "reachable_count": len(typ_reach),
                    "match_count": vda_match_cnt,
                    "wrong_count": vda_wrong_cnt,
                    "versions": vda_versions_out,
                },
                "fw": {
                    "readable_count": len(readable_bots),
                    "match_count": len(readable_bots) - len(differs_bots),
                    "differs_count": len(differs_bots),
                    "unreadable_count": len(unreadable_bots),
                    "differs_bots": differs_bots,
                    "unreadable_bots": unreadable_bots,
                    "components": comp_rows,
                },
            }

        top_disks = [
            {"id": b["id"], "ip": b["ip"], "type": b["type"], "value": b["disk_use"]}
            for b in sorted(
                [x for x in summaries if x["disk_use"] is not None],
                key=lambda x: (-x["disk_use"], _id_sort_key(x["id"])),
            )[:12]
        ]
        top_ram = [
            {"id": b["id"], "ip": b["ip"], "type": b["type"], "value": b["ram_use"]}
            for b in sorted(
                [x for x in summaries if x["ram_use"] is not None],
                key=lambda x: (-x["ram_use"], _id_sort_key(x["id"])),
            )[:12]
        ]

        return jsonify({
            "meta": ds["meta"],
            "config": {
                "expected_plc_ip": CONFIG["EXPECTED_PLC_IP"],
                "disk_threshold": disk_t,
                "ram_threshold": ram_t,
                "critical_disk_pct": CONFIG["CRITICAL_DISK_PCT"],
                "default_columns": DEFAULT_VISIBLE_COLUMNS,
            },
            "baselines": {
                "usual_vda": baselines["usual_vda"],
                "usual_map_md5": baselines["usual_map_md5"],
                "usual_speed": baselines["usual_speed"],
                "fw_component_diff_counts": [
                    {"component": k, "count": v}
                    for k, v in baselines["fw_component_diff_counts"].items()
                ],
            },
            "kpis": kpis,
            "bots": summaries,
            "map_tables": map_tables,
            "fw_vda_report": fw_vda_report,
            "analysis": {
                "speed_dist": speed_dist,
                "top_disks": top_disks,
                "top_ram": top_ram,
            },
            "runs": _list_saved_runs(),
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/columns")
def api_columns():
    """Return column names, group, and filled counts for the Settings column picker."""
    try:
        ds = get_dataset()
        q = request.args.get("q", "").strip().lower()
        grp = request.args.get("group", "").strip()
        cols = ds["columns_catalog"]
        if grp:
            cols = [c for c in cols if c["group"] == grp]
        if q:
            cols = [c for c in cols if q in c["name"].lower() or q in c["label"].lower() or q in c["group"].lower()]
        return jsonify({
            "total_columns": len(ds["columns_catalog"]),
            "filtered_count": len(cols),
            "columns": cols,
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/table")
def api_table():
    """Return ONLY the requested columns for the filtered and sorted bots."""
    try:
        ds = get_dataset()
        disk_t, ram_t = _parse_thresholds()
        baselines = ds["baselines"]

        cols_param = request.args.get("cols", "")
        req_cols = [c.strip() for c in cols_param.split(",") if c.strip()] if cols_param else list(DEFAULT_VISIBLE_COLUMNS)
        if "id" not in req_cols:
            req_cols.insert(0, "id")

        sort_col = request.args.get("sort", "id").strip() or "id"
        sort_dir = request.args.get("dir", "asc").lower()
        reverse = sort_dir == "desc"

        summaries = [
            _bot_summary_dict(b, evaluate_bot_alerts(b, baselines, disk_t, ram_t), baselines)
            for b in ds["bots"]
        ]
        filtered = _filter_bots(summaries)
        filtered_ids = {b["id"]: b for b in filtered}

        rows_out = []
        for summary in filtered:
            raw_bot = ds["bot_by_id"][summary["id"]]
            row_cells = {}
            for col in req_cols:
                if col == "fw_differs":
                    row_cells[col] = summary["fw_differs"]
                elif col in summary:
                    v = summary[col]
                    row_cells[col] = _cap_text(v) if isinstance(v, str) else v
                else:
                    row_cells[col] = _cell_value_for_column(ds, raw_bot, col, cap=True)
            row_cells["_meta"] = {
                "id": summary["id"],
                "type": summary["type"],
                "is_dead": summary["is_dead"],
                "has_critical": summary["has_critical"],
                "alert_count": summary["alert_count"],
                "vda_status": summary["vda_status"],
                "vda_unusual": summary["vda_unusual"],
                "usual_vda": summary["usual_vda"],
                "fw_status": summary["fw_status"],
                "fw_diff_count": summary["fw_diff_count"],
                "fw_diff_components": summary["fw_diff_components"],
                "fw_diffs_tooltip": ", ".join(f"{d['component']}: {d['value']} (usual {d['usual']})" for d in summary["fw_diffs"]),
                "map_unusual": summary["map_unusual"],
            }
            rows_out.append(row_cells)

        def get_sort_val(row_obj: dict):
            if sort_col in row_obj:
                v = row_obj[sort_col]
            else:
                raw_bot = ds["bot_by_id"][row_obj["_meta"]["id"]]
                v = _cell_value_for_column(ds, raw_bot, sort_col, cap=False)
            return _sort_key_value(v, sort_col)

        rows_out.sort(key=get_sort_val, reverse=reverse)
        # Keep empty/unknown at the bottom even on desc when helpful? Standard sort is predictable.
        _ = filtered_ids

        return jsonify({
            "columns": req_cols,
            "total": len(rows_out),
            "rows": rows_out,
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/bot/<bot_id>")
def api_bot_detail(bot_id: str):
    """Return full untruncated values and grouped fields for a single bot."""
    try:
        ds = get_dataset()
        disk_t, ram_t = _parse_thresholds()
        bot = ds["bot_by_id"].get(bot_id)
        if not bot:
            return jsonify({"error": f"Bot '{bot_id}' not found"}), 404

        baselines = ds["baselines"]
        alerts = evaluate_bot_alerts(bot, baselines, disk_t, ram_t)
        summary = _bot_summary_dict(bot, alerts, baselines)

        grouped: dict[str, list[dict[str, str]]] = {}
        for idx, col_name in enumerate(ds["headers"]):
            if not col_name or col_name == "bot_status":
                continue
            val = bot["raw_row"].get(idx, "")
            if val == "":
                continue
            grp = _classify_column_group(col_name)
            grouped.setdefault(grp, []).append({"name": col_name, "value": val})

        return jsonify({
            "summary": summary,
            "usual": {
                "vda": baselines["usual_vda"].get(bot["type"]),
                "map_md5": baselines["usual_map_md5"].get(bot["type"]),
                "speed": baselines["usual_speed"].get(bot["type"]),
                "plc_ip": CONFIG["EXPECTED_PLC_IP"],
                "fw": {
                    k[len(FW_VERSIONS_PREFIX):]: (v or "absent (not installed)")
                    for k, v in baselines["usual_fw"].get(bot["type"], {}).items()
                },
            },
            "grouped_fields": grouped,
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/runs")
def api_runs():
    return jsonify({
        "active_path": str(_ACTIVE_PATH) if _ACTIVE_PATH else None,
        "runs": _list_saved_runs(),
    })


@app.route("/api/runs/load", methods=["POST"])
def api_runs_load():
    global _ACTIVE_PATH
    try:
        payload = request.get_json(silent=True) or {}
        req_path = Path(payload.get("path", "")).resolve()
        runs_dir = CONFIG["RUNS_DIR"].resolve()
        # Only allow loading files inside RUNS_DIR or initial candidate paths
        allowed = {str(Path(c).expanduser().resolve()) for c in CONFIG["XLSX_CANDIDATE_PATHS"] if c}
        if not req_path.is_file() or (runs_dir not in req_path.parents and str(req_path) not in allowed):
            return jsonify({"error": "Invalid run file path"}), 400
        with _CACHE_LOCK:
            _ACTIVE_PATH = req_path
            _PARSED_CACHE[str(req_path)] = read_xlsx_sparse(req_path)
        return jsonify({"ok": True, "file_name": req_path.name})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/import", methods=["POST"])
def api_import():
    """Validate uploaded xlsx, save dated copy into dashboard/runs/, and activate it."""
    global _ACTIVE_PATH
    if "file" not in request.files:
        return jsonify({"error": "No file part in request"}), 400
    f = request.files["file"]
    if not f or not f.filename:
        return jsonify({"error": "No file selected"}), 400
    safe_name = secure_filename(f.filename)
    if not safe_name.lower().endswith(".xlsx"):
        return jsonify({"error": "Only .xlsx files are supported"}), 400

    runs_dir: Path = CONFIG["RUNS_DIR"]
    runs_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d_%H%M")
    dest = runs_dir / f"bot_details_fetch_{stamp}.xlsx"
    suffix = 1
    while dest.exists():
        dest = runs_dir / f"bot_details_fetch_{stamp}_{suffix}.xlsx"
        suffix += 1

    f.save(dest)
    try:
        parsed = read_xlsx_sparse(dest)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        return jsonify({"error": f"Validation failed: {exc}"}), 400

    with _CACHE_LOCK:
        _ACTIVE_PATH = dest
        _PARSED_CACHE[str(dest)] = parsed

    return jsonify({
        "ok": True,
        "saved_as": dest.name,
        "meta": parsed["meta"],
    })


@app.route("/api/compare")
def api_compare():
    """Compare two saved xlsx runs bot-by-bot across key fields and FW components."""
    try:
        path_a = Path(request.args.get("run_a", "")).resolve()
        path_b = Path(request.args.get("run_b", "")).resolve()
        runs_dir = CONFIG["RUNS_DIR"].resolve()
        allowed = {str(Path(c).expanduser().resolve()) for c in CONFIG["XLSX_CANDIDATE_PATHS"] if c}

        def load_run(p: Path) -> dict:
            if not p.is_file() or (runs_dir not in p.parents and str(p) not in allowed):
                raise ValueError(f"Run not accessible: {p.name}")
            key = str(p)
            with _CACHE_LOCK:
                if key not in _PARSED_CACHE:
                    _PARSED_CACHE[key] = read_xlsx_sparse(p)
                return _PARSED_CACHE[key]

        ds_a = load_run(path_a)
        ds_b = load_run(path_b)

        all_ids = sorted(set(ds_a["bot_by_id"]) | set(ds_b["bot_by_id"]), key=_id_sort_key)
        all_fw_cols = sorted(set(ds_a["fw_cols"]) | set(ds_b["fw_cols"]))

        def raw_val(ds: dict, bot: dict | None, col: str) -> str:
            if not bot:
                return ""
            idx = ds["header_idx"].get(col)
            return bot["raw_row"].get(idx, "") if idx is not None else ""

        diffs = []
        for bid in all_ids:
            ba = ds_a["bot_by_id"].get(bid)
            bb = ds_b["bot_by_id"].get(bid)
            changes = []

            if ba and not bb:
                changes.append({"field": "presence", "from": "present", "to": "removed"})
            elif bb and not ba:
                changes.append({"field": "presence", "from": "missing", "to": "added"})
            elif ba and bb:
                # Reachability (SSH dead_bot vs reachable)
                st_a = "dead_bot" if ba["is_dead"] else "reachable"
                st_b = "dead_bot" if bb["is_dead"] else "reachable"
                if st_a != st_b:
                    changes.append({"field": "reachability", "from": st_a, "to": st_b})

                # VDA, map md5, PLC IP, speed
                if ba["vda_version"] != bb["vda_version"]:
                    changes.append({"field": "vda_version", "from": ba["vda_version"], "to": bb["vda_version"]})
                if ba["map_md5"] != bb["map_md5"]:
                    changes.append({"field": "map_md5", "from": ba["map_md5"], "to": bb["map_md5"]})
                if ba["plc_ab_master_ip"] != bb["plc_ab_master_ip"]:
                    changes.append({"field": "plc_ab_master_ip", "from": ba["plc_ab_master_ip"], "to": bb["plc_ab_master_ip"]})
                sa = f"{ba['forward_top_speed']:g}" if ba["forward_top_speed"] is not None else "unknown"
                sb = f"{bb['forward_top_speed']:g}" if bb["forward_top_speed"] is not None else "unknown"
                if sa != sb:
                    changes.append({"field": "forward_top_speed", "from": sa, "to": sb})

                for fw_col in all_fw_cols:
                    va = raw_val(ds_a, ba, fw_col) or "missing"
                    vb = raw_val(ds_b, bb, fw_col) or "missing"
                    if va != vb:
                        changes.append({
                            "field": f"FW: {fw_col[len(FW_VERSIONS_PREFIX):]}",
                            "from": va,
                            "to": vb,
                        })

            if changes:
                ref_bot = bb or ba
                diffs.append({
                    "id": bid,
                    "type": ref_bot["type"],
                    "ip": ref_bot["ip"],
                    "changes": changes,
                })

        return jsonify({
            "run_a": ds_a["meta"],
            "run_b": ds_b["meta"],
            "changed_bots_count": len(diffs),
            "diffs": diffs,
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 400


if __name__ == "__main__":
    app.run(host=CONFIG["HOST"], port=CONFIG["PORT"], debug=False)

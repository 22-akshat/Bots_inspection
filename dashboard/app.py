"""Local read-only Fleet Health Dashboard for warehouse bots."""

from collections import Counter
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import threading
import time
import xml.parsers.expat
import zipfile

from flask import Flask, jsonify, render_template

# ==============================================================================
# CONFIGURATION BLOCK — adjust thresholds and file paths here
# ==============================================================================
CONFIG = {
    # Excel file search order (first existing file is used; override with BOT_XLSX_PATH)
    "XLSX_CANDIDATE_PATHS": [
        os.environ.get("BOT_XLSX_PATH", "").strip(),
        str(Path(__file__).resolve().parent.parent / "bot_details_fetch.xlsx"),
        str(Path(__file__).resolve().parent / "bot_details_fetch.xlsx"),
        str(Path.home() / "Downloads" / "bot_details_fetch.xlsx"),
    ],
    "SHEET_NAME": "Bots",
    # Alert thresholds
    "DISK_MAX_PCT": 85.0,        # Alert if "/" or "/userdata" disk use% > this
    "MEM_MAX_PCT": 85.0,         # Alert if sys.mem_used_pct > this
    "TIME_DRIFT_MAX_SEC": 5.0,   # Alert if abs(time_drift_sec) > this
    "EXPECTED_MAP_GROUP": "G1",  # Alert if reachable bot map_group != this
    # Web server settings
    "HOST": "127.0.0.1",
    "PORT": int(os.environ.get("PORT", "5050")),
}

# Exact columns to read (never assume they exist; missing/blank -> "unknown")
EXACT_COLUMNS = [
    # Identity
    "id", "ip", "collected_at", "speed_config_dir", "vda_version", "api_version", "bot_status",
    # Map
    "map_status", "map_group", "map_md5", "map_size_bytes", "map_modified",
    # PLC
    "plc_configured", "plc_ab_master_ip",
    # Time
    "bot_time_utc", "time_drift_sec", "ntp_synced",
    # Memory
    "sys.mem_total_mb", "sys.mem_used_mb", "sys.mem_available_mb",
    "sys.mem_used_pct", "sys.swap_mb", "sys.top_mem_procs",
    # Disk
    "sys.disk_root", "sys.disk_all",
    # Other
    "sys.hostname", "sys.uptime", "sys.cpu_load", "sys.cpu_temp_c",
]
EXACT_COLUMN_SET = set(EXACT_COLUMNS)

SPEED_MATCH_TERMS = ("forward_top_speed", "reverse_top_speed", "max_angular_speed")
ILLEGAL_XML_CTRL_RE = re.compile(rb"[\x00-\x08\x0b\x0c\x0e-\x1f]")
DISK_ROOT_ALL_RE = re.compile(r"(?:^|\s)/=\S+?\((\d+(?:\.\d+)?)%\)")
DISK_USERDATA_ALL_RE = re.compile(r"(?:^|\s)/userdata=\S+?\((\d+(?:\.\d+)?)%\)")
DISK_ROOT_FALLBACK_RE = re.compile(r"use=(\d+(?:\.\d+)?)%")

app = Flask(__name__)
_CACHE_LOCK = threading.Lock()
_CACHED_DATA = None


def resolve_xlsx_path() -> Path:
    """Return the first existing bot_details_fetch.xlsx path from CONFIG."""
    for candidate in CONFIG["XLSX_CANDIDATE_PATHS"]:
        if candidate:
            p = Path(candidate).expanduser()
            if p.is_file():
                return p
    searched = [c for c in CONFIG["XLSX_CANDIDATE_PATHS"] if c]
    raise FileNotFoundError(
        f"Could not find bot_details_fetch.xlsx. Searched: {', '.join(searched)}"
    )


def _col_index_to_letters(idx: int) -> str:
    """Convert 1-based column index to Excel column letters (1 -> A, 27 -> AA)."""
    out = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def _is_wanted_column(name: str) -> bool:
    """Check whether a header name matches exact, speed.*, or app_* columns."""
    if name in EXACT_COLUMN_SET:
        return True
    if name.startswith("app_"):
        return True
    if name.startswith("speed.") and any(term in name for term in SPEED_MATCH_TERMS):
        return True
    return False


def _find_sheet_zip_path(zf: zipfile.ZipFile, sheet_name: str) -> str:
    """Resolve the worksheet XML path inside the xlsx archive for sheet_name."""
    default_path = "xl/worksheets/sheet1.xml"
    if "xl/workbook.xml" not in zf.namelist():
        return default_path

    rel_id = None
    parser = xml.parsers.expat.ParserCreate()

    def on_start(tag, attrs):
        nonlocal rel_id
        local = tag.split("}")[-1]
        if local == "sheet" and attrs.get("name") == sheet_name:
            for k, v in attrs.items():
                if k.endswith(":id") or k == "r:id":
                    rel_id = v

    parser.StartElementHandler = on_start
    parser.Parse(ILLEGAL_XML_CTRL_RE.sub(b"", zf.read("xl/workbook.xml")), True)
    if not rel_id or "xl/_rels/workbook.xml.rels" not in zf.namelist():
        return default_path

    target = None
    rel_parser = xml.parsers.expat.ParserCreate()

    def on_rel_start(tag, attrs):
        nonlocal target
        if tag.split("}")[-1] == "Relationship" and attrs.get("Id") == rel_id:
            target = attrs.get("Target")

    rel_parser.StartElementHandler = on_rel_start
    rel_parser.Parse(ILLEGAL_XML_CTRL_RE.sub(b"", zf.read("xl/_rels/workbook.xml.rels")), True)
    if not target:
        return default_path
    normalized = target.lstrip("/")
    if not normalized.startswith("xl/"):
        normalized = f"xl/{normalized}"
    return normalized if normalized in zf.namelist() else default_path


def _load_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    """Load xl/sharedStrings.xml if present in the workbook."""
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    strings = []
    in_si = False
    in_t = False
    buf = []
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
            parser.Parse(ILLEGAL_XML_CTRL_RE.sub(b"", chunk), False)
        parser.Parse(b"", True)
    return strings


def read_bots_xlsx(path: Path) -> tuple[list[dict[str, str]], list[str], list[str], list[str]]:
    """
    Stream-parse only the required columns from the 'Bots' sheet of the xlsx.

    Returns (rows, missing_exact_columns, speed_columns, app_columns).
    """
    with zipfile.ZipFile(path, "r") as zf:
        sheet_xml_path = _find_sheet_zip_path(zf, CONFIG["SHEET_NAME"])
        shared_strings = _load_shared_strings(zf)

        col_to_name: dict[str, str] = {}
        wanted_cols: set[str] = set()
        seen_headers: set[str] = set()
        speed_cols: list[str] = []
        app_cols: list[str] = []
        rows: list[dict[str, str]] = []

        row_num = 0
        col_seq = 0
        current_row: dict[str, str] = {}
        cell_col = ""
        cell_type = ""
        capture_cell = False
        in_val = False
        text_buf: list[str] = []

        parser = xml.parsers.expat.ParserCreate()

        def on_start(tag, attrs):
            nonlocal row_num, col_seq, current_row, cell_col, cell_type
            nonlocal capture_cell, in_val, text_buf
            local = tag.split("}")[-1]
            if local == "row":
                r_attr = attrs.get("r")
                row_num = int(r_attr) if r_attr else row_num + 1
                col_seq = 0
                current_row = {}
            elif local == "c":
                col_seq += 1
                ref = attrs.get("r", "")
                cell_col = ref.rstrip("0123456789") if ref else _col_index_to_letters(col_seq)
                cell_type = attrs.get("t", "")
                capture_cell = (row_num == 1) or (cell_col in wanted_cols)
                text_buf = []
                in_val = False
            elif capture_cell and local in ("v", "t"):
                in_val = True

        def on_char(data):
            if capture_cell and in_val:
                text_buf.append(data)

        def on_end(tag):
            nonlocal capture_cell, in_val
            local = tag.split("}")[-1]
            if local in ("v", "t"):
                in_val = False
            elif local == "c":
                if capture_cell:
                    raw_val = "".join(text_buf)
                    if cell_type == "s" and raw_val.isdigit():
                        idx = int(raw_val)
                        raw_val = shared_strings[idx] if 0 <= idx < len(shared_strings) else ""
                    if row_num == 1:
                        header = raw_val.strip()
                        if header:
                            seen_headers.add(header)
                            if _is_wanted_column(header):
                                col_to_name[cell_col] = header
                                wanted_cols.add(cell_col)
                                if header.startswith("speed."):
                                    speed_cols.append(header)
                                elif header.startswith("app_"):
                                    app_cols.append(header)
                    else:
                        col_name = col_to_name.get(cell_col)
                        if col_name:
                            current_row[col_name] = raw_val.strip()
                capture_cell = False
                in_val = False
            elif local == "row" and row_num > 1:
                if any(v != "" for v in current_row.values()):
                    rows.append(current_row)

        parser.StartElementHandler = on_start
        parser.CharacterDataHandler = on_char
        parser.EndElementHandler = on_end

        with zf.open(sheet_xml_path) as f:
            while True:
                chunk = f.read(262144)
                if not chunk:
                    break
                parser.Parse(ILLEGAL_XML_CTRL_RE.sub(b"", chunk), False)
            parser.Parse(b"", True)

    missing_exact = [c for c in EXACT_COLUMNS if c not in seen_headers]
    return rows, missing_exact, sorted(speed_cols), sorted(app_cols)


def safe_text(val: str | None) -> str:
    """Normalize missing or blank values to 'unknown'."""
    if val is None:
        return "unknown"
    s = str(val).strip()
    return s if s else "unknown"


def safe_float(val: str | None) -> float | None:
    """Convert text cell to float safely; blank/'ERROR...'/'unknown' -> None."""
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("unknown", "dead_bot", "nan", "none", "null"):
        return None
    if s.upper().startswith("ERROR"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_disk_usage(disk_all: str, disk_root: str) -> tuple[float | None, float | None, float | None]:
    """Extract '/' and '/userdata' use% numbers from sys.disk_all (with sys.disk_root fallback)."""
    root_pct = None
    userdata_pct = None

    if disk_all and not disk_all.upper().startswith("ERROR"):
        m_root = DISK_ROOT_ALL_RE.search(disk_all)
        if m_root:
            root_pct = safe_float(m_root.group(1))
        m_ud = DISK_USERDATA_ALL_RE.search(disk_all)
        if m_ud:
            userdata_pct = safe_float(m_ud.group(1))

    if root_pct is None and disk_root and not disk_root.upper().startswith("ERROR"):
        m_fb = DISK_ROOT_FALLBACK_RE.search(disk_root)
        if m_fb:
            root_pct = safe_float(m_fb.group(1))

    vals = [v for v in (root_pct, userdata_pct) if v is not None]
    max_pct = max(vals) if vals else None
    return root_pct, userdata_pct, max_pct


def classify_bot_type(api_version: str, speed_config_dir: str) -> str:
    """Determine VTM vs HTM from api_version with speed_config_dir fallback."""
    api_up = api_version.upper()
    if api_up.startswith("VTM"):
        return "VTM"
    if api_up.startswith("HTM"):
        return "HTM"

    dirs = {part.strip().upper() for part in speed_config_dir.split(",") if part.strip()}
    has_vtm = "C56BOOTS" in dirs
    has_htm = "M5FBOOTS" in dirs
    if has_vtm and not has_htm:
        return "VTM"
    if has_htm and not has_vtm:
        return "HTM"
    return "unknown"


def extract_forward_top_speed(row: dict[str, str], bot_type: str, speed_cols: list[str]) -> float | None:
    """Pick the active without_load.forward_top_speed for VTM (C56BOOTS) or HTM (M5FBOOTS)."""
    preferred_dir = "C56BOOTS" if bot_type == "VTM" else "M5FBOOTS" if bot_type == "HTM" else None
    if preferred_dir:
        exact_key = f"speed.{preferred_dir}.common_configs.movement_parameters.without_load.forward_top_speed"
        val = safe_float(row.get(exact_key))
        if val is not None:
            return val
        for col in speed_cols:
            if col.startswith(f"speed.{preferred_dir}.") and col.endswith(".without_load.forward_top_speed"):
                val = safe_float(row.get(col))
                if val is not None:
                    return val

    # Fallback: match C56* for VTM or M5F* for HTM
    prefix = "speed.C56" if bot_type == "VTM" else "speed.M5F" if bot_type == "HTM" else "speed."
    for col in speed_cols:
        if col.startswith(prefix) and col.endswith(".without_load.forward_top_speed"):
            val = safe_float(row.get(col))
            if val is not None:
                return val
    return None


def _id_sort_key(bot_id: str) -> tuple[int, int | str]:
    """Sort numeric bot IDs numerically before non-numeric IDs."""
    return (0, int(bot_id)) if bot_id.isdigit() else (1, bot_id)


def build_fleet_payload(path: Path) -> dict:
    """Read xlsx and compute KPIs, problem list, fleet rows, and chart datasets."""
    started = time.perf_counter()
    stat = path.stat()
    mtime_dt = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).astimezone()

    raw_rows, missing_exact, speed_cols, app_cols = read_bots_xlsx(path)

    # First pass: normalize all bots
    bots = []
    for raw in raw_rows:
        bot_id = safe_text(raw.get("id"))
        ip = safe_text(raw.get("ip"))
        collected_at = safe_text(raw.get("collected_at"))
        speed_config_dir = safe_text(raw.get("speed_config_dir"))
        vda_version = safe_text(raw.get("vda_version"))
        api_version = safe_text(raw.get("api_version"))
        bot_status = safe_text(raw.get("bot_status"))

        map_status = safe_text(raw.get("map_status"))
        map_group = safe_text(raw.get("map_group"))
        map_md5 = safe_text(raw.get("map_md5"))
        map_size_bytes = safe_float(raw.get("map_size_bytes"))
        map_modified = safe_text(raw.get("map_modified"))

        plc_configured = safe_text(raw.get("plc_configured"))
        plc_ab_master_ip = safe_text(raw.get("plc_ab_master_ip"))

        bot_time_utc = safe_text(raw.get("bot_time_utc"))
        time_drift_sec = safe_float(raw.get("time_drift_sec"))
        ntp_synced = safe_text(raw.get("ntp_synced"))

        mem_total_mb = safe_float(raw.get("sys.mem_total_mb"))
        mem_used_mb = safe_float(raw.get("sys.mem_used_mb"))
        mem_available_mb = safe_float(raw.get("sys.mem_available_mb"))
        mem_used_pct = safe_float(raw.get("sys.mem_used_pct"))
        swap_mb = safe_text(raw.get("sys.swap_mb"))
        top_mem_procs = safe_text(raw.get("sys.top_mem_procs"))

        disk_root_raw = safe_text(raw.get("sys.disk_root"))
        disk_all_raw = safe_text(raw.get("sys.disk_all"))
        disk_root_pct, disk_userdata_pct, disk_max_pct = parse_disk_usage(
            "" if disk_all_raw == "unknown" else disk_all_raw,
            "" if disk_root_raw == "unknown" else disk_root_raw,
        )

        hostname = safe_text(raw.get("sys.hostname"))
        uptime = safe_text(raw.get("sys.uptime"))
        cpu_load = safe_text(raw.get("sys.cpu_load"))
        cpu_temp_c = safe_float(raw.get("sys.cpu_temp_c"))

        bot_type = classify_bot_type(api_version, "" if speed_config_dir == "unknown" else speed_config_dir)
        fwd_top_speed = extract_forward_top_speed(raw, bot_type, speed_cols)

        speed_params = {
            col: safe_text(raw.get(col))
            for col in speed_cols
            if safe_text(raw.get(col)) != "unknown"
        }
        apps = {
            col: safe_text(raw.get(col))
            for col in app_cols
            if safe_text(raw.get(col)) != "unknown"
        }

        bots.append({
            "id": bot_id,
            "ip": ip,
            "bot_type": bot_type,
            "collected_at": collected_at,
            "speed_config_dir": speed_config_dir,
            "vda_version": vda_version,
            "api_version": api_version,
            "bot_status": bot_status,
            "map_status": map_status,
            "map_group": map_group,
            "map_md5": map_md5,
            "map_size_bytes": int(map_size_bytes) if map_size_bytes is not None else None,
            "map_modified": map_modified,
            "plc_configured": plc_configured,
            "plc_ab_master_ip": plc_ab_master_ip,
            "bot_time_utc": bot_time_utc,
            "time_drift_sec": time_drift_sec,
            "ntp_synced": ntp_synced,
            "mem_total_mb": mem_total_mb,
            "mem_used_mb": mem_used_mb,
            "mem_available_mb": mem_available_mb,
            "mem_used_pct": mem_used_pct,
            "swap_mb": swap_mb,
            "top_mem_procs": top_mem_procs,
            "disk_root_raw": disk_root_raw,
            "disk_all_raw": disk_all_raw,
            "disk_root_pct": disk_root_pct,
            "disk_userdata_pct": disk_userdata_pct,
            "disk_max_pct": disk_max_pct,
            "hostname": hostname,
            "uptime": uptime,
            "cpu_load": cpu_load,
            "cpu_temp_c": cpu_temp_c,
            "forward_top_speed": fwd_top_speed,
            "speed_params": speed_params,
            "apps": apps,
            "alerts": [],
            "severity": "ok",
        })

    # Fleet modes (most common values)
    vda_counts = Counter(
        b["vda_version"] for b in bots if b["vda_version"] not in ("unknown", "dead_bot")
    )
    fleet_vda_mode = vda_counts.most_common(1)[0][0] if vda_counts else None

    speed_modes = {}
    for grp in ("VTM", "HTM"):
        grp_speeds = Counter(
            b["forward_top_speed"]
            for b in bots
            if b["bot_type"] == grp and b["forward_top_speed"] is not None
        )
        speed_modes[grp] = grp_speeds.most_common(1)[0][0] if grp_speeds else None

    # Second pass: evaluate alerts and speed diffs
    problems = []
    for b in bots:
        alerts = []
        is_dead = b["bot_status"] == "dead_bot"

        if is_dead:
            alerts.append({"code": "dead_bot", "severity": "critical", "text": "bot_status = dead_bot"})
        else:
            if b["bot_status"] == "error":
                alerts.append({"code": "bot_error", "severity": "critical", "text": "bot_status = error"})
            if b["disk_root_pct"] is not None and b["disk_root_pct"] > CONFIG["DISK_MAX_PCT"]:
                alerts.append({
                    "code": "disk_high",
                    "severity": "critical",
                    "text": f"disk / = {b['disk_root_pct']:.0f}% (> {CONFIG['DISK_MAX_PCT']:.0f}%)",
                })
            if b["disk_userdata_pct"] is not None and b["disk_userdata_pct"] > CONFIG["DISK_MAX_PCT"]:
                alerts.append({
                    "code": "disk_high",
                    "severity": "critical",
                    "text": f"disk /userdata = {b['disk_userdata_pct']:.0f}% (> {CONFIG['DISK_MAX_PCT']:.0f}%)",
                })
            if b["mem_used_pct"] is not None and b["mem_used_pct"] > CONFIG["MEM_MAX_PCT"]:
                alerts.append({
                    "code": "mem_high",
                    "severity": "critical",
                    "text": f"RAM = {b['mem_used_pct']:.1f}% (> {CONFIG['MEM_MAX_PCT']:.0f}%)",
                })
            if b["time_drift_sec"] is not None and abs(b["time_drift_sec"]) > CONFIG["TIME_DRIFT_MAX_SEC"]:
                alerts.append({
                    "code": "time_drift",
                    "severity": "warning",
                    "text": f"drift = {b['time_drift_sec']:+.2f}s (> ±{CONFIG['TIME_DRIFT_MAX_SEC']:.0f}s)",
                })
            if b["ntp_synced"] == "no":
                alerts.append({"code": "ntp_unsynced", "severity": "warning", "text": "ntp_synced = no"})
            if b["map_status"] == "missing":
                alerts.append({"code": "map_missing", "severity": "critical", "text": "map_status = missing"})
            if b["map_group"] != CONFIG["EXPECTED_MAP_GROUP"]:
                alerts.append({
                    "code": "map_group",
                    "severity": "warning",
                    "text": f"map_group = {b['map_group']} (expected {CONFIG['EXPECTED_MAP_GROUP']})",
                })
            if b["plc_configured"] == "no":
                alerts.append({"code": "plc_no", "severity": "warning", "text": "plc_configured = no"})
            if (
                fleet_vda_mode
                and b["vda_version"] not in ("unknown", "dead_bot")
                and b["vda_version"] != fleet_vda_mode
            ):
                alerts.append({
                    "code": "vda_mismatch",
                    "severity": "warning",
                    "text": f"vda_version = {b['vda_version']} (mode: {fleet_vda_mode})",
                })

        b["alerts"] = alerts
        if any(a["severity"] == "critical" for a in alerts):
            b["severity"] = "critical"
        elif alerts:
            b["severity"] = "warning"
        elif b["bot_status"] == "unknown":
            b["severity"] = "unknown"
        else:
            b["severity"] = "ok"

        grp_mode = speed_modes.get(b["bot_type"])
        b["speed_differs"] = (
            b["forward_top_speed"] is not None
            and grp_mode is not None
            and b["forward_top_speed"] != grp_mode
        )

        if alerts:
            problems.append({
                "id": b["id"],
                "ip": b["ip"],
                "bot_type": b["bot_type"],
                "bot_status": b["bot_status"],
                "severity": b["severity"],
                "alert_count": len(alerts),
                "reasons": [a["text"] for a in alerts],
                "reason_codes": [a["code"] for a in alerts],
                "alerts": alerts,
                "vda_version": b["vda_version"],
                "map_group": b["map_group"],
                "plc_configured": b["plc_configured"],
                "disk_max_pct": b["disk_max_pct"],
                "mem_used_pct": b["mem_used_pct"],
                "time_drift_sec": b["time_drift_sec"],
            })

    bots.sort(key=lambda x: _id_sort_key(x["id"]))
    problems.sort(
        key=lambda x: (0 if x["severity"] == "critical" else 1, -x["alert_count"], _id_sort_key(x["id"]))
    )

    # KPIs
    total_bots = len(bots)
    dead_count = sum(1 for b in bots if b["bot_status"] == "dead_bot")
    reachable_count = total_bots - dead_count
    plc_yes = sum(1 for b in bots if b["plc_configured"] == "yes")
    plc_no = sum(1 for b in bots if b["plc_configured"] == "no")
    plc_other = total_bots - plc_yes - plc_no
    map_group_counts = Counter(b["map_group"] for b in bots)
    ordered_map_groups = sorted(
        map_group_counts.items(),
        key=lambda kv: (0 if kv[0] == CONFIG["EXPECTED_MAP_GROUP"] else (2 if kv[0] == "unknown" else 1), kv[0]),
    )
    total_alert_bots = len(problems)
    critical_alert_bots = sum(1 for p in problems if p["severity"] == "critical")
    warning_alert_bots = sum(1 for p in problems if p["severity"] == "warning")

    # Charts
    vda_all_counts = Counter(b["vda_version"] for b in bots)
    vda_chart = [
        {
            "version": ver,
            "count": cnt,
            "is_mode": ver == fleet_vda_mode,
            "status": (
                "critical" if ver == "dead_bot"
                else ("unknown" if ver == "unknown" else ("ok" if ver == fleet_vda_mode else "warning"))
            ),
        }
        for ver, cnt in sorted(vda_all_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    speed_chart = {}
    for grp in ("VTM", "HTM"):
        grp_bots = [b for b in bots if b["bot_type"] == grp]
        val_counts = Counter(
            "unknown" if b["forward_top_speed"] is None else f"{b['forward_top_speed']:g}"
            for b in grp_bots
        )
        mode_val = speed_modes.get(grp)
        mode_str = f"{mode_val:g}" if mode_val is not None else None
        bars = []
        for val_str, cnt in sorted(val_counts.items(), key=lambda kv: (-kv[1], kv[0])):
            differing_ids = [
                b["id"]
                for b in grp_bots
                if (("unknown" if b["forward_top_speed"] is None else f"{b['forward_top_speed']:g}") == val_str)
                and b["speed_differs"]
            ]
            bars.append({
                "value": val_str,
                "count": cnt,
                "is_mode": val_str == mode_str,
                "differs": bool(differing_ids),
                "bot_ids": differing_ids,
            })
        speed_chart[grp] = {
            "total": len(grp_bots),
            "mode": mode_str,
            "differing_bots": [b["id"] for b in grp_bots if b["speed_differs"]],
            "bars": bars,
        }

    top_disk = sorted(
        [b for b in bots if b["disk_max_pct"] is not None],
        key=lambda b: (-b["disk_max_pct"], _id_sort_key(b["id"])),
    )[:10]
    top_disk_chart = [
        {
            "id": b["id"],
            "ip": b["ip"],
            "bot_type": b["bot_type"],
            "value": b["disk_max_pct"],
            "root_pct": b["disk_root_pct"],
            "userdata_pct": b["disk_userdata_pct"],
            "status": (
                "critical" if b["disk_max_pct"] > CONFIG["DISK_MAX_PCT"]
                else ("warning" if b["disk_max_pct"] >= CONFIG["DISK_MAX_PCT"] - 10 else "ok")
            ),
        }
        for b in top_disk
    ]

    top_ram = sorted(
        [b for b in bots if b["mem_used_pct"] is not None],
        key=lambda b: (-b["mem_used_pct"], _id_sort_key(b["id"])),
    )[:10]
    top_ram_chart = [
        {
            "id": b["id"],
            "ip": b["ip"],
            "bot_type": b["bot_type"],
            "value": b["mem_used_pct"],
            "mem_used_mb": b["mem_used_mb"],
            "mem_total_mb": b["mem_total_mb"],
            "status": (
                "critical" if b["mem_used_pct"] > CONFIG["MEM_MAX_PCT"]
                else ("warning" if b["mem_used_pct"] >= CONFIG["MEM_MAX_PCT"] - 10 else "ok")
            ),
        }
        for b in top_ram
    ]

    elapsed_ms = round((time.perf_counter() - started) * 1000)

    return {
        "meta": {
            "file_name": path.name,
            "file_path": str(path),
            "sheet_name": CONFIG["SHEET_NAME"],
            "last_modified_iso": mtime_dt.isoformat(timespec="seconds"),
            "last_modified_display": mtime_dt.strftime("%Y-%m-%d %H:%M:%S %Z"),
            "load_ms": elapsed_ms,
            "missing_columns": missing_exact,
            "exact_columns_count": len(EXACT_COLUMNS),
            "speed_columns_count": len(speed_cols),
            "app_columns_count": len(app_cols),
            "fleet_vda_mode": fleet_vda_mode,
        },
        "thresholds": {
            "disk_max_pct": CONFIG["DISK_MAX_PCT"],
            "mem_max_pct": CONFIG["MEM_MAX_PCT"],
            "time_drift_max_sec": CONFIG["TIME_DRIFT_MAX_SEC"],
            "expected_map_group": CONFIG["EXPECTED_MAP_GROUP"],
        },
        "kpis": {
            "total_bots": total_bots,
            "reachable": reachable_count,
            "dead_bot": dead_count,
            "plc_yes": plc_yes,
            "plc_no": plc_no,
            "plc_other": plc_other,
            "map_groups": [{"group": g, "count": c} for g, c in ordered_map_groups],
            "total_alerts": total_alert_bots,
            "critical_alerts": critical_alert_bots,
            "warning_alerts": warning_alert_bots,
        },
        "problems": problems,
        "bots": bots,
        "charts": {
            "vda_versions": vda_chart,
            "forward_top_speed": speed_chart,
            "top_disk": top_disk_chart,
            "top_ram": top_ram_chart,
        },
    }


def get_fleet_data(force_reload: bool = False) -> dict:
    """Return cached fleet payload, reloading from disk if requested or uncached."""
    global _CACHED_DATA
    with _CACHE_LOCK:
        if _CACHED_DATA is None or force_reload:
            path = resolve_xlsx_path()
            _CACHED_DATA = build_fleet_payload(path)
        return _CACHED_DATA


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/fleet")
def api_fleet():
    try:
        return jsonify(get_fleet_data(force_reload=False))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/reload", methods=["POST"])
def api_reload():
    try:
        return jsonify(get_fleet_data(force_reload=True))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


if __name__ == "__main__":
    app.run(host=CONFIG["HOST"], port=CONFIG["PORT"], debug=False)

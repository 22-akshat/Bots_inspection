// Which columns of bot_details.xlsx the app reads, and how they are labelled.
import { extraColumnKey, extraColumnLabel } from './extra-columns.js';

export const BASE_COLS = ['id', 'ip', 'bot_status', 'api_version', 'vda_version', 'collected_at', 'vv_description', 'firmware_configs_error'];

export const FW_VERSIONS_PREFIX = 'fw.PTS.basic_info.versions.';
export const HTM_SPEED_COL = 'speed.M5FBOOTS.common_configs.movement_parameters.without_load.forward_top_speed';
export const VTM_SPEED_COL = 'speed.C56BOOTS.common_configs.movement_parameters.without_load.forward_top_speed';

export const TELEMETRY_COLS = [
  'bot_time_local',
  'bot_time_utc',
  'time_drift_sec',
  'ntp_synced',
  'map_status',
  'map_group',
  'map_md5',
  'map_modified',
  'map_size_bytes',
  'plc_configured',
  'plc_ab_master_ip',
  'sys.cpu_temp_c',
  'sys.mem_used_pct',
  'sys.disk_all',
  'sys.disk_root',
  'sys.uptime',
  HTM_SPEED_COL,
  VTM_SPEED_COL,
];

const AXES = ['rx', 'ry', 'rz', 'tx', 'ty', 'tz'];
const lidarKeys = (n) => AXES.map((a) => `fw.hardware.sensors.lidar.lidar[${n}].sensor_pos.${a}`);
const lidarCfg = (n) => lidarKeys(n).map((key, i) => ({ key, label: `Lidar ${n} ${AXES[i]}` }));

export const HTM_CFG = [
  { key: 'fw.system.nav.config.barrier_params.obs_error_time', label: 'obs_error_time' },
  ...lidarCfg(0),
];

export const VTM_CFG = [
  { key: 'fw.hardware.basic.camera_to_back_pack_distance', label: 'Camera to back pack' },
  { key: 'fw.system.nav.config.enable_camera_recheck', label: 'Enable camera recheck' },
  { key: 'fw.system.nav.config.camera_recheck_position', label: 'Camera recheck position' },
  { key: 'fw.system.nav.config.camera_recheck_threshold', label: 'Camera recheck threshold' },
  ...lidarCfg(0),
  ...lidarCfg(1),
];

export function shortLabel(key) {
  const parts = key.split('.');
  return parts[parts.length - 1];
}

// Config columns of one bot type, plus any extra columns chosen on the Settings page.
export function cfgFor(type, extras = []) {
  const base = type === 'HTM' ? HTM_CFG : VTM_CFG;
  const have = new Set(base.map((c) => c.key));
  const out = [...base];
  for (const item of extras || []) {
    const key = extraColumnKey(item);
    if (!key || have.has(key)) continue;
    have.add(key);
    out.push({ key, label: extraColumnLabel(item, shortLabel(key)), extra: true });
  }
  return out;
}

export function appCol(app) {
  return 'app_' + app.toLowerCase().replace(/-/g, '_');
}

// All column names that must be copied out of the (huge) sheet.
export function wantedSet(extras = []) {
  const s = new Set(BASE_COLS.concat(TELEMETRY_COLS));
  HTM_CFG.concat(VTM_CFG).forEach((c) => s.add(c.key));
  (extras || []).forEach((item) => {
    const k = extraColumnKey(item);
    if (k) s.add(k);
  });
  return s;
}

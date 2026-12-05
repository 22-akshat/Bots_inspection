// Which columns of bot_details.xlsx the app reads, and how they are labelled.

export const BASE_COLS = ['id', 'ip', 'bot_status', 'api_version', 'vda_version'];

export const TELEMETRY_COLS = [
  'map_status',
  'map_group',
  'time_drift_sec',
  'sys.cpu_temp_c',
  'sys.mem_used_pct',
  'sys.uptime',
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
  return base.concat(
    extras.filter((k) => !have.has(k)).map((key) => ({ key, label: shortLabel(key), extra: true }))
  );
}

export function appCol(app) {
  return 'app_' + app.toLowerCase().replace(/-/g, '_');
}

// All column names that must be copied out of the (huge) sheet.
export function wantedSet(extras = []) {
  const s = new Set(BASE_COLS.concat(TELEMETRY_COLS));
  HTM_CFG.concat(VTM_CFG).forEach((c) => s.add(c.key));
  extras.forEach((k) => s.add(k));
  return s;
}

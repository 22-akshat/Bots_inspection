// Shared column metadata, human labels, categories, type applicability, presets, and local threshold defaults.
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';

export const CATEGORY_ORDER = [
  'Identity',
  'Firmware versions',
  'PLC',
  'System',
  'Map',
  'Time',
  'Speed',
  'Config',
  'Other',
];

export const FW_SUBSECTION_ORDER = [
  'Core navigation (key check)',
  'Sensors and drivers',
  'Other',
];

export const DEFAULT_LOCAL_THRESHOLDS = {
  cpuTempWarn: 60,
  cpuTempCrit: 75,
  ramWarn: 85,
  ramCrit: 95,
  diskWarn: 85,
  diskCrit: 95,
  clockDriftWarn: 60,
};

const CORE_NAV_FW = new Set([
  'nav_process',
  'nav_client',
  'nav_app_master',
  'nav_img_master',
  'fusion_server',
  'audio_package',
  'camera_server_ipu',
  'error_mapper',
  'params_server',
  'FlashHoldMC_9',
  'qrlocation_net',
  'route_check',
]);

const SENSOR_DRIVER_FW = new Set([
  'c206_driver',
  'h100_driver',
  'pavo2s_driver',
  'obstacle_detection_all_sensors',
  'obstacle_detection_driver',
  'laser_scan_image_saver',
  'mcu_logger',
  'audio_proxy',
]);

const FW_DESCRIPTIONS = {
  nav_process: 'Core path planning and navigation execution process',
  nav_client: 'Navigation client interface communicating with fleet server',
  nav_app_master: 'Navigation application master coordinator',
  nav_img_master: 'Navigation localization image master service',
  fusion_server: 'Sensor fusion service combining lidar, IMU, and odometry',
  audio_package: 'Onboard voice and alert audio package',
  camera_server_ipu: 'Camera image processing unit server',
  error_mapper: 'Maps hardware/software fault codes to fleet error states',
  params_server: 'Runtime parameter configuration server',
  FlashHoldMC_9: 'Motor controller firmware (FlashHold MC)',
  qrlocation_net: 'QR code floor localization neural network service',
  route_check: 'Route validation and safety check service',
  c206_driver: 'C206 sensor / peripheral hardware driver',
  h100_driver: 'H100 lidar / sensor hardware driver',
  pavo2s_driver: 'Pavo2S 2D lidar hardware driver',
  obstacle_detection_all_sensors: 'Multi-sensor obstacle detection aggregator',
  obstacle_detection_driver: 'Obstacle detection sensor driver',
  laser_scan_image_saver: 'Captures laser scan diagnostic snapshots',
  mcu_logger: 'Microcontroller diagnostic log collector',
  audio_proxy: 'Audio routing proxy service',
  agent_assistant: 'Onboard robot operations assistant agent',
  clean_log: 'Automated old log cleanup daemon',
  log_extractor: 'Diagnostic log bundle extractor',
  metrics_monitor: 'System telemetry and metrics exporter',
  msg_broker: 'Internal pub/sub message broker',
  ntpdate: 'NTP clock synchronization client',
  openresty: 'Embedded web/API reverse proxy',
  'robot-ops-agent': 'Remote fleet operations management agent',
  vector: 'Log and observability forwarding agent',
  'victoria-metrics': 'Time-series metrics storage/agent',
};

const KNOWN_COLUMNS = {
  // Identity
  id: { label: 'Bot', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Unique robot identifier (always pinned as the first column)' },
  type: { label: 'Type', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Hardware fleet type derived from API version (HTM or VTM)' },
  ip: { label: 'IP', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Robot Wi-Fi / LAN IP address' },
  vda_version: { label: 'VDA version', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Vehicle Data Agent software version checked against baseline' },
  api_version: { label: 'API version', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Robot platform API version identifier' },
  collected_at: { label: 'Collected at', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Timestamp when this telemetry snapshot was gathered' },
  vv_description: { label: 'VV description', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Vehicle variant and platform description' },
  firmware_configs_error: { label: 'FW config error', group: 'Identity', appliesTo: ['HTM', 'VTM'], description: 'Error message if firmware config could not be read' },

  // Firmware summary
  fw_differs: { label: 'FW components', group: 'Firmware versions', appliesTo: ['HTM', 'VTM'], description: 'Summary of firmware components differing from baseline' },

  // PLC
  plc_status: { label: 'PLC configured', group: 'PLC', appliesTo: ['HTM', 'VTM'], description: 'Whether PLC master IP matches the expected baseline IP' },
  plc_ab_master_ip: { label: 'PLC master IP', group: 'PLC', appliesTo: ['HTM', 'VTM'], description: 'Configured Allen-Bradley PLC master IP address' },
  plc_configured: { label: 'PLC raw flag', group: 'PLC', appliesTo: ['HTM', 'VTM'], description: 'Raw plc_configured value reported by the bot' },

  // System
  ram_use: { label: 'RAM in use', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Percentage of system memory currently used' },
  disk_use: { label: 'Disk use', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Highest disk usage percentage across mounted filesystems' },
  'sys.cpu_temp_c': { label: 'CPU temperature', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'CPU package temperature in degrees Celsius (°C)' },
  'sys.mem_used_pct': { label: 'Memory details', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Raw memory used/total string and percentage' },
  'sys.disk_all': { label: 'All disk mounts', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Space usage across all mounted partitions' },
  'sys.disk_root': { label: 'Root disk (/)', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Usage breakdown for the root (/) filesystem' },
  'sys.uptime': { label: 'System uptime', group: 'System', appliesTo: ['HTM', 'VTM'], description: 'Elapsed time since the bot last booted' },

  // Map
  map_group: { label: 'Map group', group: 'Map', appliesTo: ['HTM', 'VTM'], description: 'Active map group / floor name loaded on the bot' },
  map_status: { label: 'Map status', group: 'Map', appliesTo: ['HTM', 'VTM'], description: 'Map health status (ok, missing, unknown)' },
  map_md5: { label: 'Map MD5', group: 'Map', appliesTo: ['HTM', 'VTM'], description: 'MD5 checksum of the active map file' },
  map_modified: { label: 'Map modified', group: 'Map', appliesTo: ['HTM', 'VTM'], description: 'Last modification timestamp of the active map' },
  map_size_bytes: { label: 'Map size', group: 'Map', appliesTo: ['HTM', 'VTM'], description: 'Active map file size in bytes' },

  // Time
  bot_time_local: { label: 'Bot time', group: 'Time', appliesTo: ['HTM', 'VTM'], description: 'Local clock time reported by the bot' },
  bot_time_utc: { label: 'Bot UTC time', group: 'Time', appliesTo: ['HTM', 'VTM'], description: 'UTC clock time reported by the bot' },
  time_drift_sec: { label: 'Clock drift', group: 'Time', appliesTo: ['HTM', 'VTM'], description: 'Clock offset in seconds relative to collection host' },
  ntp_synced: { label: 'NTP synced', group: 'Time', appliesTo: ['HTM', 'VTM'], description: 'Whether NTP clock synchronization is active' },
  time_error: { label: 'Time error', group: 'Time', appliesTo: ['HTM', 'VTM'], description: 'Error reported while reading bot time' },

  // Speed
  forward_top_speed: { label: 'Forward top speed', group: 'Speed', appliesTo: ['HTM', 'VTM'], description: 'Unloaded forward top speed (m/s) for the bot type' },
  [HTM_SPEED_COL]: { label: 'HTM forward speed', group: 'Speed', appliesTo: ['HTM'], description: 'HTM M5FBOOTS unloaded forward top speed (m/s)' },
  [VTM_SPEED_COL]: { label: 'VTM forward speed', group: 'Speed', appliesTo: ['VTM'], description: 'VTM C56BOOTS unloaded forward top speed (m/s)' },

  // Config
  'fw.system.nav.config.barrier_params.obs_error_time': {
    label: 'Obstacle error time',
    group: 'Config',
    appliesTo: ['HTM'],
    description: 'Navigation barrier obstacle error timeout parameter (HTM)',
  },
  'fw.hardware.basic.camera_to_back_pack_distance': {
    label: 'Camera to backpack',
    group: 'Config',
    appliesTo: ['VTM'],
    description: 'Distance from camera sensor to robot backpack (VTM)',
  },
  'fw.system.nav.config.enable_camera_recheck': {
    label: 'Enable camera recheck',
    group: 'Config',
    appliesTo: ['VTM'],
    description: 'Camera recheck feature toggle for VTM (expected 0; 1 when enabled)',
  },
  'fw.system.nav.config.camera_recheck_position': {
    label: 'Camera recheck position',
    group: 'Config',
    appliesTo: ['VTM'],
    description: 'Camera recheck trigger position parameter for VTM (default 700)',
  },
  'fw.system.nav.config.camera_recheck_threshold': {
    label: 'Camera recheck threshold',
    group: 'Config',
    appliesTo: ['VTM'],
    description: 'Camera recheck threshold parameter for VTM (default 25)',
  },
};

const ACRONYMS = new Set(['ipu', 'mc', 'qr', 'ntp', 'api', 'vda', 'plc', 'utc', 'md5', 'cpu', 'ram']);

function humanizeToken(raw) {
  const spaced = String(raw || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return raw;
  const words = spaced.split(/\s+/);
  return words
    .map((w, idx) => {
      const low = w.toLowerCase();
      if (ACRONYMS.has(low)) return low.toUpperCase();
      if (idx === 0) return w.charAt(0).toUpperCase() + w.slice(1);
      return w;
    })
    .join(' ');
}

function normAppName(name) {
  return String(name || '').toLowerCase().replace(/-/g, '_');
}

/**
 * Build a comparison context from HTM & VTM baseline FW component maps so
 * single-type apps are derived automatically rather than hardcoded.
 */
export function buildFwBaselineContext(htmFw = {}, vtmFw = {}) {
  const htmKeys = new Set(Object.keys(htmFw || {}));
  const vtmKeys = new Set(Object.keys(vtmFw || {}));
  const htmNorms = new Set([...htmKeys].map(normAppName));
  const vtmNorms = new Set([...vtmKeys].map(normAppName));
  if (htmKeys.has('FlashHoldMC_9')) htmNorms.add('flashholdmc');
  if (vtmKeys.has('FlashHoldMC_9')) vtmNorms.add('flashholdmc');
  return { htmKeys, vtmKeys, htmNorms, vtmNorms };
}

function prefixAppliesTo(colName, label = '') {
  const nameStr = String(colName || '');
  const labelStr = String(label || '');
  const isVtm = /(?:^|[\s_.-])vtm(?:$|[\s_.-])/i.test(nameStr) || /(?:^|[\s_.-])vtm(?:$|[\s_.-])/i.test(labelStr);
  const isHtm = /(?:^|[\s_.-])htm(?:$|[\s_.-])/i.test(nameStr) || /(?:^|[\s_.-])htm(?:$|[\s_.-])/i.test(labelStr);
  if (isVtm && !isHtm) return ['VTM'];
  if (isHtm && !isVtm) return ['HTM'];
  return null;
}

export function isRealValue(val) {
  if (val === undefined || val === null) return false;
  const s = String(val).trim();
  if (!s) return false;
  const low = s.toLowerCase();
  return low !== 'unknown' && low !== 'n/a' && low !== 'dead_bot';
}

export function getColAppliesTo(colName, fwBaselineCtx = null) {
  if (KNOWN_COLUMNS[colName]?.appliesTo) {
    return [...KNOWN_COLUMNS[colName].appliesTo];
  }

  if (colName.startsWith('fw.hardware.sensors.lidar.lidar[1].')) {
    return ['VTM'];
  }
  if (colName.startsWith('fw.hardware.sensors.lidar.lidar[0].')) {
    return ['HTM', 'VTM'];
  }

  if (colName.startsWith(FW_VERSIONS_PREFIX)) {
    const comp = colName.slice(FW_VERSIONS_PREFIX.length);
    if (fwBaselineCtx) {
      const inH = fwBaselineCtx.htmKeys.has(comp);
      const inV = fwBaselineCtx.vtmKeys.has(comp);
      if (inH && !inV) return ['HTM'];
      if (!inH && inV) return ['VTM'];
    }
    return ['HTM', 'VTM'];
  }

  if (colName.startsWith('app_')) {
    const compNorm = colName.slice(4);
    if (fwBaselineCtx) {
      const inH = fwBaselineCtx.htmNorms.has(compNorm);
      const inV = fwBaselineCtx.vtmNorms.has(compNorm);
      if (inH && !inV) return ['HTM'];
      if (!inH && inV) return ['VTM'];
    }
    return ['HTM', 'VTM'];
  }

  const byPrefix = prefixAppliesTo(colName);
  if (byPrefix) return byPrefix;

  return ['HTM', 'VTM'];
}

export function isColumnApplicableToType(colName, type, fwBaselineCtx = null) {
  return getColAppliesTo(colName, fwBaselineCtx).includes(type);
}

/**
 * Strip redundant "HTM " / "VTM " (or htm_ / vtm_) prefix when inside a single-type tab.
 */
export function labelForType(label, activeType) {
  const s = String(label || '');
  if (!activeType) return s;
  const re = new RegExp(`^${activeType}[\\s_]+`, 'i');
  if (!re.test(s)) return s;
  const stripped = s.replace(re, '').trim();
  if (!stripped) return s;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function classifyColumnGroup(colName) {
  if (KNOWN_COLUMNS[colName]) return KNOWN_COLUMNS[colName].group;
  if (colName === 'speed_config_dir' || colName === 'speed_config_error' || colName === 'camera_configs_raw') {
    return 'Identity';
  }
  if (colName.startsWith('map_')) return 'Map';
  if (colName.startsWith('plc_')) return 'PLC';
  if (colName.startsWith('sys.')) return 'System';
  if (colName.startsWith(FW_VERSIONS_PREFIX)) return 'Firmware versions';
  if (colName.startsWith('speed.')) return 'Speed';
  if (colName.startsWith('cam.') || colName.startsWith('fw.')) return 'Config';
  return 'Other';
}

export function classifyFwSubsection(compName) {
  if (CORE_NAV_FW.has(compName)) return 'Core navigation (key check)';
  if (SENSOR_DRIVER_FW.has(compName)) return 'Sensors and drivers';
  return 'Other';
}

export function getColumnMeta(colName, opts = {}) {
  const { fwBaselineCtx = null, activeType = null } = opts;

  let meta;
  if (KNOWN_COLUMNS[colName]) {
    meta = { name: colName, ...KNOWN_COLUMNS[colName], appliesTo: [...KNOWN_COLUMNS[colName].appliesTo] };
  } else if (colName.startsWith(FW_VERSIONS_PREFIX)) {
    const comp = colName.slice(FW_VERSIONS_PREFIX.length);
    meta = {
      name: colName,
      label: humanizeToken(comp),
      group: 'Firmware versions',
      subsection: classifyFwSubsection(comp),
      fwComponent: comp,
      appliesTo: getColAppliesTo(colName, fwBaselineCtx),
      description: FW_DESCRIPTIONS[comp] || `Installed version of ${comp} firmware component`,
    };
  } else {
    const lidarMatch = /^fw\.hardware\.sensors\.lidar\.lidar\[(\d+)\]\.sensor_pos\.(\w+)$/.exec(colName);
    if (lidarMatch) {
      const idx = lidarMatch[1];
      const axis = lidarMatch[2].toUpperCase();
      const isRot = axis.startsWith('R');
      meta = {
        name: colName,
        label: `Lidar ${idx} ${axis}`,
        group: 'Config',
        appliesTo: getColAppliesTo(colName, fwBaselineCtx),
        description: `Lidar ${idx} mounting ${isRot ? 'rotation' : 'translation'} along ${axis.slice(1)} axis`,
      };
    } else if (colName.startsWith('app_')) {
      const comp = colName.slice(4);
      meta = {
        name: colName,
        label: `${humanizeToken(comp)} (legacy)`,
        group: 'Other',
        appliesTo: getColAppliesTo(colName, fwBaselineCtx),
        description: `Legacy sheet column alias for ${comp} firmware version`,
      };
    } else {
      const parts = colName.split('.');
      const tail = parts[parts.length - 1] || colName;
      const label = humanizeToken(tail);
      meta = {
        name: colName,
        label,
        group: classifyColumnGroup(colName),
        appliesTo: prefixAppliesTo(colName, label) || getColAppliesTo(colName, fwBaselineCtx),
        description: `Telemetry field ${colName}`,
      };
    }
  }

  if (activeType) {
    meta = { ...meta, label: labelForType(meta.label, activeType) };
  }
  return meta;
}

export function filterCatalogForType(catalog, activeType) {
  if (!activeType) return catalog || [];
  return (catalog || [])
    .filter((c) => !Array.isArray(c.appliesTo) || c.appliesTo.includes(activeType))
    .map((c) => ({
      ...c,
      label: labelForType(c.label, activeType),
    }));
}

/**
 * Create the single canonical getColumnsForType(type) resolver for a fleet snapshot.
 * A column is included for a type ONLY if:
 *   a) its appliesTo list contains that type, AND
 *   b) it is computed OR at least one reachable bot of that type has a real value for it.
 */
export function buildGetColumnsForType({ computedNames = [], headers = [], prelimBots = [], expectedByType = {} }) {
  const fwBaselineCtx = buildFwBaselineContext(expectedByType.HTM?.fw, expectedByType.VTM?.fw);
  const hasRealByType = { HTM: new Set(), VTM: new Set() };
  const reachCountByType = { HTM: 0, VTM: 0 };

  for (const b of prelimBots) {
    if (b.no_live_data) continue;
    reachCountByType[b.type] = (reachCountByType[b.type] || 0) + 1;
    for (const [k, v] of Object.entries(b.raw_row || {})) {
      if (isRealValue(v)) {
        hasRealByType[b.type]?.add(k);
      }
    }
  }

  const computedList = computedNames.map((name) => ({ ...getColumnMeta(name, { fwBaselineCtx }), is_computed: true }));
  const computedSet = new Set(computedNames);
  const rawList = [...headers]
    .sort()
    .filter((col) => !computedSet.has(col))
    .map((col) => ({ ...getColumnMeta(col, { fwBaselineCtx }), is_computed: false }));
  const allDefs = [...computedList, ...rawList];

  const cache = {};
  for (const typ of ['HTM', 'VTM']) {
    const reachCnt = reachCountByType[typ] || 0;
    const realSet = hasRealByType[typ];
    cache[typ] = allDefs
      .filter((col) => {
        if (!col.appliesTo.includes(typ)) return false;
        if (col.is_computed) return true;
        return reachCnt === 0 || realSet.has(col.name);
      })
      .map((col) => ({
        ...col,
        label: labelForType(col.label, typ),
      }));
  }

  return (type) => cache[type] || [];
}

/**
 * Column table header label (concise for table <th> and CSV export).
 */
export const TABLE_COLUMN_LABELS = {
  id: 'Bot',
  type: 'Type',
  ip: 'IP',
  vda_version: 'VDA version',
  fw_differs: 'FW components',
  bot_time_local: 'Bot time',
  map_group: 'Map group',
  map_modified: 'Map modified',
  plc_status: 'PLC configured',
  plc_ab_master_ip: 'PLC master IP',
  ram_use: 'RAM in use',
  disk_use: 'Disk use',
  forward_top_speed: 'Forward top speed',
};

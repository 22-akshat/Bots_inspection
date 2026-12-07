// Compare two imports (or two snapshots of one bot).
import { cfgFor, appCol, FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';
import { typeOf } from './analysis.js';

const norm = (v) => (v === undefined || v === null ? '' : String(v));

function fieldList(type, baselines, extras, a, b) {
  const fields = [
    { key: 'ip', label: 'ip', kind: 'ip' },
    { key: 'api_version', label: 'type', kind: 'type' },
    { key: 'vda_version', label: 'VDA', kind: 'vda' },
    { key: 'map_md5', label: 'map_md5', kind: 'map' },
    { key: 'plc_ab_master_ip', label: 'plc_ab_master_ip', kind: 'plc' },
  ];
  if (type === 'HTM') fields.push({ key: HTM_SPEED_COL, label: 'forward_top_speed', kind: 'speed' });
  else if (type === 'VTM') fields.push({ key: VTM_SPEED_COL, label: 'forward_top_speed', kind: 'speed' });

  const seen = new Set();
  const addFw = (col, label) => { if (!seen.has(col)) { seen.add(col); fields.push({ key: col, label, kind: 'fw' }); } };
  [a, b].forEach((rec) => {
    Object.keys(rec).forEach((k) => {
      if (k.indexOf(FW_VERSIONS_PREFIX) === 0) addFw(k, 'FW: ' + k.slice(FW_VERSIONS_PREFIX.length));
    });
  });
  Object.keys(baselines[type.toLowerCase()] || {}).forEach((app) => addFw(appCol(app), app));
  [a, b].forEach((rec) => Object.keys(rec).forEach((k) => { if (k.indexOf('app_') === 0) addFw(k, k.slice(4)); }));
  if (type === 'HTM' || type === 'VTM') cfgFor(type, extras).forEach((c) => fields.push({ key: c.key, label: c.label, kind: 'cfg' }));
  return fields;
}

/** Changes between two records of the same bot. A bot that is dead on either side only reports reachability. */
export function diffBot(prev, next, baselines, extras = []) {
  const type = typeOf(next) !== '?' ? typeOf(next) : typeOf(prev);
  const deadPrev = prev.bot_status === 'dead_bot' || prev.vda_version === 'dead_bot';
  const deadNext = next.bot_status === 'dead_bot' || next.vda_version === 'dead_bot';
  const fields = fieldList(type, baselines, extras, prev, next);
  const changes = [];
  if (deadPrev !== deadNext) {
    changes.push({
      key: 'reachability',
      label: 'reachability',
      kind: 'status',
      from: deadPrev ? 'dead_bot' : 'reachable',
      to: deadNext ? 'dead_bot' : 'reachable',
    });
  }
  fields.forEach((f) => {
    if ((deadPrev || deadNext) && f.kind !== 'ip' && f.kind !== 'type') return;
    const from = norm(prev[f.key]);
    const to = norm(next[f.key]);
    if (from !== to) changes.push({ key: f.key, label: f.label, kind: f.kind, from: from || '(blank)', to: to || '(blank)' });
  });
  return changes;
}

/**
 * Compare the latest import against an earlier one.
 * Bots that disappeared from the new sheet are not reported (only counted in summary.removed).
 */
export function diffImports(prevRecords, nextRecords, baselines, extras = []) {
  const prevMap = new Map(prevRecords.map((r) => [String(r.id).trim(), r]));
  const changedBots = [];
  const added = [];
  let unchanged = 0;
  const byType = { HTM: { compared: 0, changedBots: 0, unchanged: 0, added: 0 }, VTM: { compared: 0, changedBots: 0, unchanged: 0, added: 0 } };
  const seen = new Set();

  nextRecords.forEach((next) => {
    const id = String(next.id).trim();
    seen.add(id);
    const prev = prevMap.get(id);
    const type = typeOf(next);
    if (!prev) {
      added.push({ id, ip: next.ip || '', status: next.bot_status || '', type });
      if (byType[type]) byType[type].added++;
      return;
    }
    const resolvedType = type !== '?' ? type : typeOf(prev);
    if (byType[resolvedType]) byType[resolvedType].compared++;
    const changes = diffBot(prev, next, baselines, extras);
    if (changes.length) {
      changedBots.push({ id, ip: next.ip || '', type: resolvedType, changes });
      if (byType[resolvedType]) byType[resolvedType].changedBots++;
    } else {
      unchanged++;
      if (byType[resolvedType]) byType[resolvedType].unchanged++;
    }
  });
  let removed = 0;
  prevMap.forEach((_, id) => { if (!seen.has(id)) removed++; });

  const groupMap = new Map();
  const transitions = new Map();
  changedBots.forEach((b) => {
    b.changes.forEach((c) => {
      if (c.kind === 'status') {
        const k = c.from + ' → ' + c.to;
        const t = transitions.get(k) || { label: k, from: c.from, to: c.to, botIds: [] };
        t.botIds.push(b.id);
        transitions.set(k, t);
        return;
      }
      const k = [b.type, c.kind, c.label, c.from, c.to].join('\u0001');
      const g = groupMap.get(k) || { type: b.type, kind: c.kind, label: c.label, from: c.from, to: c.to, botIds: [] };
      g.botIds.push(b.id);
      groupMap.set(k, g);
    });
  });
  const byCount = (a, b) => b.botIds.length - a.botIds.length || a.label.localeCompare(b.label);
  return {
    summary: { compared: nextRecords.length - added.length, changedBots: changedBots.length, unchanged, added: added.length, removed },
    byType,
    changedBots: changedBots.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    added: added.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    groups: [...groupMap.values()].sort(byCount),
    transitions: [...transitions.values()].sort(byCount),
  };
}

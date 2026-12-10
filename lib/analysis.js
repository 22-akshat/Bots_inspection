// Pure functions: compare bots with the baseline, find odd values, count things.
import { cfgFor, appCol } from './constants.js';

export function typeOf(rec) {
  const t = String(rec.api_version || '').toUpperCase();
  return t.indexOf('HTM') === 0 ? 'HTM' : t.indexOf('VTM') === 0 ? 'VTM' : '?';
}

function modeOf(values) {
  const cnt = new Map();
  let best = null;
  let n = 0;
  for (const v of values) {
    const c = (cnt.get(v) || 0) + 1;
    cnt.set(v, c);
    if (c > n) { n = c; best = v; }
  }
  return best;
}

export function columnsFor(type, extras = []) {
  return ['Bot', 'IP', 'Status', 'VDA', 'Apps on baseline'].concat(cfgFor(type, extras).map((c) => c.label));
}

/**
 * records: array of { id, ip, bot_status, api_version, vda_version, app_*, ...config columns }
 * baselines: { htm: {app:{v,note}}, vtm: {...} }
 * extras: extra config column names
 */
export function analyze(records, baselines, extras = []) {
  const bots = records.map((r) => {
    const dead = r.bot_status === 'dead_bot';
    const hasCached = Boolean(r._stale_from);
    const noLiveData = dead && !hasCached;
    const rawVda = String(r.vda_version || '').trim();
    const rawMapGroup = String(r.map_group || '').trim();
    return {
      rec: r,
      id: String(r.id).trim(),
      ip: r.ip || '',
      status: r.bot_status || '',
      type: typeOf(r),
      model: String(r.api_version || '').trim() || '(blank)',
      vda: rawVda,
      vdaKey: noLiveData || rawVda === 'dead_bot' ? 'No response' : (rawVda || '(blank)'),
      statusKey: String(r.bot_status || '').trim() || '(blank)',
      mapGroupKey: noLiveData || !rawMapGroup ? 'none' : rawMapGroup,
      dead,
      noLiveData,
    };
  });
  const vdaMode = modeOf(
    bots.filter((b) => !b.noLiveData && b.vdaKey !== 'No response' && b.vdaKey !== '(blank)').map((b) => b.vdaKey)
  );
  const out = { bots, HTM: [], VTM: [], other: [], mismatches: [], counts: {}, extras, vdaMode };

  ['HTM', 'VTM'].forEach((type) => {
    const group = bots.filter((b) => b.type === type);
    const cfg = cfgFor(type, extras);
    const bl = baselines[type.toLowerCase()] || {};
    const apps = Object.keys(bl);
    const live = group.filter((b) => !b.noLiveData);
    const modes = {};
    cfg.forEach((c) => {
      modes[c.key] = modeOf(live.map((b) => b.rec[c.key]).filter((v) => v !== undefined && v !== ''));
    });
    const vdaMode = modeOf(live.map((b) => b.vda).filter(Boolean));

    group.forEach((b) => {
      let issue = b.status === 'error' || b.status === 'dead';
      const bad = [];
      if (!b.noLiveData) {
        apps.forEach((app) => {
          const actual = b.rec[appCol(app)] || '';
          if (actual !== bl[app].v) bad.push({ app, expected: bl[app].v, found: actual || '(not installed)' });
        });
      }
      b.bad = bad;
      b.appsMatch = b.noLiveData ? '' : apps.length - bad.length + '/' + apps.length;
      if (bad.length) issue = true;
      const off = b.noLiveData ? 'off' : '';
      const cells = [];
      cells.push({ t: b.id, c: 'bold', num: true });
      cells.push({ t: b.ip, c: off });
      cells.push({ t: b.status, c: b.dead ? 'off' : b.status === 'ready' ? 'ok' : b.status === 'error' || b.status === 'dead' ? 'bad' : '' });
      if (b.noLiveData) cells.push({ t: '—', c: 'off' });
      else if (vdaMode && b.vda !== vdaMode) { cells.push({ t: b.vda || 'missing', c: 'warn' }); issue = true; }
      else cells.push({ t: b.vda, c: '' });
      cells.push(b.noLiveData ? { t: '—', c: 'off' } : { t: b.appsMatch, c: bad.length ? 'bad' : 'ok' });
      cfg.forEach((c) => {
        const v = b.rec[c.key];
        if (b.noLiveData) cells.push({ t: '—', c: 'off' });
        else if (v === undefined || v === '') { cells.push({ t: 'missing', c: 'warn' }); issue = true; }
        else if (modes[c.key] !== null && v !== modes[c.key]) { cells.push({ t: v, c: 'warn', num: true }); issue = true; }
        else cells.push({ t: v, c: '', num: true });
      });
      b.cells = cells;
      b.issue = issue;
      bad.forEach((m) => out.mismatches.push({ id: b.id, type, ip: b.ip, status: b.status, ...m }));
    });
    group.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    out[type] = group;
  });

  out.other = bots.filter((b) => b.type === '?');
  out.mismatches.sort((a, b) => (a.type + a.id).localeCompare(b.type + b.id, undefined, { numeric: true }));
  out.counts = computeStats(out);
  return out;
}

export function fleetSummary(bots) {
  return {
    total: bots.length,
    dead: bots.filter((b) => b.dead).length,
    withData: bots.filter((b) => !b.dead).length,
    offBaseline: bots.filter((b) => b.bad && b.bad.length).length,
    withProblem: bots.filter((b) => b.issue).length,
  };
}

export function computeStats(model) {
  const bots = model.bots;
  const status = {};
  bots.forEach((b) => {
    const k = b.type + '|' + (b.status || '(blank)');
    status[k] = (status[k] || 0) + 1;
  });
  return {
    ...fleetSummary(bots),
    htm: model.HTM.length,
    vtm: model.VTM.length,
    unknown: model.other.length,
    status,
  };
}

function tally(values) {
  const m = new Map();
  values.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
  return [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
}

/** Spread of values across bots that sent data: versions per app, VDA, config values, status. */
export function distributions(model, baselines, extras = []) {
  const res = { vda: {}, status: {}, apps: {}, cfg: {} };
  ['HTM', 'VTM'].forEach((type) => {
    const live = model[type].filter((b) => !b.dead);
    const bl = baselines[type.toLowerCase()] || {};
    res.vda[type] = tally(live.map((b) => b.vda || '(blank)'));
    res.status[type] = tally(model[type].map((b) => b.status || '(blank)'));
    res.apps[type] = Object.keys(bl).map((app) => ({
      app,
      baseline: bl[app].v,
      versions: tally(live.map((b) => b.rec[appCol(app)] || '(not installed)')).map((x) => ({ ...x, isBaseline: x.value === bl[app].v })),
    }));
    res.cfg[type] = cfgFor(type, extras).map((c) => ({
      key: c.key,
      label: c.label,
      values: tally(live.map((b) => (b.rec[c.key] === undefined || b.rec[c.key] === '' ? '(missing)' : b.rec[c.key]))),
    }));
  });
  return res;
}

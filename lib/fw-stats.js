import { FW_VERSIONS_PREFIX } from './constants.js';

/**
 * Return true when a raw firmware value should be treated as "not reported"
 * (empty, ERROR*, or unknown). Exact string comparison; no trimming or normalization.
 */
export function isFwNotReportedValue(rawVal) {
  if (rawVal === undefined || rawVal === null) return true;
  const s = String(rawVal);
  if (s === '') return true;
  if (s.toLowerCase() === 'unknown') return true;
  if (s.toUpperCase().startsWith('ERROR')) return true;
  return false;
}

/**
 * Read a bot's raw firmware component string without trimming or normalizing.
 */
export function getBotFwRawValue(bot, comp) {
  const row = bot?.raw_row;
  if (!row) return '';
  const primary = row[FW_VERSIONS_PREFIX + comp];
  if (primary !== undefined && primary !== null && String(primary) !== '') {
    return String(primary);
  }
  const legacyKey = 'app_' + String(comp).toLowerCase().replace(/-/g, '_');
  const legacy = row[legacyKey];
  if (legacy !== undefined && legacy !== null && String(legacy) !== '') {
    return String(legacy);
  }
  return '';
}

/**
 * Evaluate a single reachable bot against one firmware component's expected version.
 * Exact string comparison (no trim/normalization).
 * Returns `{ status: 'ok' | 'wrong' | 'notReported', actual: string, isAbsentOk: boolean }`.
 */
export function evaluateBotFwComponent(bot, comp, expectedVersion) {
  if (bot?.fw_error && bot.fw_error !== 'dead_bot') {
    return { status: 'notReported', actual: '', isAbsentOk: false };
  }

  const actual = getBotFwRawValue(bot, comp);
  const exp = expectedVersion ?? '';

  if (exp === 'absent') {
    if (actual === '') {
      return { status: 'ok', actual: 'absent', isAbsentOk: true };
    }
    if (isFwNotReportedValue(actual)) {
      return { status: 'notReported', actual, isAbsentOk: false };
    }
    return { status: 'wrong', actual, isAbsentOk: false };
  }

  if (isFwNotReportedValue(actual)) {
    return { status: 'notReported', actual, isAbsentOk: false };
  }
  if (actual === exp) {
    return { status: 'ok', actual, isAbsentOk: false };
  }
  return { status: 'wrong', actual, isAbsentOk: false };
}

function mostCommonNonEmpty(values) {
  const counts = new Map();
  let best = '';
  let bestCount = 0;
  for (const v of values) {
    if (isFwNotReportedValue(v)) continue;
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      bestCount = c;
      best = v;
    }
  }
  return best;
}

/**
 * Resolve `{ [comp]: expectedVersion }` from baselineExpected, falling back to fleet usual
 * (among reachable bots) when a baseline entry is missing or blank.
 */
export function resolveFwExpectedMap(bots, baselineExpected) {
  const reachBots = (bots || []).filter((b) => !b.is_dead);
  const out = {};

  const computeFleetUsual = (comp) => {
    const readable = reachBots.filter((b) => !(b.fw_error && b.fw_error !== 'dead_bot'));
    const vals = readable.map((b) => getBotFwRawValue(b, comp));
    return mostCommonNonEmpty(vals) || 'absent';
  };

  const entries = baselineExpected && typeof baselineExpected === 'object'
    ? Object.entries(baselineExpected)
    : [];

  if (entries.length > 0) {
    for (const [comp, rawEntry] of entries) {
      const rawVer = typeof rawEntry === 'object' && rawEntry !== null ? rawEntry.v : rawEntry;
      const v = rawVer === undefined || rawVer === null ? '' : String(rawVer);
      if (v.toLowerCase() === 'ignore') continue;
      out[comp] = v !== '' ? v : computeFleetUsual(comp);
    }
    return out;
  }

  // Fallback: discover FW version columns present in reachable bots
  const discovered = new Set();
  for (const b of reachBots) {
    for (const k of Object.keys(b.raw_row || {})) {
      if (k.startsWith(FW_VERSIONS_PREFIX)) {
        discovered.add(k.slice(FW_VERSIONS_PREFIX.length));
      }
    }
  }
  for (const comp of [...discovered].sort()) {
    out[comp] = computeFleetUsual(comp);
  }
  return out;
}

/**
 * Test whether a bot matches active FW panel filters.
 * Within the same component: OR across selected statuses / wrong versions.
 * Across different components: AND.
 * Dead bots never match FW component filters.
 */
export function botMatchesFwFilters(bot, fwFilters, expectedMap, excludeComp = null) {
  if (!bot || bot.is_dead) return false;
  if (!fwFilters || typeof fwFilters !== 'object') return true;

  for (const [comp, sel] of Object.entries(fwFilters)) {
    if (excludeComp && comp === excludeComp) continue;
    if (!sel) continue;
    const statuses = sel.statuses || [];
    const wrongVersions = sel.wrongVersions || [];
    if (statuses.length === 0 && wrongVersions.length === 0) continue;

    const res = evaluateBotFwComponent(bot, comp, expectedMap?.[comp]);
    let matchedComp = false;

    if (statuses.includes('ok') && res.status === 'ok') {
      matchedComp = true;
    }
    if (statuses.includes('notReported') && res.status === 'notReported') {
      matchedComp = true;
    }
    if ((statuses.includes('wrong') || wrongVersions.length > 0) && res.status === 'wrong') {
      if (wrongVersions.length === 0 || wrongVersions.includes(res.actual)) {
        matchedComp = true;
      }
    }

    if (!matchedComp) return false;
  }
  return true;
}

/**
 * Single source of truth for FW component stats (UI + table filtering + cross-filtering).
 * Only reachable bots (`!b.is_dead`) are counted.
 */
export function buildFwComponentStats(bots, baselineExpected, opts = {}) {
  const { fwFilters = null } = opts;
  const reachBots = (bots || []).filter((b) => !b.is_dead);
  const expectedMap = resolveFwExpectedMap(reachBots, baselineExpected);
  const hasFilters = Boolean(
    fwFilters &&
      Object.values(fwFilters).some(
        (s) => s && ((s.statuses && s.statuses.length > 0) || (s.wrongVersions && s.wrongVersions.length > 0))
      )
  );

  const components = Object.entries(expectedMap).map(([comp, expectedVersion]) => {
    const botsForComp = hasFilters
      ? reachBots.filter((b) => botMatchesFwFilters(b, fwFilters, expectedMap, comp))
      : reachBots;

    let okCount = 0;
    let versionOkCount = 0;
    let absentOkCount = 0;
    let wrongCount = 0;
    let notReportedCount = 0;
    const wrongVersionCounts = new Map();

    for (const bot of botsForComp) {
      const res = evaluateBotFwComponent(bot, comp, expectedVersion);
      if (res.status === 'ok') {
        okCount++;
        if (res.isAbsentOk) absentOkCount++;
        else versionOkCount++;
      } else if (res.status === 'wrong') {
        wrongCount++;
        wrongVersionCounts.set(res.actual, (wrongVersionCounts.get(res.actual) || 0) + 1);
      } else {
        notReportedCount++;
      }
    }

    const total = botsForComp.length;
    const okPct = total > 0 ? (okCount / total) * 100 : 0;
    const versionOkPct = total > 0 ? (versionOkCount / total) * 100 : 0;
    const absentOkPct = total > 0 ? (absentOkCount / total) * 100 : 0;
    const wrongPct = total > 0 ? (wrongCount / total) * 100 : 0;
    const notReportedPct = total > 0 ? (notReportedCount / total) * 100 : 0;

    const wrongVersions = [...wrongVersionCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([version, count]) => ({
        version,
        count,
        pct: total > 0 ? (count / total) * 100 : 0,
      }));

    return {
      component: comp,
      column: FW_VERSIONS_PREFIX + comp,
      expected: expectedVersion,
      totalCount: total,
      okCount,
      versionOkCount,
      absentOkCount,
      wrongCount,
      notReportedCount,
      okPct,
      versionOkPct,
      absentOkPct,
      wrongPct,
      notReportedPct,
      wrongVersions,
      isAllMatch: wrongCount === 0 && notReportedCount === 0,
    };
  });

  components.sort((a, b) => {
    if (b.wrongPct !== a.wrongPct) return b.wrongPct - a.wrongPct;
    if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount;
    if (b.notReportedPct !== a.notReportedPct) return b.notReportedPct - a.notReportedPct;
    return a.component.localeCompare(b.component);
  });

  const matchedBots = hasFilters
    ? reachBots.filter((b) => botMatchesFwFilters(b, fwFilters, expectedMap))
    : reachBots;

  return {
    totalReachable: reachBots.length,
    matchedCount: matchedBots.length,
    hasFilters,
    expectedMap,
    components,
    mismatchedComponents: components.filter((c) => !c.isAllMatch),
    allMatchComponents: components.filter((c) => c.isAllMatch),
  };
}

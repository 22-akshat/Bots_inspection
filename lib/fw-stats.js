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
 * Across different components: AND when `matchMode === 'all'` (default),
 * OR when `matchMode === 'any'` (used by "Select all wrong").
 * Dead bots never match FW component filters.
 */
export function botMatchesFwFilters(bot, fwFilters, expectedMap, excludeComp = null, matchMode = 'all') {
  if (!bot || bot.is_dead) return false;
  if (!fwFilters || typeof fwFilters !== 'object') return true;

  const activeEntries = Object.entries(fwFilters).filter(([comp, sel]) => {
    if (excludeComp && comp === excludeComp) return false;
    if (!sel) return false;
    const statuses = sel.statuses || [];
    const wrongVersions = sel.wrongVersions || [];
    return statuses.length > 0 || wrongVersions.length > 0;
  });

  if (activeEntries.length === 0) return true;

  const matchesComp = (comp, sel) => {
    const statuses = sel.statuses || [];
    const wrongVersions = sel.wrongVersions || [];
    const res = evaluateBotFwComponent(bot, comp, expectedMap?.[comp]);

    if (statuses.includes('ok') && res.status === 'ok') return true;
    if (statuses.includes('notReported') && res.status === 'notReported') return true;
    if (res.status === 'wrong') {
      if (statuses.includes('wrong')) return true;
      if (wrongVersions.length > 0 && wrongVersions.includes(res.actual)) return true;
    }
    return false;
  };

  if (matchMode === 'any') {
    return activeEntries.some(([comp, sel]) => matchesComp(comp, sel));
  }
  return activeEntries.every(([comp, sel]) => matchesComp(comp, sel));
}

/**
 * Single source of truth for FW component stats (UI + table filtering + cross-filtering).
 * Only reachable bots (`!b.is_dead`) are counted.
 */
export function buildFwComponentStats(bots, baselineExpected, opts = {}) {
  const { fwFilters = null, matchMode = 'all' } = opts;
  const reachBots = (bots || []).filter((b) => !b.is_dead);
  const expectedMap = resolveFwExpectedMap(reachBots, baselineExpected);
  const hasFilters = Boolean(
    fwFilters &&
      Object.values(fwFilters).some(
        (s) => s && ((s.statuses && s.statuses.length > 0) || (s.wrongVersions && s.wrongVersions.length > 0))
      )
  );

  const components = Object.entries(expectedMap).map(([comp, expectedVersion]) => {
    const botsForComp = hasFilters && matchMode !== 'any'
      ? reachBots.filter((b) => botMatchesFwFilters(b, fwFilters, expectedMap, comp, matchMode))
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
    ? reachBots.filter((b) => botMatchesFwFilters(b, fwFilters, expectedMap, null, matchMode))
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

/**
 * Build an OR-mode filter map selecting every wrong-version row across all components.
 */
export function buildWrongFwFilters(bots, baselineExpected) {
  const base = buildFwComponentStats(bots, baselineExpected);
  const fwFilters = {};
  const components = [];
  for (const c of base.components) {
    if (c.wrongCount > 0 && c.wrongVersions.length > 0) {
      fwFilters[c.component] = {
        statuses: [],
        wrongVersions: c.wrongVersions.map((v) => v.version),
      };
      components.push(c.component);
    }
  }
  return { fwFilters, components };
}

/**
 * Build an OR-mode filter map selecting every version row (ok, wrong, notReported)
 * across all components.
 */
export function buildAllFwFilters(bots, baselineExpected) {
  const base = buildFwComponentStats(bots, baselineExpected);
  const fwFilters = {};
  const components = [];
  for (const c of base.components) {
    const statuses = [];
    if (c.okCount > 0 || c.totalCount === 0) statuses.push('ok');
    if (c.notReportedCount > 0) statuses.push('notReported');
    const wrongVersions = c.wrongVersions.map((v) => v.version);
    if (statuses.length > 0 || wrongVersions.length > 0) {
      fwFilters[c.component] = { statuses, wrongVersions };
      components.push(c.component);
    }
  }
  return { fwFilters, components };
}

function compareIdsNumeric(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  const na = /^\d+$/.test(sa) ? Number(sa) : null;
  const nb = /^\d+$/.test(sb) ? Number(sb) : null;
  if (na !== null && nb !== null) return na - nb;
  if (na !== null) return -1;
  if (nb !== null) return 1;
  return sa.localeCompare(sb, undefined, { numeric: true });
}

/**
 * Group bots by their complete firmware signature across all tracked components.
 * Exact string comparison; missing components are represented as "n/r" in the signature.
 * Dead bots with cached FW data are grouped using their cached FW data.
 * Only bots with no FW data at all (dead_bot without cache or all components n/r) go to "Unknown".
 * Groups are sorted by bot count descending (Group 1, Group 2, ...), and diffs are
 * computed against Group 1 (the largest group).
 */
export function buildFwGroups(bots, baselineExpected) {
  const allBots = bots || [];
  const expectedMap = resolveFwExpectedMap(allBots, baselineExpected);
  const comps = Object.keys(expectedMap).sort();

  const sigMap = new Map();
  const unknownBots = [];
  let unknownDeadCount = 0;
  let unknownNotReportedCount = 0;

  for (const bot of allBots) {
    if (bot.no_live_data || (bot.is_dead && !bot.has_cached_data)) {
      unknownBots.push(bot);
      unknownDeadCount++;
      continue;
    }
    if (bot.fw_error && bot.fw_error !== 'dead_bot') {
      unknownBots.push(bot);
      unknownNotReportedCount++;
      continue;
    }

    let reportedCount = 0;
    const versions = {};
    let isBaseline = comps.length > 0;
    const sigParts = [];

    for (const comp of comps) {
      const res = evaluateBotFwComponent(bot, comp, expectedMap[comp]);
      let ver;
      if (res.status === 'notReported') {
        ver = 'not reported';
        isBaseline = false;
      } else {
        reportedCount++;
        if (res.status !== 'ok') {
          isBaseline = false;
        }
        ver = res.isAbsentOk ? 'absent' : res.actual;
      }
      versions[comp] = ver;
      sigParts.push(`${comp}\u0000${ver}`);
    }

    if (reportedCount === 0) {
      unknownBots.push(bot);
      if (bot.is_dead) unknownDeadCount++;
      else unknownNotReportedCount++;
      continue;
    }

    const sig = sigParts.join('\u0001');
    if (!sigMap.has(sig)) {
      sigMap.set(sig, {
        signature: sig,
        versions,
        isBaseline,
        bots: [],
      });
    }
    sigMap.get(sig).bots.push(bot);
  }

  const rawGroups = [...sigMap.values()];
  for (const g of rawGroups) {
    g.bots.sort((a, b) => compareIdsNumeric(a.id, b.id));
  }
  rawGroups.sort((a, b) => {
    if (b.bots.length !== a.bots.length) return b.bots.length - a.bots.length;
    if (a.isBaseline !== b.isBaseline) return a.isBaseline ? -1 : 1;
    return compareIdsNumeric(a.bots[0]?.id, b.bots[0]?.id);
  });

  const refVersions = rawGroups[0]?.versions || {};
  const otherDiffCompsSet = new Set();
  const groups = rawGroups.map((g, idx) => {
    const diffs = [];
    if (idx > 0) {
      for (const comp of comps) {
        if (g.versions[comp] !== refVersions[comp]) {
          otherDiffCompsSet.add(comp);
          diffs.push({
            component: comp,
            version: g.versions[comp],
            group1Version: refVersions[comp],
            isNotReported: g.versions[comp] === 'not reported',
            isGroup1NotReported: refVersions[comp] === 'not reported',
          });
        }
      }
    }
    const nrComponents = comps.filter((comp) => g.versions[comp] === 'not reported');
    return {
      id: `group-${idx + 1}`,
      name: `Group ${idx + 1}`,
      isBaseline: g.isBaseline,
      isUnknown: false,
      count: g.bots.length,
      bots: g.bots,
      botIds: g.bots.map((b) => b.id),
      versions: g.versions,
      nrComponents,
      diffs,
      diffComponents: diffs.map((d) => d.component),
      sameAsGroup1Count: comps.length - diffs.length,
    };
  });
  if (groups[0]) {
    groups[0].diffComponents = [...otherDiffCompsSet].sort();
  }

  unknownBots.sort((a, b) => compareIdsNumeric(a.id, b.id));
  const unknownGroup = unknownBots.length > 0
    ? {
        id: 'unknown',
        name: 'Unknown',
        isBaseline: false,
        isUnknown: true,
        count: unknownBots.length,
        deadCount: unknownDeadCount,
        notReportedCount: unknownNotReportedCount,
        bots: unknownBots,
        botIds: unknownBots.map((b) => b.id),
        versions: {},
        nrComponents: [],
        diffs: [],
        diffComponents: [],
        sameAsGroup1Count: 0,
      }
    : null;

  return {
    totalComponents: comps.length,
    groups,
    unknownGroup,
    allGroups: unknownGroup ? [...groups, unknownGroup] : groups,
  };
}

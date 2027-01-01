// Normalization and accessors for Settings -> Extra Excel columns.
// Supports both legacy plain strings ("col_name") and objects ({ key, label, show, expected }).

export const EXTRA_SHOW_MODES = ['table', 'summary', 'drawer'];
export const DEFAULT_EXTRA_SHOW = ['table', 'drawer'];

const VALID_SHOW = new Set(EXTRA_SHOW_MODES);

/**
 * Extract the raw Excel column key from a string or extra-column object.
 */
export function extraColumnKey(item) {
  if (typeof item === 'string') return item.trim();
  if (item && typeof item === 'object') return String(item.key ?? item.column ?? '').trim();
  return '';
}

/**
 * Normalize a single extra-column entry to `{ key, label, show, expected }`.
 * Legacy plain strings default to `{ key, label: '', show: ['table', 'drawer'], expected: '' }`.
 */
export function normalizeExtraColumn(item) {
  const key = extraColumnKey(item);
  if (!key) return null;
  if (typeof item === 'string') {
    return {
      key,
      label: '',
      show: [...DEFAULT_EXTRA_SHOW],
      expected: '',
    };
  }
  const label = String(item.label ?? '').trim();
  const expected = String(item.expected ?? '').trim();
  let show;
  if (Array.isArray(item.show)) {
    const seen = new Set();
    show = [];
    for (const m of item.show) {
      const clean = String(m || '').trim();
      if (VALID_SHOW.has(clean) && !seen.has(clean)) {
        seen.add(clean);
        show.push(clean);
      }
    }
  } else {
    show = [...DEFAULT_EXTRA_SHOW];
  }
  return { key, label, show, expected };
}

/**
 * Normalize a list of extra-column entries (deduped by key, preserving first occurrence order).
 */
export function normalizeExtraColumns(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const norm = normalizeExtraColumn(raw);
    if (!norm || seen.has(norm.key)) continue;
    seen.add(norm.key);
    out.push(norm);
  }
  return out;
}

/**
 * Return custom label if configured, otherwise fallback.
 */
export function extraColumnLabel(item, fallback = '') {
  if (item && typeof item === 'object') {
    const l = String(item.label ?? '').trim();
    if (l) return l;
  }
  return fallback;
}

/**
 * Check whether an extra-column entry is enabled for a display mode ('table' | 'summary' | 'drawer').
 */
export function extraColumnHasShow(item, mode) {
  const norm = normalizeExtraColumn(item);
  return norm ? norm.show.includes(mode) : false;
}

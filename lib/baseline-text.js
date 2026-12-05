// Baseline <-> text ("app,version,note" per line) for the Settings page.
export function parseBaselineText(text) {
  const res = {};
  text.split(/\r?\n/).forEach((line) => {
    line = line.trim();
    if (!line || line[0] === '#') return;
    const p = line.split(',');
    if (p.length < 2) return;
    const app = p[0].trim();
    const v = p[1].trim();
    if (app && v) res[app] = { v, note: p.slice(2).join(',').trim() };
  });
  return res;
}

export function baselineToText(bl) {
  return Object.keys(bl).map((a) => a + ',' + bl[a].v + (bl[a].note ? ',' + bl[a].note : '')).join('\n');
}

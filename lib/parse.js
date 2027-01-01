// Reads bot_details.xlsx (or a .csv) in the browser and returns only the columns the app needs.
// The 24 MB sheet is streamed and never held in memory as a whole. Browser and Node 20+.
import { wantedSet, FW_VERSIONS_PREFIX } from './constants.js';
import { extraColumnKey } from './extra-columns.js';

function colIndex(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64;
  return n - 1;
}

function unesc(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, g) => {
    if (g === 'amp') return '&';
    if (g === 'lt') return '<';
    if (g === 'gt') return '>';
    if (g === 'quot') return '"';
    if (g === 'apos') return "'";
    if (g[1] === 'x') return String.fromCodePoint(parseInt(g.slice(2), 16));
    return String.fromCodePoint(parseInt(g.slice(1), 10));
  });
}

/* ---------- zip ---------- */
async function zipEntries(blob) {
  const tailLen = Math.min(blob.size, 70000);
  const tail = await blob.slice(blob.size - tailLen).arrayBuffer();
  const dv = new DataView(tail);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not a valid .xlsx file.');
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff) throw new Error('ZIP64 files are not supported.');
  const cd = await blob.slice(cdOff, cdOff + cdSize).arrayBuffer();
  const cv = new DataView(cd);
  const bytes = new Uint8Array(cd);
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  while (p + 46 <= cd.byteLength && cv.getUint32(p, true) === 0x02014b50) {
    const nameLen = cv.getUint16(p + 28, true);
    const extraLen = cv.getUint16(p + 30, true);
    const comLen = cv.getUint16(p + 32, true);
    out.push({
      method: cv.getUint16(p + 10, true),
      csize: cv.getUint32(p + 20, true),
      usize: cv.getUint32(p + 24, true),
      off: cv.getUint32(p + 42, true),
      name: dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + extraLen + comLen;
  }
  return out;
}

async function entryStream(blob, e) {
  const lh = new DataView(await blob.slice(e.off, e.off + 30).arrayBuffer());
  const start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const raw = blob.slice(start, start + e.csize).stream();
  if (e.method === 0) return raw;
  if (e.method === 8) return raw.pipeThrough(new DecompressionStream('deflate-raw'));
  throw new Error('Unsupported zip compression (method ' + e.method + ').');
}

async function entryText(blob, e) {
  return new Response(await entryStream(blob, e)).text();
}

/* ---------- sheet xml ---------- */
const CELL = /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const TEXT = /<t[^>]*>([\s\S]*?)<\/t>/g;

function cellValue(attrs, inner, shared) {
  if (!inner) return '';
  const tm = /\bt="([^"]*)"/.exec(attrs);
  const t = tm ? tm[1] : 'n';
  if (t === 'inlineStr') {
    let s = '';
    let m;
    TEXT.lastIndex = 0;
    while ((m = TEXT.exec(inner))) s += m[1];
    return unesc(s);
  }
  const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
  if (!v) return '';
  if (t === 's') return shared ? shared[parseInt(v[1], 10)] || '' : '';
  if (t === 'b') return v[1] === '1' ? 'TRUE' : 'FALSE';
  return unesc(v[1]);
}

function makeWanted(extras) {
  const set = wantedSet(extras);
  return (name) => !!name && (set.has(name) || name.indexOf('app_') === 0 || name.indexOf(FW_VERSIONS_PREFIX) === 0);
}

async function parseSheet(stream, total, shared, wanted, onProgress, headersOnly = false) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let read = 0;
  let idxName = null;
  let allNames = null;
  const records = [];
  let lastTick = 0;

  function handleRow(row) {
    const first = !idxName;
    let rec = null;
    if (first) { idxName = {}; allNames = new Set(); } else rec = {};
    CELL.lastIndex = 0;
    let m;
    while ((m = CELL.exec(row))) {
      const idx = colIndex(m[1]);
      if (first) {
        const nm = cellValue(m[2], m[3], shared);
        if (nm) allNames.add(nm);
        if (wanted(nm)) idxName[idx] = nm;
      } else {
        const name = idxName[idx];
        if (name !== undefined) {
          const v = cellValue(m[2], m[3], shared);
          if (v !== '') rec[name] = v;
        }
      }
    }
    if (rec && rec.id !== undefined && String(rec.id).trim() !== '') records.push(rec);
  }

  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    buf += r.value;
    read += r.value.length;
    let pos = 0;
    for (;;) {
      const s = buf.indexOf('<row ', pos);
      if (s < 0) break;
      const gt = buf.indexOf('>', s);
      if (gt < 0) break;
      if (buf.charCodeAt(gt - 1) === 47) { pos = gt + 1; continue; } // <row .../>
      const e = buf.indexOf('</row>', gt);
      if (e < 0) { pos = s; break; }
      handleRow(buf.substring(s, e));
      pos = e + 6;
      if (headersOnly && idxName) {
        reader.cancel().catch(() => {});
        if (onProgress) onProgress(1);
        if (!allNames || !allNames.size) throw new Error('No column headers found in the first row.');
        return { records: [], columnNames: allNames };
      }
    }
    buf = buf.slice(pos);
    const now = Date.now();
    if (onProgress && now - lastTick > 80) {
      lastTick = now;
      onProgress(Math.min(0.99, read / (total || read * 2)));
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  if (onProgress) onProgress(1);
  if (!idxName || !Object.keys(idxName).length) {
    throw new Error('No known columns found. The first row must be column names like id, ip, bot_status.');
  }
  return { records, columnNames: allNames };
}

async function findNamedSheetEntry(blob, entries, sheetName = 'Bots') {
  const wbEntry = entries.find((e) => e.name === 'xl/workbook.xml');
  const relsEntry = entries.find((e) => e.name === 'xl/_rels/workbook.xml.rels');
  if (!wbEntry || !relsEntry) return null;
  const wbXml = await entryText(blob, wbEntry);
  const sheetRe = /<sheet\b([^>]*?)\/?>/g;
  let relId = null;
  let m;
  while ((m = sheetRe.exec(wbXml))) {
    const attrs = m[1];
    const nameMatch = /\bname="([^"]*)"/.exec(attrs);
    if (nameMatch && unesc(nameMatch[1]) === sheetName) {
      const idMatch = /\b(?:r:)?id="([^"]*)"/.exec(attrs);
      if (idMatch) relId = idMatch[1];
      break;
    }
  }
  if (!relId) return null;

  const relsXml = await entryText(blob, relsEntry);
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  while ((m = relRe.exec(relsXml))) {
    const attrs = m[1];
    const idMatch = /\bId="([^"]*)"/.exec(attrs);
    if (idMatch && idMatch[1] === relId) {
      const targetMatch = /\bTarget="([^"]*)"/.exec(attrs);
      if (!targetMatch) break;
      let target = targetMatch[1].replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = 'xl/' + target;
      return entries.find((e) => e.name === target) || null;
    }
  }
  return null;
}

async function parseXlsx(blob, wanted, onProgress, headersOnly = false) {
  const entries = await zipEntries(blob);
  const sheets = entries.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name));
  if (!sheets.length) throw new Error('No worksheet found in this file.');
  sheets.sort((a, b) => b.usize - a.usize);
  const namedSheet = await findNamedSheetEntry(blob, entries, 'Bots');
  let shared = null;
  const ss = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  if (ss) {
    const xml = await entryText(blob, ss);
    shared = [];
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(xml))) {
      let s = '';
      let t;
      const tr = /<t[^>]*>([\s\S]*?)<\/t>/g;
      while ((t = tr.exec(m[1]))) s += t[1];
      shared.push(unesc(s));
    }
  }
  const sheet = namedSheet || sheets[0];
  return parseSheet(await entryStream(blob, sheet), sheet.usize, shared, wanted, onProgress, headersOnly);
}

/* ---------- csv ---------- */
function parseCsvText(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

async function parseCsv(blob, wanted) {
  const rows = parseCsvText(await blob.text());
  if (!rows.length) throw new Error('The CSV file is empty.');
  const idx = {};
  const allNames = new Set();
  rows[0].forEach((n, i) => {
    n = n.trim();
    if (n) allNames.add(n);
    if (wanted(n)) idx[i] = n;
  });
  if (!Object.keys(idx).length) throw new Error('No known columns found. The first row must be column names like id, ip, bot_status.');
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const rec = {};
    for (const k of Object.keys(idx)) {
      const v = rows[r][k];
      if (v !== undefined && v !== '') rec[idx[k]] = v;
    }
    if (rec.id !== undefined && String(rec.id).trim() !== '') records.push(rec);
  }
  return { records, columnNames: allNames };
}

async function parseCsvHeaders(blob) {
  const reader = blob.stream().pipeThrough(new TextDecoderStream()).getReader();
  let line = '';
  let inQuotes = false;
  let done = false;
  while (!done) {
    const r = await reader.read();
    if (r.done) break;
    const chunk = r.value;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (c === '"') inQuotes = !inQuotes;
      else if (c === '\n' && !inQuotes) { done = true; break; }
      line += c;
    }
  }
  if (done) reader.cancel().catch(() => {});
  const rows = parseCsvText(line);
  if (!rows.length || !rows[0].length) throw new Error('The CSV file is empty.');
  const allNames = new Set();
  rows[0].forEach((n) => {
    const t = n.trim();
    if (t) allNames.add(t);
  });
  return { records: [], columnNames: allNames };
}

/**
 * Read only row 1 column headers from a bot_details .xlsx or .csv file.
 */
export async function readColumnNames(file, { onProgress } = {}) {
  const isCsv = /\.csv$/i.test(file.name || '');
  const res = isCsv ? await parseCsvHeaders(file) : await parseXlsx(file, () => false, onProgress, true);
  if (isCsv && onProgress) onProgress(1);
  if (!res.columnNames.size) throw new Error('No column headers found in this file.');
  return [...res.columnNames];
}

/**
 * Read a bot_details file. Returns { records, missingExtra, columnNames }.
 * extras = extra column names (from Settings) to read besides the built-in ones.
 */
export async function importFile(file, { extras = [], onProgress } = {}) {
  const wanted = makeWanted(extras);
  const isCsv = /\.csv$/i.test(file.name || '');
  const res = isCsv ? await parseCsv(file, wanted) : await parseXlsx(file, wanted, onProgress);
  if (isCsv && onProgress) onProgress(1);
  if (!res.records.length) throw new Error('No bot rows found in this file.');
  const extraKeys = [...new Set((extras || []).map(extraColumnKey).filter(Boolean))];
  const missingExtra = extraKeys.filter((k) => !res.columnNames.has(k));
  return { records: res.records, missingExtra, columnNames: [...res.columnNames] };
}

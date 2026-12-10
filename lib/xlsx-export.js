// Writes the Excel report (no library needed). Browser and Node.
import { columnsFor } from './analysis.js';
import { DEFAULT_VTM_CAMERA_RECHECK } from './baselines.js';

const VTM_CAM_RECHECK_COLS = [
  { key: 'fw.system.nav.config.enable_camera_recheck', label: 'Enable camera recheck', field: 'enable', note: 'Expected (0 off, 1 on)' },
  { key: 'fw.system.nav.config.camera_recheck_position', label: 'Camera recheck position', field: 'position', note: 'Default 700' },
  { key: 'fw.system.nav.config.camera_recheck_threshold', label: 'Camera recheck threshold', field: 'threshold', note: 'Default 25' },
];
const VTM_CAM_RECHECK_KEY_SET = new Set(VTM_CAM_RECHECK_COLS.map((c) => c.key));

function cleanExportVal(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === 'unknown' || low === 'dead_bot' || low === 'n/a' || low.startsWith('error:')) return null;
  return s;
}

function sameNumOrStr(a, b) {
  if (a === b) return true;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '' && na === nb;
}

const CRC = (function () {
  var t = new Uint32Array(256);
  for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zipStore(files) {
  var enc = new TextEncoder(), parts = [], central = [], off = 0;
  files.forEach(function (f) {
    var name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    var lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    var ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  });
  var cdLen = central.reduce(function (s, p) { return s + p.length; }, 0);
  var end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdLen, true); end.setUint32(16, off, true);
  return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function colLetter(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

const STYLE = { def: 0, hdr: 1, warn: 2, bad: 3, off: 4, bold: 5, title: 6, ok: 7, '': 0 };
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="8"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Arial"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Arial"/></font><font><b/><sz val="16"/><name val="Arial"/></font><font><sz val="10"/><color rgb="FF15803D"/><name val="Arial"/></font></fonts>' +
  '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function sheetXml(sh) {
  var x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"' + (sh.grid === false ? ' showGridLines="0"' : '') + '>';
  if (sh.freeze) x += '<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>';
  x += '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>';
  sh.widths.forEach(function (w, i) { x += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; });
  x += '</cols><sheetData>';
  sh.rows.forEach(function (row, ri) {
    x += '<row r="' + (ri + 1) + '">';
    row.forEach(function (cell, ci) {
      if (cell === null || cell === undefined) return;
      var ref = colLetter(ci) + (ri + 1), s = STYLE[cell.s || ''] || 0;
      if (cell.num && cell.t !== '' && cell.t !== '—' && isFinite(Number(cell.t))) x += '<c r="' + ref + '" s="' + s + '"><v>' + Number(cell.t) + '</v></c>';
      else x += '<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(cell.t) + '</t></is></c>';
    });
    x += '</row>';
  });
  x += '</sheetData>';
  if (sh.filter) x += '<autoFilter ref="A1:' + colLetter(sh.widths.length - 1) + sh.rows.length + '"/>';
  return x + '</worksheet>';
}


const H = (t) => ({ t, s: 'hdr' });

/**
 * model: result of analyze(); baselines; extras; diff (optional, result of diffImports) adds a "Changes" sheet.
 * Returns a Blob.
 */
export function buildXlsx(model, baselines, extras = [], diff = null, selectedBaseline = null) {
  const c = model.counts;
  const sheets = [];
  const sum = [
    [{ t: 'Bot Fleet Check', s: 'title' }],
    [{ t: c.offBaseline + ' bots have an app version that differs from the baseline. ' + c.dead + ' bots are dead_bot and sent no data at all.' }],
    [],
    ['Bots in the sheet', 'HTM bots', 'VTM bots', 'Sent data', 'dead_bot, no data', 'Off baseline'].map(H),
    [c.total, c.htm, c.vtm, c.withData, c.dead, c.offBaseline].map((v) => ({ t: v, num: true, s: 'bold' })),
    [],
    [{ t: 'How to read', s: 'bold' }],
    [{ t: 'Amber = differs from what most bots of that type show (the most common value is the reference).' }],
    [{ t: 'missing = bot is up but sent no value.' }],
    [{ t: 'Red = app version differs from baseline, or status error/dead.' }],
    [{ t: 'Grey row = dead_bot, no data came from this bot.' }],
  ];
  sheets.push({ name: 'Summary', rows: sum, widths: [20, 14, 14, 14, 18, 14], grid: false });

  const mm = [['Bot', 'IP', 'Type', 'Status', 'App', 'Baseline', 'Running'].map(H)];
  model.mismatches.forEach((m) => {
    mm.push([{ t: m.id, num: true, s: 'bold' }, { t: m.ip }, { t: m.type }, { t: m.status }, { t: m.app }, { t: m.expected }, { t: m.found, s: 'bad' }]);
  });
  sheets.push({ name: 'Mismatches', rows: mm, widths: [8, 14, 8, 12, 26, 36, 36], freeze: true, filter: true });

  ['HTM', 'VTM'].forEach((type) => {
    const rows = [columnsFor(type, extras).map(H)];
    model[type].forEach((b) => rows.push(b.cells.map((cl) => ({ t: cl.t, num: cl.num, s: cl.c }))));
    const w = [8, 14, 12, 13, 17];
    for (let i = 5; i < rows[0].length; i++) w.push(15);
    sheets.push({ name: type + ' bots', rows, widths: w, freeze: true, filter: true });
  });

  if (diff) {
    const rows = [['Bot', 'Type', 'Field', 'Before', 'Now'].map(H)];
    diff.changedBots.forEach((b) => b.changes.forEach((ch) => rows.push([{ t: b.id, num: true, s: 'bold' }, { t: b.type }, { t: ch.label }, { t: ch.from }, { t: ch.to, s: 'warn' }])));
    diff.added.forEach((b) => rows.push([{ t: b.id, num: true, s: 'bold' }, { t: b.type }, { t: 'new bot' }, { t: '' }, { t: b.status, s: 'warn' }]));
    sheets.push({ name: 'Changes', rows, widths: [8, 8, 26, 36, 36], freeze: true, filter: true });
  }

  const vtmCamExp = selectedBaseline?.vtm?.cameraRecheck || DEFAULT_VTM_CAMERA_RECHECK;
  ['htm', 'vtm'].forEach((k) => {
    bs.push([{ t: k.toUpperCase() + ' baseline', s: 'title' }]);
    bs.push([H('App'), H('Version'), H('Note')]);
    Object.keys(baselines[k]).forEach((a) => bs.push([{ t: a }, { t: baselines[k][a].v }, { t: baselines[k][a].note || '' }]));
    if (k === 'vtm') {
      bs.push([]);
      bs.push([H('Camera recheck (VTM)'), H('Expected'), H('Note')]);
      VTM_CAM_RECHECK_COLS.forEach((c) => {
        bs.push([{ t: c.key }, { t: String(vtmCamExp[c.field] ?? DEFAULT_VTM_CAMERA_RECHECK[c.field]) }, { t: c.note }]);
      });
    }
    bs.push([]);
  });
  sheets.push({ name: 'Baselines', rows: bs, widths: [42, 34, 30], grid: false });

  return packageWorkbook(sheets);
}

function packageWorkbook(sheets) {
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: STYLES_XML },
  ];
  sheets.forEach((s, i) => files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s) }));
  return zipStore(files);
}

/**
 * Build an Excel report scoped to a single bot type and its visible table columns.
 */
export function buildTypedXlsx({ activeType, visibleCols, colLabels, bots, baselines, selectedBaseline = null, diff = null, getCellText }) {
  const sheets = [];
  const total = bots.length;
  const dead = bots.filter((b) => b.is_dead).length;
  const reachable = total - dead;
  const offBaseline = bots.filter((b) => !b.no_live_data && b.hasMismatch).length;

  const sum = [
    [{ t: `Bot Fleet Check (${activeType})`, s: 'title' }],
    [{ t: `${offBaseline} ${activeType} bots have a baseline mismatch. ${dead} bots are dead_bot.` }],
    [],
    [`${activeType} bots`, 'Reachable', 'dead_bot, no data', 'Off baseline'].map(H),
    [total, reachable, dead, offBaseline].map((v) => ({ t: v, num: true, s: 'bold' })),
  ];
  sheets.push({ name: 'Summary', rows: sum, widths: [16, 14, 18, 16], grid: false });

  // Always include the 3 camera recheck columns in VTM exports, and never in HTM exports
  let exportCols = (visibleCols || []).filter((c) => activeType === 'VTM' || !VTM_CAM_RECHECK_KEY_SET.has(c));
  const mergedLabels = { ...(colLabels || {}) };
  if (activeType === 'VTM') {
    for (const camCol of VTM_CAM_RECHECK_COLS) {
      if (!exportCols.includes(camCol.key)) exportCols = [...exportCols, camCol.key];
      if (!mergedLabels[camCol.key]) mergedLabels[camCol.key] = camCol.label;
    }
  }

  const vtmCamExp = selectedBaseline?.vtm?.cameraRecheck || DEFAULT_VTM_CAMERA_RECHECK;
  const camSpecByKey = Object.fromEntries(VTM_CAM_RECHECK_COLS.map((c) => [c.key, c]));

  const headers = exportCols.map((c) => H(mergedLabels[c] || c));
  const botRows = [headers];
  for (const b of bots) {
    botRows.push(
      exportCols.map((c) => {
        if (activeType === 'VTM' && c in camSpecByKey) {
          if (b.no_live_data) return { t: 'n/a', s: 'off' };
          const raw = b.raw_row?.[c];
          const clean = cleanExportVal(raw);
          if (clean === null) return { t: 'not reported', s: 'warn' };
          const expVal = String(vtmCamExp[camSpecByKey[c].field] ?? DEFAULT_VTM_CAMERA_RECHECK[camSpecByKey[c].field]);
          const isMatch = sameNumOrStr(clean, expVal);
          const isNum = /^\d+(?:\.\d+)?$/.test(clean);
          return { t: clean, num: isNum, s: isMatch ? 'ok' : 'bad' };
        }
        const val = getCellText(b, c);
        const s = b.no_live_data ? 'off' : '';
        const isNum = typeof val === 'number' || (c === 'id' && /^\d+$/.test(String(val)));
        return { t: val ?? '—', num: isNum, s };
      })
    );
  }
  const widths = exportCols.map((c, idx) => (idx === 0 ? 10 : (c === 'fw_differs' ? 32 : 20)));
  sheets.push({ name: `${activeType} bots`, rows: botRows, widths, freeze: true, filter: true });

  const mm = [['Bot', 'IP', 'Type', 'Check', 'Expected', 'Actual'].map(H)];
  for (const b of bots) {
    if (b.no_live_data) continue;
    for (const [k, chk] of Object.entries(b.checks || {})) {
      if (chk && chk.status === 'mismatch') {
        mm.push([
          { t: b.id, num: /^\d+$/.test(String(b.id)), s: 'bold' },
          { t: b.ip },
          { t: b.type },
          { t: k },
          { t: chk.expected || '' },
          { t: chk.actual || '', s: 'bad' },
        ]);
      }
    }
  }
  sheets.push({ name: 'Mismatches', rows: mm, widths: [10, 14, 8, 14, 34, 34], freeze: true, filter: true });

  if (diff) {
    const chgRows = [['Bot', 'Type', 'Field', 'Before', 'Now'].map(H)];
    diff.changedBots
      .filter((b) => b.type === activeType)
      .forEach((b) => b.changes.forEach((ch) => chgRows.push([
        { t: b.id, num: /^\d+$/.test(String(b.id)), s: 'bold' },
        { t: b.type },
        { t: ch.label },
        { t: ch.from },
        { t: ch.to, s: 'warn' },
      ])));
    diff.added
      .filter((b) => b.type === activeType)
      .forEach((b) => chgRows.push([
        { t: b.id, num: /^\d+$/.test(String(b.id)), s: 'bold' },
        { t: b.type },
        { t: 'new bot' },
        { t: '' },
        { t: b.status, s: 'warn' },
      ]));
    sheets.push({ name: 'Changes', rows: chgRows, widths: [10, 8, 26, 36, 36], freeze: true, filter: true });
  }

  const key = activeType.toLowerCase();
  const baseFw = baselines?.[key] || {};
  const bs = [
    [{ t: `${activeType} baseline`, s: 'title' }],
    [H('App'), H('Version'), H('Note')],
    ...Object.keys(baseFw).map((a) => [{ t: a }, { t: baseFw[a].v }, { t: baseFw[a].note || '' }]),
  ];
  if (activeType === 'VTM') {
    bs.push([]);
    bs.push([H('Camera recheck (VTM)'), H('Expected'), H('Note')]);
    VTM_CAM_RECHECK_COLS.forEach((c) => {
      bs.push([{ t: c.key }, { t: String(vtmCamExp[c.field] ?? DEFAULT_VTM_CAMERA_RECHECK[c.field]) }, { t: c.note }]);
    });
  }
  sheets.push({ name: `${activeType} baseline`, rows: bs, widths: [42, 34, 30], grid: false });

  return packageWorkbook(sheets);
}

// Dependency-free exporters: CSV, XLSX (hand-built zip) and PDF (hand-built).

export function download(blobOrBytes, filename, type) {
  const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------------- CSV ---------------- */

export function buildCsv(headers, rows) {
  const esc = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; // neutralise spreadsheet formulas
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows) lines.push(r.map(esc).join(','));
  return '\ufeff' + lines.join('\r\n');
}

/* ---------------- XLSX ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const enc = new TextEncoder();
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (u8) => { chunks.push(u8); offset += u8.length; };

  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    const localOffset = offset;
    push(new Uint8Array(lh.buffer)); push(name); push(data);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, localOffset, true);
    central.push(new Uint8Array(ch.buffer), name);
  }
  const cdStart = offset;
  central.forEach(push);
  const cdSize = offset - cdStart;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, cdStart, true);
  push(new Uint8Array(end.buffer));

  const out = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

const xmlEsc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function colLetter(i) {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function sheetXml(sheet) {
  const { headers, rows, widths } = sheet;
  const lastCol = colLetter(Math.max(0, headers.length - 1));
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>';
  x += '<cols>' + headers.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(80, Math.max(8, (widths && widths[i]) || 16))}" customWidth="1"/>`).join('') + '</cols>';
  x += '<sheetData>';
  x += '<row r="1">' + headers.map((h, i) => `<c r="${colLetter(i)}1" s="1" t="inlineStr"><is><t>${xmlEsc(h)}</t></is></c>`).join('') + '</row>';
  rows.forEach((row, ri) => {
    const r = ri + 2;
    x += `<row r="${r}">`;
    row.forEach((v, ci) => {
      if (v === '' || v === null || v === undefined) return;
      const ref = colLetter(ci) + r;
      if (typeof v === 'number' && isFinite(v)) x += `<c r="${ref}"><v>${v}</v></c>`;
      else x += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v).slice(0, 32000))}</t></is></c>`;
    });
    x += '</row>';
  });
  x += '</sheetData>';
  if (rows.length) x += `<autoFilter ref="A1:${lastCol}${rows.length + 1}"/>`;
  return x + '</worksheet>';
}

export function buildXlsx(sheets) {
  const safeName = (n, i) => (String(n).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'Sheet' + (i + 1));
  const files = [];
  files.push({ name: '[Content_Types].xml', data:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    '</Types>' });
  files.push({ name: '_rels/.rels', data:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' });
  files.push({ name: 'xl/workbook.xml', data:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((s, i) => `<sheet name="${xmlEsc(safeName(s.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' });
  files.push({ name: 'xl/_rels/workbook.xml.rels', data:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
  files.push({ name: 'xl/styles.xml', data:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F7B5F"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>' });
  sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }));
  return zipStore(files);
}

/* ---------------- PDF ---------------- */

const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];

const REPL = { '\u2014': '-', '\u2013': '-', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2026': '...', '\u00a0': ' ', '\u2022': '*' };
const latin1 = (s) => String(s).replace(/[\u2014\u2013\u2018\u2019\u201c\u201d\u2026\u00a0\u2022]/g, (c) => REPL[c])
  .replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7e\xa1-\xff]/g, '?');

function textWidth(s, size, bold) {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? HELV[c - 32] : 556;
  }
  return (w / 1000) * size * (bold ? 1.06 : 1);
}

class Pdf {
  constructor() { this.W = 842; this.H = 595; this.pages = []; this.cur = null; }
  addPage() { this.cur = []; this.pages.push(this.cur); return this.cur; }
  rg(hex) {
    const n = parseInt(hex.slice(1), 16);
    return `${(((n >> 16) & 255) / 255).toFixed(3)} ${(((n >> 8) & 255) / 255).toFixed(3)} ${((n & 255) / 255).toFixed(3)}`;
  }
  text(x, y, s, o = {}) {
    const { size = 9, bold = false, color = '#1b2530' } = o;
    const t = latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    this.cur.push(`BT /F${bold ? 2 : 1} ${size} Tf ${this.rg(color)} rg ${x.toFixed(1)} ${(this.H - y).toFixed(1)} Td (${t}) Tj ET`);
  }
  rect(x, y, w, h, fill) { this.cur.push(`${this.rg(fill)} rg ${x.toFixed(1)} ${(this.H - y - h).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`); }
  fit(s, maxW, size, bold) {
    s = latin1(s);
    if (textWidth(s, size, bold) <= maxW) return s;
    while (s.length > 1 && textWidth(s + '...', size, bold) > maxW) s = s.slice(0, -1);
    return s + '...';
  }
  wrap(s, maxW, size) {
    const words = latin1(s).split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (textWidth(t, size) > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }
  build() {
    const parts = [];
    let len = 0;
    const offs = [];
    const push = (s) => { parts.push(s); len += s.length; };
    const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n${body}\nendobj\n`); };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const np = this.pages.length;
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${this.pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] /Count ${np} >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.pages.forEach((ops, i) => {
      const s = ops.join('\n');
      obj(5 + 2 * i, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      obj(6 + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`);
    });
    const N = 4 + 2 * np;
    const xref = len;
    push(`xref\n0 ${N + 1}\n0000000000 65535 f \n`);
    for (let n = 1; n <= N; n++) push(String(offs[n]).padStart(10, '0') + ' 00000 n \n');
    push(`trailer\n<< /Size ${N + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    const str = parts.join('');
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 255;
    return out;
  }
}

const SEV_COLOR = { error: '#c73a3a', warning: '#b97a05', notice: '#3b6fb6' };

export function buildPdf(d) {
  // d: { site, date, cfgLine, score, counts, stats, byRule, pageRows:[{url,status,indexability,depth,words,rt,title,h1}] }
  const pdf = new Pdf();
  const M = 32;
  const W = pdf.W - M * 2;
  const bottom = pdf.H - 34;
  let y = 0;

  const newPage = (title) => {
    pdf.addPage();
    y = M;
    if (title) {
      pdf.text(M, y + 12, title, { size: 15, bold: true });
      pdf.rect(M, y + 20, 40, 2.5, '#0f7b5f');
      y += 38;
    }
  };
  const ensure = (h, title) => { if (y + h > bottom) newPage(title); };

  /* Page 1: summary */
  newPage();
  pdf.rect(0, 0, pdf.W, 96, '#0f7b5f');
  pdf.text(M, 44, 'SEO Audit Report', { size: 26, bold: true, color: '#ffffff' });
  pdf.text(M, 66, d.site, { size: 12, color: '#d8f0e8' });
  pdf.text(M, 82, d.date + '   |   ' + d.cfgLine, { size: 9, color: '#d8f0e8' });
  y = 126;

  // score + severity counts
  const scoreColor = d.score >= 80 ? '#1d8a4e' : d.score >= 50 ? '#b97a05' : '#c73a3a';
  pdf.text(M, y + 40, String(d.score), { size: 54, bold: true, color: scoreColor });
  pdf.text(M + 96, y + 18, 'Health score (0 to 100)', { size: 10, bold: true });
  pdf.text(M + 96, y + 32, 'Weighted by issue severity.', { size: 8.5, color: '#5a6672' });
  const boxes = [['Errors', d.counts.error, '#c73a3a'], ['Warnings', d.counts.warning, '#b97a05'], ['Notices', d.counts.notice, '#3b6fb6']];
  boxes.forEach(([label, n, c], i) => {
    const bx = M + 300 + i * 150;
    pdf.rect(bx, y, 140, 52, '#f1f4f6');
    pdf.rect(bx, y, 4, 52, c);
    pdf.text(bx + 14, y + 30, String(n), { size: 22, bold: true, color: c });
    pdf.text(bx + 14, y + 44, label, { size: 9, color: '#5a6672' });
  });
  y += 82;

  // crawl stats (two columns)
  const s = d.stats;
  pdf.text(M, y, 'Crawl overview', { size: 12, bold: true });
  y += 16;
  const left = [
    ['URLs crawled', s.total], ['HTML pages', s.html], ['Indexable', s.indexable], ['Non-indexable', s.nonIndexable],
    ['Average response time', s.avgResponse + ' ms'], ['Average word count', s.avgWords]
  ];
  const right = [
    ['2xx success', s.s2xx], ['3xx redirects', s.s3xx], ['4xx client errors', s.s4xx], ['5xx server errors', s.s5xx],
    ['No response', s.noresp], ['Blocked by robots.txt', s.blocked]
  ];
  const third = [
    ['robots.txt', s.robotsFound ? 'Found' : 'Not found'], ['XML sitemap', s.sitemapFound ? 'Found (' + s.sitemapUrls + ' URLs)' : 'Not found'],
    ['External URLs checked', s.externalChecked], ['URLs with issues', s.issuePages]
  ];
  [left, right, third].forEach((col, ci) => {
    col.forEach(([k, v], ri) => {
      const x = M + ci * 262;
      pdf.text(x, y + ri * 15, k, { size: 9, color: '#5a6672' });
      pdf.text(x + 150, y + ri * 15, String(v), { size: 9, bold: true });
    });
  });
  y += 6 * 15 + 14;

  // top issues table
  pdf.text(M, y, 'Issues by type', { size: 12, bold: true });
  y += 8;
  const issueCols = [{ l: 'Severity', w: 70 }, { l: 'Category', w: 120 }, { l: 'Issue', w: 360 }, { l: 'URLs', w: 60 }];
  const drawHead = (cols) => {
    pdf.rect(M, y, W, 16, '#1b2530');
    let x = M + 6;
    cols.forEach((c) => { pdf.text(x, y + 11, c.l, { size: 8.5, bold: true, color: '#ffffff' }); x += c.w; });
    y += 16;
  };
  const rowsIssues = d.byRule;
  const issueTable = () => {
    drawHead(issueCols);
    rowsIssues.forEach((r, i) => {
      if (y + 15 > bottom) { newPage('Issues by type (continued)'); drawHead(issueCols); }
      if (i % 2) pdf.rect(M, y, W, 15, '#f6f8f9');
      pdf.rect(M, y, 3, 15, SEV_COLOR[r.sev]);
      let x = M + 6;
      const cells = [r.sev[0].toUpperCase() + r.sev.slice(1), r.cat, r.name, String(r.count)];
      cells.forEach((t, ci) => {
        pdf.text(x, y + 10.5, pdf.fit(t, issueCols[ci].w - 8, 8.5, ci === 0), { size: 8.5, bold: ci === 0, color: ci === 0 ? SEV_COLOR[r.sev] : '#1b2530' });
        x += issueCols[ci].w;
      });
      y += 15;
    });
  };
  if (rowsIssues.length) issueTable();
  else pdf.text(M, y + 14, 'No issues found.', { size: 10 });

  /* Issue details */
  if (rowsIssues.length) {
    newPage('Issue details');
    for (const r of rowsIssues) {
      const hintLines = pdf.wrap(r.hint, W - 16, 8.5);
      ensure(30 + hintLines.length * 11 + 14, 'Issue details (continued)');
      pdf.rect(M, y, W, 18, '#eef2f4');
      pdf.rect(M, y, 4, 18, SEV_COLOR[r.sev]);
      pdf.text(M + 12, y + 12.5, `${r.name}  (${r.count} URL${r.count === 1 ? '' : 's'})`, { size: 10, bold: true });
      pdf.text(M + W - 6 - textWidth(r.cat, 8.5), y + 12.5, r.cat, { size: 8.5, color: '#5a6672' });
      y += 24;
      hintLines.forEach((ln) => { pdf.text(M + 8, y + 7, ln, { size: 8.5, color: '#5a6672' }); y += 11; });
      y += 3;
      const show = r.items.slice(0, 15);
      for (const it of show) {
        ensure(12, 'Issue details (continued)');
        const urlT = pdf.fit(it.url, 400, 8);
        pdf.text(M + 8, y + 8, urlT, { size: 8 });
        if (it.detail) pdf.text(M + 420, y + 8, pdf.fit(it.detail, W - 428, 8, false), { size: 8, color: '#5a6672' });
        y += 11;
      }
      if (r.items.length > show.length) {
        ensure(12, 'Issue details (continued)');
        pdf.text(M + 8, y + 8, `+ ${r.items.length - show.length} more URLs (see the Excel or CSV export)`, { size: 8, color: '#3b6fb6' });
        y += 11;
      }
      y += 10;
    }
  }

  /* Pages table */
  const pcols = [
    { l: 'Address', w: 225, k: 'url' }, { l: 'Status', w: 40, k: 'status' }, { l: 'Indexability', w: 78, k: 'indexability' },
    { l: 'Depth', w: 32, k: 'depth' }, { l: 'Words', w: 40, k: 'words' }, { l: 'ms', w: 36, k: 'rt' },
    { l: 'Title', w: 190, k: 'title' }, { l: 'H1', w: 141, k: 'h1' }
  ];
  const maxRows = 1500;
  newPage('Pages');
  const pHead = () => {
    pdf.rect(M, y, W, 16, '#1b2530');
    let x = M + 4;
    pcols.forEach((c) => { pdf.text(x, y + 11, c.l, { size: 8, bold: true, color: '#ffffff' }); x += c.w; });
    y += 16;
  };
  pHead();
  d.pageRows.slice(0, maxRows).forEach((r, i) => {
    if (y + 13 > bottom) { newPage('Pages (continued)'); pHead(); }
    if (i % 2) pdf.rect(M, y, W, 13, '#f6f8f9');
    let x = M + 4;
    pcols.forEach((c) => {
      const v = r[c.k] === undefined || r[c.k] === null ? '' : String(r[c.k]);
      let color = '#1b2530';
      if (c.k === 'status') color = /^[45]|No/.test(v) ? '#c73a3a' : v === '3xx' ? '#b97a05' : '#1d8a4e';
      pdf.text(x, y + 9.5, pdf.fit(v, c.w - 6, 7.5), { size: 7.5, color });
      x += c.w;
    });
    y += 13;
  });
  if (d.pageRows.length > maxRows) {
    ensure(14, 'Pages (continued)');
    pdf.text(M, y + 12, `Showing the first ${maxRows} of ${d.pageRows.length} URLs. Use the Excel export for the full list.`, { size: 8.5, color: '#3b6fb6' });
  }

  // footers
  const total = pdf.pages.length;
  pdf.pages.forEach((ops, i) => {
    pdf.cur = ops;
    if (i === 0) { pdf.text(M, pdf.H - 16, d.site, { size: 8, color: '#8a95a0' }); }
    else pdf.text(M, pdf.H - 16, 'SEO Audit  |  ' + d.site, { size: 8, color: '#8a95a0' });
    const label = `Page ${i + 1} of ${total}`;
    pdf.text(pdf.W - M - textWidth(label, 8), pdf.H - 16, label, { size: 8, color: '#8a95a0' });
  });
  return pdf.build();
}

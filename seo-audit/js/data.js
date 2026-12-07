// Column definitions shared by the UI tables and the CSV / Excel / PDF exports.

export const statusLabel = (p) =>
  p.blocked ? 'Blocked' : p.status === 0 ? 'No response' : p.status === 300 ? '3xx Redirect' : String(p.status);

export const statusCode = (p) => (p.blocked ? 'Blocked' : p.status === 300 ? '3xx' : p.status || 0);

export const statusClass = (status) =>
  status === -1 ? 'st-blocked' : status === 0 ? 'st-err' : status === 300 ? 'st-3' : status >= 500 ? 'st-err' : status >= 400 ? 'st-4' : status >= 200 ? 'st-2' : '';

export function pageColumns(ctx) {
  const iss = (p) => ctx.byUrl.get(p.url) || { error: 0, warning: 0, notice: 0 };
  return [
    { key: 'url', label: 'Address', w: 60, get: (p) => p.url, mono: true },
    { key: 'status', label: 'Status', w: 14, get: statusCode, sort: (p) => (p.blocked ? -1 : p.status), cls: (p) => statusClass(p.blocked ? -1 : p.status) },
    { key: 'indexability', label: 'Indexability', w: 20, get: (p) => p.indexability || '' },
    { key: 'depth', label: 'Depth', w: 8, get: (p) => p.depth, num: true },
    { key: 'title', label: 'Title', w: 50, get: (p) => p.title || '' },
    { key: 'titleLen', label: 'Title length', w: 12, get: (p) => (p.html ? (p.title || '').length : ''), num: true },
    { key: 'meta', label: 'Meta description', w: 60, get: (p) => p.metaDescription || '' },
    { key: 'metaLen', label: 'Meta length', w: 12, get: (p) => (p.html ? (p.metaDescription || '').length : ''), num: true },
    { key: 'h1', label: 'H1', w: 40, get: (p) => (p.h1 && p.h1[0]) || '' },
    { key: 'h1n', label: 'H1 count', w: 10, get: (p) => (p.html ? p.h1.length : ''), num: true },
    { key: 'h2', label: 'H2 (first)', w: 40, get: (p) => (p.h2 && p.h2[0]) || '' },
    { key: 'h2n', label: 'H2 count', w: 10, get: (p) => (p.html ? p.h2.length : ''), num: true },
    { key: 'words', label: 'Word count', w: 12, get: (p) => (p.html ? p.wordCount : ''), num: true },
    { key: 'rt', label: 'Response (ms)', w: 14, get: (p) => (p.status > 0 ? p.responseTime : ''), num: true },
    { key: 'size', label: 'Size (KB)', w: 11, get: (p) => (p.size ? Math.round(p.size / 102.4) / 10 : ''), num: true },
    { key: 'ctype', label: 'Content type', w: 22, get: (p) => p.contentType || '' },
    { key: 'canonical', label: 'Canonical', w: 50, get: (p) => p.canonical || '', mono: true },
    { key: 'robots', label: 'Meta robots', w: 18, get: (p) => (p.metaRobots || '').replace(/^,|,$/g, '') },
    { key: 'xrobots', label: 'X-Robots-Tag', w: 18, get: (p) => p.xRobots || '' },
    { key: 'lang', label: 'Lang', w: 8, get: (p) => p.lang || '' },
    { key: 'inlinks', label: 'Inlinks', w: 9, get: (p) => p.inlinks || 0, num: true },
    { key: 'outInt', label: 'Internal outlinks', w: 14, get: (p) => (p.links ? p.links.filter((l) => l.internal).length : 0), num: true },
    { key: 'outExt', label: 'External outlinks', w: 14, get: (p) => (p.links ? p.links.filter((l) => !l.internal).length : 0), num: true },
    { key: 'imgs', label: 'Images', w: 9, get: (p) => (p.images ? p.images.length : 0), num: true },
    { key: 'noalt', label: 'Images missing alt', w: 14, get: (p) => (p.images ? p.images.filter((i) => i.alt === null).length : 0), num: true },
    { key: 'schema', label: 'Schema types', w: 30, get: (p) => (p.schemaTypes || []).join(', ') },
    { key: 'og', label: 'Open Graph', w: 12, get: (p) => (p.html ? (p.ogTitle && p.ogDescription && p.ogImage ? 'Complete' : 'Incomplete') : '') },
    { key: 'hreflang', label: 'Hreflang', w: 9, get: (p) => (p.hreflang ? p.hreflang.length : 0), num: true },
    { key: 'redirect', label: 'Redirect URL', w: 50, get: (p) => p.redirectTo || '', mono: true },
    { key: 'sitemap', label: 'In sitemap', w: 10, get: (p) => (p.inSitemap ? 'Yes' : 'No') },
    { key: 'errs', label: 'Errors', w: 8, get: (p) => iss(p).error, num: true },
    { key: 'warns', label: 'Warnings', w: 9, get: (p) => iss(p).warning, num: true },
    { key: 'notices', label: 'Notices', w: 9, get: (p) => iss(p).notice, num: true }
  ];
}

// Columns shown in the compact on-screen Pages table.
export const PAGE_VIEW_KEYS = ['url', 'status', 'indexability', 'title', 'titleLen', 'metaLen', 'h1', 'words', 'rt', 'depth', 'inlinks', 'errs', 'warns'];

export const ISSUE_COLS = [
  { key: 'severity', label: 'Severity', w: 11, get: (i) => i.severity },
  { key: 'category', label: 'Category', w: 20, get: (i) => i.category },
  { key: 'name', label: 'Issue', w: 44, get: (i) => i.name },
  { key: 'url', label: 'Address', w: 60, get: (i) => i.url, mono: true },
  { key: 'detail', label: 'Detail', w: 60, get: (i) => i.detail || '' }
];

export const LINK_COLS = [
  { key: 'source', label: 'Source', w: 50, get: (l) => l.source, mono: true },
  { key: 'target', label: 'Destination', w: 50, get: (l) => l.target, mono: true },
  { key: 'type', label: 'Type', w: 10, get: (l) => l.type },
  { key: 'status', label: 'Status', w: 11, get: (l) => l.statusText, sort: (l) => (l.status === null ? -2 : l.status), cls: (l) => (l.status === null ? '' : statusClass(l.status)) },
  { key: 'anchor', label: 'Anchor text', w: 36, get: (l) => l.anchor },
  { key: 'nofollow', label: 'Nofollow', w: 10, get: (l) => (l.nofollow ? 'Yes' : 'No') }
];

export const IMAGE_COLS = [
  { key: 'page', label: 'Page', w: 50, get: (i) => i.page, mono: true },
  { key: 'src', label: 'Image URL', w: 50, get: (i) => i.src, mono: true },
  { key: 'alt', label: 'Alt text', w: 40, get: (i) => (i.alt === null ? '' : i.alt) },
  { key: 'altStatus', label: 'Alt status', w: 12, get: (i) => i.altStatus, cls: (i) => (i.altStatus === 'Missing' ? 'st-4' : '') },
  { key: 'dims', label: 'Width x height', w: 14, get: (i) => (i.w || i.h ? `${i.w || '?'} x ${i.h || '?'}` : '') },
  { key: 'status', label: 'HTTP status', w: 12, get: (i) => i.statusText, sort: (i) => (i.status === null ? -2 : i.status) }
];

export function buildLinkRows(pages, pageMap, extStatus) {
  const rows = [];
  for (const p of pages) {
    for (const l of p.links || []) {
      let status = null;
      if (l.internal) {
        const t = pageMap.get(l.url);
        if (t) status = t.blocked ? -1 : t.status;
      } else {
        const e = extStatus.get(l.url);
        if (e) status = e.status;
      }
      rows.push({
        source: p.url, target: l.url, anchor: l.text, nofollow: l.nofollow,
        type: l.internal ? 'Internal' : 'External',
        status,
        statusText: status === null ? 'Not checked' : status === -1 ? 'Blocked' : status === 300 ? '3xx' : status === 0 ? 'No response' : String(status)
      });
    }
  }
  return rows;
}

export const isBrokenStatus = (s) => s !== null && (s === 0 || s >= 400) && ![401, 403, 405, 429, 999].includes(s);

export function buildImageRows(pages, extStatus) {
  const rows = [];
  for (const p of pages) {
    for (const im of p.images || []) {
      const e = im.checkable ? extStatus.get(im.src) : null;
      rows.push({
        page: p.url, src: im.src, alt: im.alt, w: im.w, h: im.h,
        altStatus: im.alt === null ? 'Missing' : im.alt === '' ? 'Empty (decorative)' : 'OK',
        status: e ? e.status : null,
        statusText: e ? String(e.status || 'No response') : ''
      });
    }
  }
  return rows;
}

export const rowsFor = (cols, data) => data.map((r) => cols.map((c) => c.get(r)));

import { Crawler, DEFAULTS } from './crawler.js';
import { analyze, RULES } from './issues.js';
import {
  pageColumns, PAGE_VIEW_KEYS, ISSUE_COLS, LINK_COLS, IMAGE_COLS,
  buildLinkRows, buildImageRows, isBrokenStatus, statusCode, rowsFor
} from './data.js';
import { buildCsv, buildXlsx, buildPdf, download } from './export.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString();
const SEV_LABEL = { error: 'Errors', warning: 'Warnings', notice: 'Notices' };

const state = {
  crawler: null,
  snap: null,
  a: null,           // analysis
  cache: {},         // lazily built row sets
  tab: 'overview',
  tbl: {
    pages: { sort: null, dir: 1, filter: 'all', q: '', limit: 300 },
    links: { sort: null, dir: 1, filter: 'broken', q: '', limit: 300 },
    images: { sort: null, dir: 1, filter: 'missing', q: '', limit: 300 }
  },
  issueFilter: { sev: 'all', cat: 'all', q: '', rule: '' },
  openGroups: new Set(),
  shown: {},         // rows currently displayed per tab (for click handling)
  built: '',
  lastRender: 0,
  restoredAt: 0
};

/* ---------------- settings ---------------- */

const FIELDS = {
  maxDepth: 'num', maxPages: 'num', concurrency: 'num', delayMs: 'num', maxExternal: 'num',
  respectRobots: 'bool', useSitemap: 'bool', subdomains: 'bool', checkExternal: 'bool', checkImages: 'bool', ignoreParams: 'bool',
  include: 'str', exclude: 'str'
};

function applySettings(s) {
  const c = { ...DEFAULTS, ...s };
  for (const [k, t] of Object.entries(FIELDS)) {
    const el = $(k);
    if (t === 'bool') el.checked = !!c[k]; else el.value = c[k];
  }
  $('timeoutS').value = Math.round(c.timeoutMs / 1000);
  if (c.startUrl) $('startUrl').value = c.startUrl;
}

function readSettings() {
  const c = { startUrl: $('startUrl').value.trim() };
  const clamp = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  c.maxDepth = clamp($('maxDepth').value, 0, 6, DEFAULTS.maxDepth);
  c.maxPages = clamp($('maxPages').value, 1, 300, DEFAULTS.maxPages);
  c.concurrency = clamp($('concurrency').value, 1, 5, DEFAULTS.concurrency);
  c.delayMs = clamp($('delayMs').value, 0, 5000, DEFAULTS.delayMs);
  c.maxExternal = clamp($('maxExternal').value, 0, 200, DEFAULTS.maxExternal);
  c.timeoutMs = clamp($('timeoutS').value, 3, 60, 15) * 1000;
  for (const [k, t] of Object.entries(FIELDS)) {
    if (t === 'bool') c[k] = $(k).checked;
    if (t === 'str') c[k] = $(k).value;
  }
  return c;
}

const store = {
  get: (k) => { try { const v = localStorage.getItem('miaoon-seo:' + k); return Promise.resolve(v ? JSON.parse(v) : undefined); } catch { return Promise.resolve(undefined); } },
  set: (k, v) => { try { localStorage.setItem('miaoon-seo:' + k, JSON.stringify(v)); return Promise.resolve(true); } catch { return Promise.resolve(false); } }
};

/* ---------------- crawl control ---------------- */

function setRunning(running, paused = false) {
  $('startBtn').disabled = running;
  $('pauseBtn').disabled = !running;
  $('stopBtn').disabled = !running;
  $('pauseBtn').textContent = paused ? 'Resume' : 'Pause';
  $('exportBtn').classList.toggle('disabled', running);
}

function showError(msg) {
  $('errorMsg').hidden = !msg;
  $('errorMsg').textContent = msg || '';
}

async function startCrawl() {
  showError('');
  let cfg = readSettings();
  if (cfg.startUrl && !/^https?:\/\//i.test(cfg.startUrl)) { cfg.startUrl = 'https://' + cfg.startUrl; $('startUrl').value = cfg.startUrl; }
  try { new URL(cfg.startUrl); } catch { showError('Enter a full URL to crawl, for example https://example.com'); return; }
  await store.set('settings', cfg);

  const crawler = new Crawler(cfg, {
    onProgress: (st) => { updateProgress(st); scheduleRender(); },
    onPage: () => {}
  });
  state.crawler = crawler;
  state.snap = null; state.a = null; state.cache = {}; state.restoredAt = 0;
  state.openGroups.clear();
  state.built = '';
  setRunning(true);
  $('progress').hidden = false;
  render(true);

  try {
    await crawler.run();
  } catch (e) {
    showError(e.message || String(e));
  }
  setRunning(false);
  refreshAnalysis();
  render(true);
  updateProgress(crawler.stats());
  const snap = crawler.snapshot();
}

function togglePause() {
  const c = state.crawler;
  if (!c) return;
  if (c.paused) { c.resume(); setRunning(true, false); } else { c.pause(); setRunning(true, true); }
}

function stopCrawl() { if (state.crawler) state.crawler.stop(); }

function fmtTime(s) {
  s = Math.round(s);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

function updateProgress(st) {
  const checking = st.checkTotal && /Checking/.test(st.phase);
  const ratio = checking ? st.checked / st.checkTotal : st.scheduled ? st.crawled / st.scheduled : 0;
  $('fill').style.width = Math.min(100, Math.round(ratio * 100)) + '%';
  $('pmeta').innerHTML =
    `<span><b>${esc(st.phase || st.state)}</b></span>` +
    `<span>Crawled <b>${num(st.crawled)}</b> of <b>${num(st.scheduled)}</b></span>` +
    `<span>Queue <b>${num(st.queued)}</b></span>` +
    (st.checkTotal ? `<span>Link checks <b>${num(st.checked)}/${num(st.checkTotal)}</b></span>` : '') +
    `<span>Elapsed <b>${fmtTime(st.elapsed)}</b></span>`;
}

/* ---------------- analysis & rendering ---------------- */

function refreshAnalysis() {
  const snap = state.crawler ? state.crawler.snapshot() : state.snap;
  if (!snap) return;
  state.snap = snap;
  state.a = analyze(snap);
  state.cache = {};
  $('cIssues').textContent = state.a.issues.length ? num(state.a.issues.length) : '';
  $('cPages').textContent = snap.pages.length ? num(snap.pages.length) : '';
}

let renderTimer = null;
function scheduleRender() {
  if (renderTimer) return;
  const wait = Math.max(0, 1500 - (Date.now() - state.lastRender));
  renderTimer = setTimeout(() => {
    renderTimer = null;
    if (state.crawler && state.crawler.state === 'running') { refreshAnalysis(); render(false); }
  }, wait);
}

function emptyState(title, text) {
  return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`;
}

function render(force) {
  state.lastRender = Date.now();
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
  const view = $('view');
  if (!state.a || !state.snap || !state.snap.pages.length) {
    view.innerHTML = emptyState(state.crawler && state.crawler.state === 'running' ? 'Waiting for the first page' : 'No crawl yet', 'Enter a URL above and start a crawl. Results appear here as pages come in.');
    state.built = '';
    return;
  }
  if (state.built !== state.tab || force) {
    const builders = { overview: buildOverview, issues: buildIssues, pages: () => buildTable('pages'), links: () => buildTable('links'), images: () => buildTable('images') };
    builders[state.tab]();
    state.built = state.tab;
  }
  const fillers = { overview: fillOverview, issues: fillIssues, pages: () => fillTable('pages'), links: () => fillTable('links'), images: () => fillTable('images') };
  fillers[state.tab]();
}

/* ----- Overview ----- */

function buildOverview() { $('view').innerHTML = '<div id="ov"></div>'; }

function bars(items, total) {
  return items.map(([label, n, cls]) =>
    `<div class="hbar"><span>${esc(label)}</span><span class="track"><i class="${cls || ''}" style="width:${total ? Math.max(n ? 2 : 0, (n / total) * 100) : 0}%"></i></span><span>${num(n)}</span></div>`
  ).join('');
}

function fillOverview() {
  const { a, snap } = state;
  const s = a.stats, c = a.counts;
  const totalIss = Math.max(1, c.error + c.warning + c.notice);
  const scoreColor = a.score >= 80 ? 'var(--ok)' : a.score >= 50 ? 'var(--warn)' : 'var(--err)';
  const depthMax = Math.max(...Object.values(s.depth), 1);
  const depthItems = Object.keys(s.depth).map(Number).sort((x, y) => x - y).slice(0, 12).map((d) => ['Depth ' + d, s.depth[d]]);
  const top = a.byRule.slice(0, 8);
  const running = state.crawler && state.crawler.state === 'running';

  $('ov').innerHTML = `
    <section class="hero">
      <div class="score" style="color:${scoreColor}">${a.score}</div>
      <div class="hero-side">
        <h3>${running ? 'Health score so far' : 'Site health score'}</h3>
        <div class="sevbar" aria-hidden="true">
          <i class="bg-error" style="width:${(c.error / totalIss) * 100}%"></i>
          <i class="bg-warning" style="width:${(c.warning / totalIss) * 100}%"></i>
          <i class="bg-notice" style="width:${(c.notice / totalIss) * 100}%"></i>
        </div>
        <div class="sevnums">
          <span><i class="dot error"></i><b>${num(c.error)}</b> errors</span>
          <span><i class="dot warning"></i><b>${num(c.warning)}</b> warnings</span>
          <span><i class="dot notice"></i><b>${num(c.notice)}</b> notices</span>
        </div>
      </div>
    </section>
    ${state.restoredAt ? `<p class="note" style="margin:-4px 0 12px">Showing the saved crawl from ${esc(new Date(state.restoredAt).toLocaleString())}.</p>` : ''}
    <div class="twocol">
      <section class="panel"><h3>Crawl summary</h3>
        <dl class="kv">
          <dt>URLs crawled</dt><dd>${num(s.total)}</dd>
          <dt>HTML pages</dt><dd>${num(s.html)}</dd>
          <dt>Indexable</dt><dd>${num(s.indexable)}</dd>
          <dt>Non-indexable</dt><dd>${num(s.nonIndexable)}</dd>
          <dt>Avg response time</dt><dd>${num(s.avgResponse)} ms</dd>
          <dt>Avg word count</dt><dd>${num(s.avgWords)}</dd>
          <dt>robots.txt</dt><dd>${s.robotsFound ? 'Found' : 'Not found'}</dd>
          <dt>XML sitemap</dt><dd>${s.sitemapFound ? 'Found (' + num(s.sitemapUrls) + ' URLs)' : 'Not found'}</dd>
        </dl>
      </section>
      <section class="panel"><h3>Response codes</h3>
        ${bars([['2xx success', s.s2xx], ['3xx redirect', s.s3xx], ['4xx client error', s.s4xx], ['5xx server error', s.s5xx], ['No response', s.noresp], ['Blocked', s.blocked]], s.total)}
      </section>
    </div>
    <section class="panel"><h3>Top issues</h3>
      ${top.length ? top.map((r) => `<button class="rule-row" data-rule="${r.id}"><i class="dot ${r.sev}"></i><span>${esc(r.name)}</span><b>${num(r.count)}</b></button>`).join('') : '<p class="muted">No issues found.</p>'}
      ${a.byRule.length > 8 ? '<p class="note">Open the Issues tab for the full list.</p>' : ''}
    </section>
    <section class="panel"><h3>Crawl depth</h3>${bars(depthItems, depthMax)}</section>`;
}

/* ----- Issues ----- */

function buildIssues() {
  const cats = Array.from(new Set(Object.values(RULES).map((r) => r.cat))).sort();
  $('view').innerHTML = `
    <div class="toolbar">
      <select id="fSev" aria-label="Severity"><option value="all">All severities</option><option value="error">Errors</option><option value="warning">Warnings</option><option value="notice">Notices</option></select>
      <select id="fCat" aria-label="Category"><option value="all">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
      <input id="fQ" type="search" placeholder="Filter by URL or detail" aria-label="Filter issues">
    </div>
    <div id="issueArea"></div>`;
  $('fSev').value = state.issueFilter.sev;
  $('fCat').value = state.issueFilter.cat;
  $('fQ').value = state.issueFilter.q;
  $('fSev').onchange = (e) => { state.issueFilter.sev = e.target.value; fillIssues(); };
  $('fCat').onchange = (e) => { state.issueFilter.cat = e.target.value; fillIssues(); };
  $('fQ').oninput = (e) => { state.issueFilter.q = e.target.value; fillIssues(); };
}

function fillIssues() {
  const f = state.issueFilter;
  const q = f.q.trim().toLowerCase();
  const groups = state.a.byRule.filter((r) => (f.sev === 'all' || r.sev === f.sev) && (f.cat === 'all' || r.cat === f.cat));
  if (f.rule && !state.openGroups.has(f.rule)) state.openGroups.add(f.rule);
  const html = groups.map((r) => {
    const items = q ? r.items.filter((i) => (i.url + ' ' + i.detail).toLowerCase().includes(q)) : r.items;
    if (!items.length) return '';
    const shown = items.slice(0, 100);
    return `<details class="group ${r.sev}" data-id="${r.id}" ${state.openGroups.has(r.id) ? 'open' : ''}>
      <summary><span>${esc(r.name)} <span class="cat">${esc(r.cat)}</span></span><span>${num(items.length)}</span></summary>
      <div class="body"><p class="hint">${esc(r.hint)}</p>
        ${shown.map((i) => `<div class="urlrow" data-url="${esc(i.url)}"><span class="u" title="${esc(i.url)}">${esc(i.url)}</span><span class="d" title="${esc(i.detail)}">${esc(i.detail)}</span></div>`).join('')}
        ${items.length > shown.length ? `<p class="note more">Showing ${shown.length} of ${num(items.length)}. Export to Excel or CSV for the full list.</p>` : ''}
      </div></details>`;
  }).join('');
  $('issueArea').innerHTML = html || emptyState('No matching issues', 'Try a different filter.');
  if (f.rule) {
    const el = $('issueArea').querySelector(`[data-id="${f.rule}"]`);
    if (el) el.scrollIntoView({ block: 'start' });
    f.rule = '';
  }
}

/* ----- Tables (pages, links, images) ----- */

const FILTERS = {
  pages: [['all', 'All URLs'], ['html', 'HTML pages'], ['2xx', 'Success (2xx)'], ['3xx', 'Redirects (3xx)'], ['4xx', 'Client errors (4xx)'], ['5xx', 'Server errors (5xx)'], ['noresp', 'No response'], ['blocked', 'Blocked by robots.txt'], ['indexable', 'Indexable'], ['nonindexable', 'Non-indexable'], ['errors', 'With errors']],
  links: [['broken', 'Broken links'], ['redirect', 'Redirecting links'], ['internal', 'Internal'], ['external', 'External'], ['nofollow', 'Nofollow'], ['all', 'All links']],
  images: [['missing', 'Missing alt'], ['empty', 'Empty alt'], ['broken', 'Broken (needs image check)'], ['all', 'All images']]
};

function getCols(tab) {
  if (tab === 'pages') {
    const all = pageColumns(state.a);
    return PAGE_VIEW_KEYS.map((k) => all.find((c) => c.key === k));
  }
  return tab === 'links' ? LINK_COLS : IMAGE_COLS;
}

function getRows(tab) {
  const { a, snap } = state;
  if (tab === 'pages') return snap.pages;
  if (!state.cache[tab]) state.cache[tab] = tab === 'links' ? buildLinkRows(snap.pages, a.pageMap, a.extStatus) : buildImageRows(snap.pages, a.extStatus);
  return state.cache[tab];
}

function filterRows(tab, rows, f) {
  switch (tab + ':' + f) {
    case 'pages:html': return rows.filter((p) => p.html);
    case 'pages:2xx': return rows.filter((p) => p.status >= 200 && p.status < 300);
    case 'pages:3xx': return rows.filter((p) => p.status === 300);
    case 'pages:4xx': return rows.filter((p) => p.status >= 400 && p.status < 500);
    case 'pages:5xx': return rows.filter((p) => p.status >= 500);
    case 'pages:noresp': return rows.filter((p) => p.status === 0);
    case 'pages:blocked': return rows.filter((p) => p.blocked);
    case 'pages:indexable': return rows.filter((p) => p.indexable);
    case 'pages:nonindexable': return rows.filter((p) => !p.indexable);
    case 'pages:errors': return rows.filter((p) => (state.a.byUrl.get(p.url) || {}).error);
    case 'links:broken': return rows.filter((l) => isBrokenStatus(l.status));
    case 'links:redirect': return rows.filter((l) => l.status === 300);
    case 'links:internal': return rows.filter((l) => l.type === 'Internal');
    case 'links:external': return rows.filter((l) => l.type === 'External');
    case 'links:nofollow': return rows.filter((l) => l.nofollow);
    case 'images:missing': return rows.filter((i) => i.altStatus === 'Missing');
    case 'images:empty': return rows.filter((i) => i.altStatus.startsWith('Empty'));
    case 'images:broken': return rows.filter((i) => i.status !== null && isBrokenStatus(i.status));
    default: return rows;
  }
}

function buildTable(tab) {
  const t = state.tbl[tab];
  $('view').innerHTML = `
    <div class="toolbar">
      <select id="tFilter" aria-label="Filter">${FILTERS[tab].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
      <input id="tQ" type="search" placeholder="Search" aria-label="Search table">
    </div>
    <div id="tblArea"></div>`;
  $('tFilter').value = t.filter;
  $('tQ').value = t.q;
  $('tFilter').onchange = (e) => { t.filter = e.target.value; t.limit = 300; fillTable(tab); };
  $('tQ').oninput = (e) => { t.q = e.target.value; t.limit = 300; fillTable(tab); };
}

function fillTable(tab) {
  const t = state.tbl[tab];
  const cols = getCols(tab);
  let rows = filterRows(tab, getRows(tab), t.filter);
  const q = t.q.trim().toLowerCase();
  if (q) rows = rows.filter((r) => cols.some((c) => String(c.get(r)).toLowerCase().includes(q)));
  if (t.sort) {
    const col = cols.find((c) => c.key === t.sort);
    if (col) {
      const val = col.sort || col.get;
      rows = rows.slice().sort((x, y) => {
        const a = val(x), b = val(y);
        if (a === '' || a === null) return 1;
        if (b === '' || b === null) return -1;
        return (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true })) * t.dir;
      });
    }
  }
  const shown = rows.slice(0, t.limit);
  state.shown[tab] = shown;
  if (!shown.length) {
    $('tblArea').innerHTML = emptyState('Nothing to show', tab === 'links' && t.filter === 'broken' ? 'No broken links found so far.' : 'No rows match this filter.');
    return;
  }
  $('tblArea').innerHTML = `
    <div class="tablewrap"><table>
      <thead><tr>${cols.map((c) => `<th data-k="${c.key}" class="${c.num ? 'num ' : ''}${t.sort === c.key ? 'sorted' + (t.dir < 0 ? ' desc' : '') : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${shown.map((r, i) => `<tr data-i="${i}">${cols.map((c) => {
        const v = c.get(r);
        const cls = [c.num ? 'num' : '', c.mono ? 'mono' : '', c.cls ? c.cls(r) : ''].filter(Boolean).join(' ');
        return `<td class="${cls}" title="${esc(v)}">${esc(v)}</td>`;
      }).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <p class="note">${num(shown.length)} of ${num(rows.length)} rows${rows.length > shown.length ? ' <button class="btn" id="moreBtn">Show 300 more</button>' : ''}. Click a row for details; click a header to sort.</p>`;
  $('tblArea').querySelector('thead').onclick = (e) => {
    const th = e.target.closest('th');
    if (!th) return;
    t.dir = t.sort === th.dataset.k ? -t.dir : 1;
    t.sort = th.dataset.k;
    fillTable(tab);
  };
  const more = $('moreBtn');
  if (more) more.onclick = () => { t.limit += 300; fillTable(tab); };
}

/* ----- Page detail ----- */

function showPage(url) {
  const p = state.a.pageMap.get(url);
  if (!p) return;
  const cols = pageColumns(state.a);
  const info = state.a.byUrl.get(url);
  const kv = cols.map((c) => [c.label, c.get(p)]).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  const outInt = (p.links || []).filter((l) => l.internal);
  const outExt = (p.links || []).filter((l) => !l.internal);
  const statusOf = (l) => {
    if (l.internal) { const t = state.a.pageMap.get(l.url); return t ? ' [' + statusCode(t) + ']' : ''; }
    const e = state.a.extStatus.get(l.url); return e ? ' [' + (e.status || 'no response') + ']' : '';
  };
  $('modalTitle').textContent = url;
  $('modalBody').innerHTML = `
    ${info ? `<div class="panel"><h3>Issues on this URL</h3>${info.list.map((i) => `<span class="chip ${i.severity}" title="${esc(i.detail)}">${esc(i.name)}</span>`).join('')}
      <ul class="list" style="margin-top:6px">${info.list.filter((i) => i.detail).map((i) => `<li><b>${esc(i.name)}:</b> ${esc(i.detail)}</li>`).join('')}</ul></div>` : '<div class="panel"><h3>Issues on this URL</h3><p class="muted">None found.</p></div>'}
    <div class="panel"><h3>Details</h3><dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd style="overflow-wrap:anywhere;font-weight:500">${esc(v)}</dd>`).join('')}</dl></div>
    ${p.h1 && p.h1.length ? `<div class="panel"><h3>Headings</h3><ul class="list">${p.h1.map((h) => `<li>H1: ${esc(h)}</li>`).join('')}${(p.h2 || []).slice(0, 15).map((h) => `<li>H2: ${esc(h)}</li>`).join('')}</ul></div>` : ''}
    <div class="panel"><h3>Inlinks (${num(p.inlinks || 0)})</h3>${p.inlinkSources && p.inlinkSources.length ? `<ul class="list">${p.inlinkSources.slice(0, 50).map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : '<p class="muted">No internal links found pointing here.</p>'}</div>
    <div class="panel"><h3>Internal outlinks (${num(outInt.length)})</h3>${outInt.length ? `<ul class="list">${outInt.slice(0, 50).map((l) => `<li>${esc(l.url)}${esc(statusOf(l))}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</div>
    <div class="panel"><h3>External outlinks (${num(outExt.length)})</h3>${outExt.length ? `<ul class="list">${outExt.slice(0, 50).map((l) => `<li>${esc(l.url)}${esc(statusOf(l))}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</div>`;
  $('modal').hidden = false;
}

/* ---------------- exports ---------------- */

const hostOf = () => { try { return new URL(state.snap.cfg.startUrl).hostname; } catch { return 'site'; } };
const stamp = () => new Date().toISOString().slice(0, 10);

function doExport(kind) {
  if (!state.a || !state.snap || !state.snap.pages.length) { showError('Run a crawl first, then export.'); return; }
  if (state.crawler && state.crawler.state === 'running') { showError('Wait for the crawl to finish, or stop it, before exporting.'); return; }
  showError('');
  const { a, snap } = state;
  const base = `seo-audit-${hostOf()}-${stamp()}`;
  const pcols = pageColumns(a);
  const heads = (cols) => cols.map((c) => c.label);

  if (kind.startsWith('csv-')) {
    const which = kind.slice(4);
    const map = {
      pages: [pcols, snap.pages], issues: [ISSUE_COLS, a.issues],
      links: [LINK_COLS, getRows('links')], images: [IMAGE_COLS, getRows('images')]
    };
    const [cols, data] = map[which];
    download(new Blob([buildCsv(heads(cols), rowsFor(cols, data))], { type: 'text/csv;charset=utf-8' }), `${base}-${which}.csv`);
    return;
  }

  if (kind === 'xlsx') {
    const s = a.stats;
    const summary = [
      ['Site', snap.cfg.startUrl], ['Audit date', new Date(snap.finishedAt || Date.now()).toLocaleString()], ['Health score', a.score],
      ['Errors', a.counts.error], ['Warnings', a.counts.warning], ['Notices', a.counts.notice], ['', ''],
      ['URLs crawled', s.total], ['HTML pages', s.html], ['Indexable', s.indexable], ['Non-indexable', s.nonIndexable],
      ['2xx', s.s2xx], ['3xx', s.s3xx], ['4xx', s.s4xx], ['5xx', s.s5xx], ['No response', s.noresp], ['Blocked by robots.txt', s.blocked],
      ['Average response (ms)', s.avgResponse], ['Average word count', s.avgWords],
      ['robots.txt', s.robotsFound ? 'Found' : 'Not found'], ['XML sitemap', s.sitemapFound ? `Found (${s.sitemapUrls} URLs)` : 'Not found'],
      ['', ''], ['Max depth', snap.cfg.maxDepth], ['Max URLs', snap.cfg.maxPages]
    ];
    const bytes = buildXlsx([
      { name: 'Summary', headers: ['Metric', 'Value'], widths: [28, 50], rows: summary },
      { name: 'Issues by type', headers: ['Severity', 'Category', 'Issue', 'URLs affected', 'How to fix'], widths: [11, 20, 44, 14, 90], rows: a.byRule.map((r) => [r.sev, r.cat, r.name, r.count, r.hint]) },
      { name: 'Issues', headers: heads(ISSUE_COLS), widths: ISSUE_COLS.map((c) => c.w), rows: rowsFor(ISSUE_COLS, a.issues) },
      { name: 'Pages', headers: heads(pcols), widths: pcols.map((c) => c.w), rows: rowsFor(pcols, snap.pages) },
      { name: 'Links', headers: heads(LINK_COLS), widths: LINK_COLS.map((c) => c.w), rows: rowsFor(LINK_COLS, getRows('links')) },
      { name: 'Images', headers: heads(IMAGE_COLS), widths: IMAGE_COLS.map((c) => c.w), rows: rowsFor(IMAGE_COLS, getRows('images')) }
    ]);
    download(bytes, `${base}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return;
  }

  if (kind === 'pdf') {
    const bytes = buildPdf({
      site: snap.cfg.startUrl,
      date: new Date(snap.finishedAt || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
      cfgLine: `Depth ${snap.cfg.maxDepth}  |  up to ${snap.cfg.maxPages} URLs  |  ${a.stats.total} crawled`,
      score: a.score, counts: a.counts, stats: a.stats, byRule: a.byRule,
      pageRows: snap.pages.map((p) => ({ url: p.url, status: statusCode(p) || 'No response', indexability: p.indexability, depth: p.depth, words: p.html ? p.wordCount : '', rt: p.status > 0 ? p.responseTime : '', title: p.title, h1: (p.h1 && p.h1[0]) || '' }))
    });
    download(bytes, `${base}.pdf`, 'application/pdf');
  }
}

/* ---------------- wiring ---------------- */

async function init() {
  applySettings(await store.get('settings') || {});

  $('startBtn').onclick = startCrawl;
  $('pauseBtn').onclick = togglePause;
  $('stopBtn').onclick = stopCrawl;
  $('startUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') startCrawl(); });

  $('tabs').onclick = (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    render(true);
    window.scrollTo(0, 0);
  };
  $('exportMenu').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-export]');
    if (b) { doExport(b.dataset.export); $('exportMenu').open = false; }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#exportMenu')) $('exportMenu').open = false; });

  $('view').addEventListener('click', (e) => {
    const rule = e.target.closest('[data-rule]');
    if (rule) { state.issueFilter = { sev: 'all', cat: 'all', q: '', rule: rule.dataset.rule }; state.tab = 'issues'; render(true); return; }
    const urlRow = e.target.closest('.urlrow');
    if (urlRow) { showPage(urlRow.dataset.url); return; }
    const tr = e.target.closest('tbody tr');
    if (tr) {
      const row = (state.shown[state.tab] || [])[Number(tr.dataset.i)];
      if (!row) return;
      showPage(state.tab === 'pages' ? row.url : state.tab === 'links' ? row.source : row.page);
    }
  });
  $('view').addEventListener('toggle', (e) => {
    const g = e.target.closest && e.target.closest('.group');
    if (g) (g.open ? state.openGroups.add(g.dataset.id) : state.openGroups.delete(g.dataset.id));
  }, true);

  $('modalClose').onclick = () => { $('modal').hidden = true; };
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) $('modal').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modal').hidden = true; });

  showError('');
  render(true);
}

init();

// Crawler engine. Runs in the visitor's browser (needs DOMParser); fetches go through the audit proxy.

export const DEFAULTS = {
  startUrl: '',
  maxDepth: 3,
  maxPages: 100,
  concurrency: 3,
  delayMs: 100,
  timeoutMs: 15000,
  subdomains: false,
  respectRobots: true,
  useSitemap: true,
  checkExternal: true,
  maxExternal: 50,
  checkImages: false,
  ignoreParams: false,
  include: '',
  exclude: ''
};


/* ---------- Network: all requests go through the Miaoon audit proxy (browsers block cross-site fetches) ---------- */
let API_BASE = (typeof window !== 'undefined' && window.MIAOON_SEO_API) || '';
export function setApiBase(u) { API_BASE = String(u || '').replace(/\/$/, ''); }

async function netFetch(url, opts = {}) {
  const method = opts.method === 'HEAD' ? 'HEAD' : 'GET';
  const r = await netFetch(`${API_BASE}/fetch?method=${method}&url=${encodeURIComponent(url)}`, { signal: opts.signal, cache: 'no-store' });
  let j;
  try { j = await r.json(); } catch { throw new Error('Audit service unavailable'); }
  if (r.status === 429) throw new Error('Too many requests. Please wait a minute and try again.');
  if (j.error) throw new Error(j.error);
  const h = j.headers || {};
  return {
    status: j.status, statusText: j.statusText || '', ok: j.status >= 200 && j.status < 300,
    redirected: !!j.redirected, url: j.finalUrl || url, timing: j.timing || null,
    headers: { get: (k) => (h[String(k).toLowerCase()] ?? null) },
    body: null, text: async () => j.body || ''
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bare = (h) => h.replace(/^www\./i, '').toLowerCase();

export function normalizeUrl(raw, base) {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function compileList(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      try { return new RegExp(s, 'i'); } catch { return null; }
    })
    .filter(Boolean);
}

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16) + '-' + str.length;
}

function parseRobots(text) {
  const sitemaps = [];
  const groups = [];
  let cur = null;
  let lastAgent = false;
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim();
    if (!line) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    if (k === 'sitemap') { sitemaps.push(v); continue; }
    if (k === 'user-agent') {
      if (!cur || !lastAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastAgent = true;
      continue;
    }
    lastAgent = false;
    if (cur && (k === 'allow' || k === 'disallow') && v !== '') cur.rules.push({ allow: k === 'allow', path: v });
  }
  const rules = groups
    .filter((g) => g.agents.includes('*'))
    .flatMap((g) => g.rules)
    .map((r) => {
      const esc = r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      const re = new RegExp('^' + esc.replace(/\\\$$/, '$'));
      return { ...r, re };
    });
  return { rules, sitemaps };
}

function robotsAllows(rules, url) {
  const u = new URL(url);
  const path = u.pathname + u.search;
  let best = null;
  for (const r of rules) {
    if (r.re.test(path)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return !best || best.allow;
}

async function pool(items, size, fn, shouldStop) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && !(shouldStop && shouldStop())) {
      const item = items[i++];
      try { await fn(item); } catch { /* ignore */ }
    }
  });
  await Promise.all(workers);
}

/* ---------- HTML parsing ---------- */

export function parseDocument(html, pageUrl, isInternal) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const txt = (n) => (n.textContent || '').replace(/\s+/g, ' ').trim();
  const metaContent = (sel) => {
    const m = doc.querySelector(sel);
    return m ? (m.getAttribute('content') || '').trim() : null;
  };

  let base = pageUrl;
  const baseEl = doc.querySelector('base[href]');
  if (baseEl) base = normalizeUrl(baseEl.getAttribute('href'), pageUrl) || pageUrl;

  const titleEl = doc.querySelector('head title') || doc.querySelector('title');
  const out = {
    title: titleEl ? txt(titleEl) : '',
    metaDescription: metaContent('meta[name="description" i]'),
    metaRobots: ((metaContent('meta[name="robots" i]') || '') + ',' + (metaContent('meta[name="googlebot" i]') || '')).toLowerCase(),
    viewport: metaContent('meta[name="viewport" i]'),
    lang: (doc.documentElement.getAttribute('lang') || '').trim(),
    charset: doc.querySelector('meta[charset]') ? 'set' : '',
    ogTitle: metaContent('meta[property="og:title" i]'),
    ogDescription: metaContent('meta[property="og:description" i]'),
    ogImage: metaContent('meta[property="og:image" i]'),
    twitterCard: metaContent('meta[name="twitter:card" i]')
  };

  const canon = doc.querySelector('link[rel~="canonical" i][href]');
  out.canonical = canon ? normalizeUrl(canon.getAttribute('href'), base) || '' : '';

  out.hreflang = Array.from(doc.querySelectorAll('link[rel="alternate" i][hreflang]')).map((l) => ({
    lang: l.getAttribute('hreflang'),
    href: normalizeUrl(l.getAttribute('href') || '', base) || ''
  }));

  // headings
  out.h1 = Array.from(doc.querySelectorAll('h1')).map(txt);
  out.h2 = Array.from(doc.querySelectorAll('h2')).map(txt);
  out.h3 = doc.querySelectorAll('h3').length;
  out.h4 = doc.querySelectorAll('h4').length;
  out.h5 = doc.querySelectorAll('h5').length;
  out.h6 = doc.querySelectorAll('h6').length;

  // structured data
  const types = new Set();
  let invalid = 0;
  const collect = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collect); return; }
    const t = node['@type'];
    if (t) (Array.isArray(t) ? t : [t]).forEach((x) => types.add(String(x)));
    if (node['@graph']) collect(node['@graph']);
  };
  doc.querySelectorAll('script[type="application/ld+json" i]').forEach((s) => {
    try { collect(JSON.parse(s.textContent)); } catch { invalid++; }
  });
  out.schemaTypes = Array.from(types);
  out.schemaInvalid = invalid;
  out.microdata = doc.querySelectorAll('[itemscope]').length;

  // links
  const links = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    const raw = (a.getAttribute('href') || '').trim();
    if (!raw || /^(#|mailto:|tel:|javascript:|sms:|data:)/i.test(raw)) continue;
    const u = normalizeUrl(raw, base);
    if (!u) continue;
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    let text = txt(a);
    if (!text) {
      const im = a.querySelector('img');
      text = im ? '[image] ' + (im.getAttribute('alt') || '') : '';
    }
    links.push({ url: u, text: text.slice(0, 120), nofollow: /nofollow|ugc|sponsored/.test(rel), internal: isInternal(u) });
    if (links.length >= 3000) break;
  }
  out.links = links;

  // images
  const images = [];
  for (const im of doc.querySelectorAll('img')) {
    const raw = im.getAttribute('src') || im.getAttribute('data-src') || '';
    const src = raw && !/^data:/i.test(raw) ? normalizeUrl(raw, base) : null;
    const alt = im.getAttribute('alt');
    images.push({
      src: src || (raw ? '(inline data)' : '(no src)'),
      alt: alt === null ? null : alt.trim(),
      w: im.getAttribute('width') || '',
      h: im.getAttribute('height') || '',
      checkable: !!src
    });
    if (images.length >= 500) break;
  }
  out.images = images;

  // resources & mixed content
  out.scripts = doc.querySelectorAll('script[src]').length;
  out.stylesheets = doc.querySelectorAll('link[rel~="stylesheet" i]').length;
  out.mixedContent = pageUrl.startsWith('https:')
    ? doc.querySelectorAll('img[src^="http://"],script[src^="http://"],link[rel~="stylesheet" i][href^="http://"],iframe[src^="http://"],video[src^="http://"],audio[src^="http://"],source[src^="http://"]').length
    : 0;

  // content
  const body = doc.body ? doc.body.cloneNode(true) : null;
  let text = '';
  if (body) {
    body.querySelectorAll('script,style,noscript,template,svg,iframe').forEach((n) => n.remove());
    text = txt(body);
  }
  out.wordCount = text ? text.split(' ').length : 0;
  out.contentHash = out.wordCount >= 30 ? fnv(text.toLowerCase()) : '';
  return out;
}

/* ---------- Crawler ---------- */

export class Crawler {
  constructor(cfg, hooks = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.hooks = hooks;
    this.pages = new Map();
    this.queue = [];
    this.sitemapQueue = [];
    this.seen = new Set();
    this.scheduled = 0;
    this.extStatus = new Map();
    this.sitemap = { found: false, urls: new Set(), files: [] };
    this.robots = { found: false, url: '', rules: [], sitemaps: [] };
    this.state = 'idle';
    this.phase = '';
    this.active = 0;
    this.paused = false;
    this.stopped = false;
    this.startedAt = 0;
    this.finishedAt = 0;
    this.checked = 0;
    this.checkTotal = 0;
  }

  stats() {
    return {
      state: this.state,
      phase: this.phase,
      crawled: this.pages.size,
      scheduled: this.scheduled,
      queued: this.queue.length + this.sitemapQueue.length,
      active: this.active,
      checked: this.checked,
      checkTotal: this.checkTotal,
      elapsed: ((this.finishedAt || Date.now()) - this.startedAt) / 1000
    };
  }

  emit() { this.hooks.onProgress && this.hooks.onProgress(this.stats()); }
  setPhase(p) { this.phase = p; this.emit(); }
  pause() { this.paused = true; this.state = 'paused'; this.emit(); }
  resume() { this.paused = false; this.state = 'running'; this.emit(); }
  stop() { this.stopped = true; this.paused = false; }

  isInternal(url) {
    try {
      const h = new URL(url).hostname.toLowerCase();
      const root = this.root.hostname.toLowerCase();
      if (bare(h) === bare(root)) return true;
      return this.cfg.subdomains && bare(h).endsWith('.' + bare(root));
    } catch { return false; }
  }

  allowedByFilters(url) {
    if (this.inc.length && !this.inc.some((r) => r.test(url))) return false;
    if (this.exc.some((r) => r.test(url))) return false;
    return true;
  }

  enqueue(url, depth, from, toSitemapQueue = false) {
    let u = url;
    if (this.cfg.ignoreParams) { try { const x = new URL(u); x.search = ''; u = x.href; } catch { /* keep */ } }
    if (this.seen.has(u)) return false;
    if (!this.isInternal(u)) return false;
    if (depth > this.cfg.maxDepth && !toSitemapQueue) return false;
    if (u !== this.startUrl && !this.allowedByFilters(u)) return false;
    if (this.scheduled >= this.cfg.maxPages) return false;
    this.seen.add(u);
    this.scheduled++;
    (toSitemapQueue ? this.sitemapQueue : this.queue).push({ url: u, depth, from });
    return true;
  }

  nextItem() { return this.queue.shift() || this.sitemapQueue.shift() || null; }

  async run() {
    const cfg = this.cfg;
    const start = normalizeUrl(cfg.startUrl);
    if (!start) throw new Error('Enter a valid http(s) URL to crawl.');
    this.startUrl = start;
    this.root = new URL(start);
    this.inc = compileList(cfg.include);
    this.exc = compileList(cfg.exclude);
    this.startedAt = Date.now();
    this.state = 'running';

    this.setPhase('Reading robots.txt');
    await this.loadRobots();
    if (cfg.useSitemap && !this.stopped) {
      this.setPhase('Reading sitemaps');
      await this.loadSitemaps();
    }

    this.enqueue(start, 0, null);
    if (cfg.useSitemap) for (const u of this.sitemap.urls) this.enqueue(u, 1, null, true);

    this.setPhase('Crawling pages');
    await Promise.all(Array.from({ length: Math.max(1, cfg.concurrency) }, () => this.worker()));

    this.finalizeLinks();
    if (!this.stopped && (cfg.checkExternal || cfg.checkImages)) await this.checkResources();

    this.finalize();
    this.state = this.stopped ? 'stopped' : 'done';
    this.finishedAt = Date.now();
    this.phase = this.stopped ? 'Stopped' : 'Complete';
    this.emit();
  }

  async worker() {
    while (!this.stopped) {
      if (this.paused) { await sleep(200); continue; }
      const item = this.nextItem();
      if (!item) {
        if (this.active === 0) break;
        await sleep(80);
        continue;
      }
      this.active++;
      try { await this.crawlOne(item); } catch (e) { console.error(e); } finally { this.active--; }
      if (this.cfg.delayMs) await sleep(this.cfg.delayMs);
    }
  }

  async crawlOne({ url, depth, from }) {
    const cfg = this.cfg;
    let page;
    if (cfg.respectRobots && this.robots.rules.length && !robotsAllows(this.robots.rules, url)) {
      page = this.blankPage(url, depth);
      page.status = -1;
      page.blocked = true;
      page.firstSeenFrom = from;
    } else {
      page = await this.fetchPage(url, depth);
      page.firstSeenFrom = from;
    }
    page.inSitemap = this.sitemap.urls.has(url);
    this.pages.set(url, page);
    this.hooks.onPage && this.hooks.onPage(page);
    this.emit();

    if (page.redirected && page.redirectTo) this.enqueue(page.redirectTo, depth, url);
    if (page.html && depth < cfg.maxDepth && !/nofollow|none/.test(page.metaRobots + ',' + page.xRobots)) {
      for (const l of page.links) {
        if (l.internal && !l.nofollow) this.enqueue(l.url, depth + 1, url);
      }
    }
  }

  blankPage(url, depth) {
    return {
      url, depth, status: 0, statusText: '', contentType: '', responseTime: 0, ttfb: 0, size: 0,
      html: false, blocked: false, redirected: false, redirectTo: '', error: '', xRobots: '',
      metaRobots: '', title: '', metaDescription: null, canonical: '', links: [], images: [],
      h1: [], h2: [], wordCount: 0, hreflang: [], schemaTypes: [], inSitemap: false, inlinks: 0
    };
  }

  async fetchPage(url, depth) {
    const page = this.blankPage(url, depth);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    const t0 = performance.now();
    try {
      const res = await netFetch(url, {
        redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ctrl.signal,
        headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }
      });
      const tm = res.timing;
      page.ttfb = tm ? tm.ttfb : Math.round(performance.now() - t0);
      const rtime = () => (tm ? tm.total : Math.round(performance.now() - t0));
      page.status = res.status;
      page.statusText = res.statusText || '';
      page.contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      page.xRobots = (res.headers.get('x-robots-tag') || '').toLowerCase();
      const finalUrl = normalizeUrl(res.url) || url;
      const sameUrl = finalUrl === url || finalUrl.replace(/#.*$/, '') === url;

      if (res.redirected && !sameUrl) {
        page.redirected = true;
        page.redirectTo = finalUrl;
        page.finalStatus = res.status;
        page.status = 300;
        page.statusText = 'Redirect';
        try { res.body && res.body.cancel(); } catch { /* ignore */ }
        page.responseTime = rtime();
        return page;
      }

      const isHtml = /html|xhtml/.test(page.contentType);
      if (isHtml) {
        const html = await res.text();
        page.size = Number(res.headers.get('content-length')) || html.length;
        page.responseTime = rtime();
        if (res.status >= 200 && res.status < 300) {
          page.html = true;
          Object.assign(page, parseDocument(html, finalUrl, (u) => this.isInternal(u)));
        }
      } else {
        page.size = Number(res.headers.get('content-length')) || 0;
        page.responseTime = rtime();
      }
    } catch (e) {
      page.status = 0;
      page.error = e && e.name === 'AbortError' ? 'Timeout' : (e && e.message) || 'Network error';
      page.responseTime = Math.round(performance.now() - t0);
    } finally {
      clearTimeout(timer);
    }
    return page;
  }

  async loadRobots() {
    const url = new URL('/robots.txt', this.root).href;
    this.robots.url = url;
    try {
      const res = await netFetch(url, { credentials: 'omit', cache: 'no-store' });
      if (res.ok && /text|plain|octet/.test(res.headers.get('content-type') || 'text/plain')) {
        const parsed = parseRobots(await res.text());
        this.robots = { found: true, url, ...parsed };
      }
    } catch { /* robots unreachable */ }
  }

  async loadSitemaps() {
    const queue = [...this.robots.sitemaps, new URL('/sitemap.xml', this.root).href];
    const done = new Set();
    let n = 0;
    while (queue.length && n < 25 && !this.stopped) {
      const u = queue.shift();
      if (done.has(u)) continue;
      done.add(u);
      n++;
      try {
        const res = await netFetch(u, { credentials: 'omit', cache: 'no-store' });
        if (!res.ok) continue;
        let text;
        if (/\.gz($|\?)/i.test(u) && res.body && typeof DecompressionStream !== 'undefined') {
          text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
        } else {
          text = await res.text();
        }
        const doc = new DOMParser().parseFromString(text, 'text/xml');
        if (doc.querySelector('parsererror')) continue;
        for (const s of doc.getElementsByTagName('sitemap')) {
          const loc = s.getElementsByTagName('loc')[0];
          if (loc) queue.push(loc.textContent.trim());
        }
        for (const el of doc.getElementsByTagName('url')) {
          const loc = el.getElementsByTagName('loc')[0];
          const nu = loc && normalizeUrl(loc.textContent.trim());
          if (nu && this.sitemap.urls.size < 10000) this.sitemap.urls.add(nu);
        }
        this.sitemap.found = true;
        this.sitemap.files.push(u);
      } catch { /* skip */ }
    }
  }

  finalizeLinks() {
    const inl = new Map();
    for (const p of this.pages.values()) {
      const targets = new Set();
      for (const l of p.links || []) if (l.internal) targets.add(l.url);
      if (p.redirectTo) targets.add(p.redirectTo);
      for (const t of targets) {
        if (!inl.has(t)) inl.set(t, new Set());
        inl.get(t).add(p.url);
      }
    }
    for (const p of this.pages.values()) {
      const set = inl.get(p.url);
      p.inlinks = set ? set.size : 0;
      p.inlinkSources = set ? Array.from(set).slice(0, 200) : [];
    }
  }

  async checkResources() {
    const cfg = this.cfg;
    const todo = new Set();
    for (const p of this.pages.values()) {
      if (cfg.checkExternal) for (const l of p.links || []) if (!l.internal && !this.pages.has(l.url)) todo.add(l.url);
      if (cfg.checkImages) for (const im of p.images || []) if (im.checkable) todo.add(im.src);
    }
    const list = Array.from(todo).slice(0, cfg.maxExternal + (cfg.checkImages ? cfg.maxExternal : 0));
    this.checkTotal = list.length;
    if (!list.length) return;
    this.setPhase('Checking external links and images');
    await pool(list, 6, async (u) => {
      this.extStatus.set(u, await this.checkUrl(u));
      this.checked++;
      if (this.checked % 5 === 0) this.emit();
    }, () => this.stopped);
  }

  async checkUrl(url) {
    for (const method of ['HEAD', 'GET']) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const res = await netFetch(url, { method, redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
        try { res.body && res.body.cancel(); } catch { /* ignore */ }
        if (method === 'HEAD' && res.status >= 400) continue;
        return { status: res.status, redirected: res.redirected, finalUrl: res.url };
      } catch (e) {
        if (method === 'GET') return { status: 0, error: e && e.name === 'AbortError' ? 'Timeout' : (e && e.message) || 'Network error' };
      } finally {
        clearTimeout(timer);
      }
    }
    return { status: 0, error: 'Unknown' };
  }

  finalize() {
    for (const p of this.pages.values()) {
      const directives = (p.metaRobots + ',' + p.xRobots).toLowerCase();
      p.noindex = /noindex|none/.test(directives);
      p.nofollowPage = /nofollow|none/.test(directives);
      const canonDiffers = p.canonical && stripSlash(p.canonical) !== stripSlash(p.url);
      if (p.blocked) p.indexability = 'Blocked by robots.txt';
      else if (p.status === 300) p.indexability = 'Redirected';
      else if (p.status === 0) p.indexability = 'No response';
      else if (p.status >= 400) p.indexability = 'Error';
      else if (p.noindex) p.indexability = 'Noindex';
      else if (canonDiffers) p.indexability = 'Canonicalised';
      else p.indexability = 'Indexable';
      p.indexable = p.indexability === 'Indexable';
    }
  }

  snapshot() {
    return {
      cfg: this.cfg,
      pages: Array.from(this.pages.values()),
      extStatus: Array.from(this.extStatus.entries()),
      sitemap: { found: this.sitemap.found, urls: Array.from(this.sitemap.urls), files: this.sitemap.files },
      robots: { found: this.robots.found, url: this.robots.url, sitemaps: this.robots.sitemaps, ruleCount: this.robots.rules.length },
      startedAt: this.startedAt,
      finishedAt: this.finishedAt || Date.now(),
      state: this.state
    };
  }
}

export function stripSlash(u) {
  return String(u || '').replace(/#.*$/, '').replace(/\/$/, '');
}

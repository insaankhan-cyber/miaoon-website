// Issue detection. Takes a crawl snapshot and returns issues, per-rule summary, stats and a score.
import { stripSlash } from './crawler.js';

export const RULES = {};
const R = (id, sev, cat, name, hint) => { RULES[id] = { id, sev, cat, name, hint }; };

// Response codes
R('err_5xx', 'error', 'Response Codes', 'Server error (5xx)', 'The server failed to answer. Check server logs and fix the cause, then re-crawl.');
R('err_4xx', 'error', 'Response Codes', 'Client error (4xx)', 'Restore the page, 301 redirect it to the closest equivalent, and update internal links that point to it.');
R('err_noresp', 'error', 'Response Codes', 'No response or timeout', 'The request failed or timed out. Check DNS, SSL and server availability for these URLs.');
R('redirect', 'warning', 'Response Codes', 'Internal URL redirects (3xx)', 'Link straight to the final destination so crawlers and visitors skip the extra hop.');
R('blocked', 'notice', 'Response Codes', 'Blocked by robots.txt', 'Confirm these URLs should be hidden from search engines. Blocked pages cannot pass ranking signals.');
// Titles
R('title_missing', 'error', 'Page Titles', 'Missing page title', 'Add a unique, descriptive <title> that leads with the main topic.');
R('title_dupe', 'warning', 'Page Titles', 'Duplicate page title', 'Give each page its own title that reflects its specific content.');
R('title_long', 'warning', 'Page Titles', 'Title over 60 characters', 'Long titles get truncated in results. Shorten to roughly 60 characters.');
R('title_short', 'notice', 'Page Titles', 'Title under 30 characters', 'Use the space to describe the page more fully, including a relevant keyword.');
// Meta description
R('meta_missing', 'warning', 'Meta Description', 'Missing meta description', 'Write a unique summary of 70 to 160 characters that encourages clicks.');
R('meta_dupe', 'warning', 'Meta Description', 'Duplicate meta description', 'Write a distinct description for each page.');
R('meta_long', 'notice', 'Meta Description', 'Meta description over 160 characters', 'Descriptions longer than about 160 characters get truncated in results.');
R('meta_short', 'notice', 'Meta Description', 'Meta description under 70 characters', 'Expand the description so it fully summarises the page.');
// Headings
R('h1_missing', 'warning', 'Headings', 'Missing H1', 'Add one H1 that states the main topic of the page.');
R('h1_multiple', 'notice', 'Headings', 'Multiple H1 tags', 'Keep a single H1 per page and use H2 to H6 for sub-sections.');
R('h1_dupe', 'notice', 'Headings', 'Duplicate H1', 'Give each page a distinct H1.');
// Content
R('thin', 'warning', 'Content', 'Thin content (under 200 words)', 'Add useful, original content or consolidate the page with a stronger one.');
R('dupe_content', 'warning', 'Content', 'Duplicate content', 'These pages have identical body text. Merge them, rewrite them, or point a canonical at the preferred URL.');
// Images
R('img_noalt', 'warning', 'Images', 'Images missing alt attribute', 'Add concise alt text to every meaningful image. Use alt="" for purely decorative ones.');
R('img_broken', 'error', 'Images', 'Broken images', 'Fix or remove image URLs that return an error.');
// Canonicals
R('canon_missing', 'notice', 'Canonicals', 'Missing canonical tag', 'Add a self-referencing canonical to prevent duplicate-URL problems.');
R('canon_other', 'notice', 'Canonicals', 'Canonicalised to another URL', 'Check that pointing to a different URL is intentional.');
R('canon_bad', 'error', 'Canonicals', 'Canonical points to an error or redirect', 'Point the canonical at a live, indexable 200 URL.');
// Directives
R('noindex', 'warning', 'Directives', 'Noindex page', 'Confirm the page should be excluded from search results.');
// Links
R('link_broken_int', 'error', 'Links', 'Page links to broken internal URLs', 'Update or remove links that lead to 4xx, 5xx or failed URLs.');
R('link_broken_ext', 'warning', 'Links', 'Page links to broken external URLs', 'Replace or remove outbound links that no longer work.');
R('link_redirect', 'notice', 'Links', 'Page links to redirecting internal URLs', 'Update links to point to the final URL.');
// Technical
R('not_https', 'warning', 'Security', 'Page served over HTTP', 'Move the site to HTTPS and redirect all HTTP URLs.');
R('mixed', 'error', 'Security', 'Mixed content on HTTPS page', 'Load images, scripts and styles over HTTPS to avoid browser warnings.');
R('slow', 'warning', 'Performance', 'Slow response (over 2 seconds)', 'Improve server response time with caching, a CDN or faster hosting.');
R('large', 'notice', 'Performance', 'Large HTML document (over 500 KB)', 'Reduce inline code and markup to speed up loading.');
R('viewport_missing', 'warning', 'Mobile', 'Missing viewport meta tag', 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile rendering.');
R('lang_missing', 'notice', 'Mobile', 'Missing html lang attribute', 'Declare the page language with <html lang="..">.');
// URL
R('url_long', 'notice', 'URL', 'URL over 115 characters', 'Shorter URLs are easier to read, share and index.');
R('url_upper', 'notice', 'URL', 'URL contains uppercase', 'Use lowercase URLs to avoid duplicate-path variants.');
R('url_underscore', 'notice', 'URL', 'URL contains underscores', 'Use hyphens as word separators.');
R('url_params', 'notice', 'URL', 'URL has many parameters', 'Parameter-heavy URLs can create duplicate content. Consider clean URLs or canonicals.');
// Structured data / social
R('schema_none', 'notice', 'Structured Data', 'No structured data found', 'Add JSON-LD markup (Organization, Article, Product, FAQ and so on) where it fits.');
R('schema_invalid', 'warning', 'Structured Data', 'Invalid JSON-LD', 'Fix JSON syntax errors so search engines can read the markup.');
R('og_missing', 'notice', 'Social', 'Missing Open Graph tags', 'Add og:title, og:description and og:image for better link previews.');
// Sitemap and robots
R('orphan', 'warning', 'Sitemap', 'Orphan page (in sitemap, no internal links)', 'Link to these pages from relevant content so crawlers and users can find them.');
R('not_in_sitemap', 'notice', 'Sitemap', 'Indexable page not in sitemap', 'Add important indexable pages to your XML sitemap.');
R('sitemap_bad', 'warning', 'Sitemap', 'Sitemap URL is not a 200 page', 'Remove redirected, noindex or error URLs from the sitemap.');
R('sitemap_missing', 'notice', 'Site', 'No XML sitemap found', 'Publish a sitemap and reference it from robots.txt.');
R('robots_missing', 'notice', 'Site', 'No robots.txt found', 'Add a robots.txt file, even a minimal one that references your sitemap.');

const SOFT_CODES = new Set([401, 403, 405, 429, 999]);
const SEV_ORDER = { error: 0, warning: 1, notice: 2 };

export function analyze(snap) {
  const pages = snap.pages;
  const pageMap = new Map(pages.map((p) => [p.url, p]));
  const extStatus = new Map(snap.extStatus || []);
  const issues = [];
  const add = (id, url, detail = '') => {
    const r = RULES[id];
    issues.push({ id, severity: r.sev, category: r.cat, name: r.name, url, detail });
  };

  const groups = (keyFn, filter) => {
    const m = new Map();
    for (const p of pages) {
      if (!p.html || p.status !== 200 || (filter && !filter(p))) continue;
      const k = keyFn(p);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(p);
    }
    return m;
  };
  const dupTitle = groups((p) => p.title.toLowerCase());
  const dupMeta = groups((p) => (p.metaDescription || '').toLowerCase());
  const dupH1 = groups((p) => (p.h1[0] || '').toLowerCase());
  const dupContent = groups((p) => p.contentHash);

  for (const p of pages) {
    const u = p.url;
    // response codes
    if (p.blocked) { add('blocked', u); continue; }
    if (p.status === 0) { add('err_noresp', u, p.error); continue; }
    if (p.status === 300) { add('redirect', u, 'Redirects to ' + p.redirectTo); }
    else if (p.status >= 500) add('err_5xx', u, 'HTTP ' + p.status + (p.firstSeenFrom ? ' (linked from ' + p.firstSeenFrom + ')' : ''));
    else if (p.status >= 400) add('err_4xx', u, 'HTTP ' + p.status + (p.firstSeenFrom ? ' (linked from ' + p.firstSeenFrom + ')' : ''));

    // URL hygiene
    try {
      const url = new URL(u);
      if (u.length > 115) add('url_long', u, u.length + ' characters');
      if (/[A-Z]/.test(url.pathname)) add('url_upper', u);
      if (url.pathname.includes('_')) add('url_underscore', u);
      if ([...url.searchParams].length > 3) add('url_params', u, [...url.searchParams].length + ' parameters');
    } catch { /* ignore */ }

    if (p.status >= 200 && p.status < 300 && u.startsWith('http:')) add('not_https', u);
    if (p.status >= 200 && p.status < 300 && p.responseTime > 2000) add('slow', u, p.responseTime + ' ms');

    if (p.inSitemap && p.status !== 200 && p.status !== undefined) add('sitemap_bad', u, p.status === 300 ? 'Redirects' : 'HTTP ' + p.status);

    if (!p.html) continue;

    // titles
    if (!p.title) add('title_missing', u);
    else {
      if (p.title.length > 60) add('title_long', u, p.title.length + ' characters');
      else if (p.title.length < 30) add('title_short', u, p.title.length + ' characters');
      const g = dupTitle.get(p.title.toLowerCase());
      if (g && g.length > 1) add('title_dupe', u, '"' + p.title.slice(0, 80) + '" shared by ' + g.length + ' pages');
    }
    // meta description
    const md = p.metaDescription;
    if (!md) add('meta_missing', u);
    else {
      if (md.length > 160) add('meta_long', u, md.length + ' characters');
      else if (md.length < 70) add('meta_short', u, md.length + ' characters');
      const g = dupMeta.get(md.toLowerCase());
      if (g && g.length > 1) add('meta_dupe', u, 'Shared by ' + g.length + ' pages');
    }
    // headings
    if (!p.h1.length) add('h1_missing', u);
    else {
      if (p.h1.length > 1) add('h1_multiple', u, p.h1.length + ' H1 tags');
      const g = dupH1.get((p.h1[0] || '').toLowerCase());
      if (g && g.length > 1 && p.h1[0]) add('h1_dupe', u, '"' + p.h1[0].slice(0, 80) + '" shared by ' + g.length + ' pages');
    }
    // content
    if (p.wordCount < 200) add('thin', u, p.wordCount + ' words');
    const dc = dupContent.get(p.contentHash);
    if (dc && dc.length > 1) add('dupe_content', u, 'Same body text as ' + (dc.length - 1) + ' other page(s)');
    // images
    const noAlt = p.images.filter((i) => i.alt === null).length;
    if (noAlt) add('img_noalt', u, noAlt + ' of ' + p.images.length + ' images');
    if (snap.cfg && snap.cfg.checkImages) {
      const bad = p.images.filter((i) => {
        const e = i.checkable && extStatus.get(i.src);
        return e && (e.status === 0 || (e.status >= 400 && !SOFT_CODES.has(e.status)));
      });
      if (bad.length) add('img_broken', u, bad.length + ' broken, e.g. ' + bad[0].src);
    }
    // canonical
    if (!p.canonical) add('canon_missing', u);
    else if (stripSlash(p.canonical) !== stripSlash(u)) {
      add('canon_other', u, p.canonical);
      const t = pageMap.get(p.canonical);
      if (t && (t.status >= 400 || t.status === 0 || t.status === 300)) add('canon_bad', u, p.canonical + ' returns ' + (t.status === 300 ? 'a redirect' : t.status));
    }
    if (p.noindex) add('noindex', u);
    // security & mobile
    if (p.mixedContent) add('mixed', u, p.mixedContent + ' insecure resource(s)');
    if (p.size > 500000) add('large', u, Math.round(p.size / 1024) + ' KB');
    if (!p.viewport) add('viewport_missing', u);
    if (!p.lang) add('lang_missing', u);
    // structured data & social
    if (p.schemaInvalid) add('schema_invalid', u, p.schemaInvalid + ' block(s) failed to parse');
    if (!p.schemaTypes.length && !p.microdata && !p.schemaInvalid) add('schema_none', u);
    if (!p.ogTitle || !p.ogDescription || !p.ogImage) {
      const miss = [!p.ogTitle && 'og:title', !p.ogDescription && 'og:description', !p.ogImage && 'og:image'].filter(Boolean);
      add('og_missing', u, 'Missing ' + miss.join(', '));
    }
    // links
    const brokenInt = [], brokenExt = [], redirInt = [];
    const seenT = new Set();
    for (const l of p.links) {
      if (seenT.has(l.url)) continue;
      seenT.add(l.url);
      if (l.internal) {
        const t = pageMap.get(l.url);
        if (!t) continue;
        if (t.status === 300) redirInt.push(l.url);
        else if (t.status === 0 || t.status >= 400) brokenInt.push(l.url + ' (' + (t.status || 'no response') + ')');
      } else {
        const e = extStatus.get(l.url);
        if (e && (e.status === 0 || (e.status >= 400 && !SOFT_CODES.has(e.status)))) brokenExt.push(l.url + ' (' + (e.status || 'no response') + ')');
      }
    }
    if (brokenInt.length) add('link_broken_int', u, brokenInt.length + ': ' + brokenInt.slice(0, 3).join(', '));
    if (brokenExt.length) add('link_broken_ext', u, brokenExt.length + ': ' + brokenExt.slice(0, 3).join(', '));
    if (redirInt.length) add('link_redirect', u, redirInt.length + ' link(s), e.g. ' + redirInt[0]);
    // sitemap
    if (p.inSitemap && p.inlinks === 0 && p.depth !== 0) add('orphan', u);
    if (snap.sitemap.found && p.indexable && !p.inSitemap) add('not_in_sitemap', u);
  }

  const origin = (() => { try { return new URL(snap.cfg.startUrl).origin; } catch { return snap.cfg.startUrl; } })();
  if (!snap.robots.found) add('robots_missing', origin + '/robots.txt');
  if (!snap.sitemap.found) add('sitemap_missing', origin + '/sitemap.xml');

  issues.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.name.localeCompare(b.name) || a.url.localeCompare(b.url));

  // per-rule summary
  const byRuleMap = new Map();
  for (const i of issues) {
    if (!byRuleMap.has(i.id)) byRuleMap.set(i.id, { ...RULES[i.id], count: 0, items: [] });
    const r = byRuleMap.get(i.id);
    r.count++;
    r.items.push(i);
  }
  const byRule = Array.from(byRuleMap.values()).sort((a, b) => SEV_ORDER[a.sev] - SEV_ORDER[b.sev] || b.count - a.count);

  const counts = { error: 0, warning: 0, notice: 0 };
  issues.forEach((i) => counts[i.severity]++);

  // per-URL index
  const byUrl = new Map();
  for (const i of issues) {
    if (!byUrl.has(i.url)) byUrl.set(i.url, { error: 0, warning: 0, notice: 0, list: [] });
    const e = byUrl.get(i.url);
    e[i.severity]++;
    e.list.push(i);
  }

  // stats
  const st = {
    total: pages.length, html: 0, s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, noresp: 0, blocked: 0,
    indexable: 0, nonIndexable: 0, avgResponse: 0, avgWords: 0, depth: {}, issuePages: byUrl.size,
    externalChecked: extStatus.size
  };
  let rt = 0, rtN = 0, wc = 0, wcN = 0;
  for (const p of pages) {
    if (p.blocked) st.blocked++;
    else if (p.status === 0) st.noresp++;
    else if (p.status === 300) st.s3xx++;
    else if (p.status >= 500) st.s5xx++;
    else if (p.status >= 400) st.s4xx++;
    else if (p.status >= 200) st.s2xx++;
    if (p.html) { st.html++; wc += p.wordCount; wcN++; }
    if (p.indexable) st.indexable++; else st.nonIndexable++;
    if (p.status > 0) { rt += p.responseTime; rtN++; }
    st.depth[p.depth] = (st.depth[p.depth] || 0) + 1;
  }
  st.avgResponse = rtN ? Math.round(rt / rtN) : 0;
  st.avgWords = wcN ? Math.round(wc / wcN) : 0;
  st.robotsFound = !!snap.robots.found;
  st.sitemapFound = !!snap.sitemap.found;
  st.sitemapUrls = snap.sitemap.urls.length;

  // score: weighted issue instances per page, scaled to 0-100
  const n = Math.max(1, pages.length);
  const score = Math.max(0, Math.min(100, Math.round(100 - ((counts.error * 3 + counts.warning * 1 + counts.notice * 0.25) / n) * 6)));

  return { issues, byRule, byUrl, counts, stats: st, score, pageMap, extStatus };
}

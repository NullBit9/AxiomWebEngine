const axios       = require('axios');
const { parse }   = require('node-html-parser');
const robotsParser = require('robots-parser');
const db          = require('./db');

const MAX_PAGES_PER_SESSION = 200;
const CRAWL_DELAY_MS        = 1200;
const MAX_CONTENT_KB        = 512;
const MAX_LINKS_PER_PAGE    = 30;
const ALLOWED_EXTS = /\.(html?|php|asp|aspx|cfm|jsp|cgi|py|rb|pl|txt)?$/i;
const SKIP_EXTS    = /\.(pdf|zip|gz|tar|jpg|jpeg|png|gif|webp|mp4|mp3|svg|css|js|ico|woff2?|ttf|eot)$/i;

let crawling   = false;
let shouldStop = false;

const EventEmitter = require('events');
const emitter = new EventEmitter();

// ─── Robots.txt cache ────────────────────────────────────────────────────────
const robotsCache = new Map();
async function isAllowed(url) {
  try {
    const { origin } = new URL(url);
    if (!robotsCache.has(origin)) {
      let txt = '';
      try {
        const r = await axios.get(`${origin}/robots.txt`, {
          timeout: 5000,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AxiomWebCrawler/1.0)' }
        });
        txt = r.data || '';
      } catch {}
      robotsCache.set(origin, robotsParser(`${origin}/robots.txt`, txt));
    }
    // Check both our bot name and the generic * rules
    const robots = robotsCache.get(origin);
    const asUs     = robots.isAllowed(url, 'AxiomWebCrawler');
    const asGeneric = robots.isAllowed(url, 'Mozilla');
    // Allow if either check passes (some sites only block specific bots)
    return asUs !== false || asGeneric !== false;
  } catch { return true; }
}

// ─── Text extraction ─────────────────────────────────────────────────────────
function extractPage(html, url) {
  const root = parse(html);
  ['script','style','nav','footer','header','aside','noscript','iframe'].forEach(tag => root.querySelectorAll(tag).forEach(el => el.remove()));
  const title       = (root.querySelector('title')?.text || '').trim().slice(0, 200);
  const description = (root.querySelector('meta[name="description"]')?.getAttribute('content') || root.querySelector('meta[property="og:description"]')?.getAttribute('content') || '').trim().slice(0, 400);
  const h1          = root.querySelector('h1')?.text?.trim() || '';
  const bodyEl      = root.querySelector('main, article, [role="main"], #content, .content, body');
  const text        = (bodyEl || root).text.replace(/\s+/g, ' ').trim().slice(0, 5000);
  const links = [];
  const base = new URL(url);
  root.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href') || '';
    try {
      const resolved = new URL(href, base).href;
      const u = new URL(resolved);
      // Skip non-http, skip binary file extensions
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || SKIP_EXTS.test(u.pathname)) return;
      // Accept: extensionless paths, known HTML extensions, or paths ending in /
      const hasKnownExt = ALLOWED_EXTS.test(u.pathname);
      const hasNoExt    = !/\.[a-zA-Z0-9]{1,6}$/.test(u.pathname.split('/').pop() || '');
      if (!hasKnownExt && !hasNoExt) return;
      if (links.length >= MAX_LINKS_PER_PAGE) return;
      u.hash = '';
      links.push(u.href.replace(/\/$/, '') || u.origin);
    } catch {}
  });
  return { title, description, h1, text, links: [...new Set(links)] };
}

function emit(type, payload) { emitter.emit('progress', { type, ...payload, ts: Date.now() }); }

// ─── Crawl one URL ───────────────────────────────────────────────────────────
async function crawlOne(url, data) {
  try {
    const allowed = await isAllowed(url);
    if (!allowed) { emit('skip', { url, reason: 'robots.txt' }); data.stats.errors++; return []; }
    const resp = await axios.get(url, {
      timeout: 12000,
      maxContentLength: MAX_CONTENT_KB * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      validateStatus: () => true, // accept all status codes — log them, don't drop
      maxRedirects: 5,
    });

    if (resp.status >= 400) {
      emit('skip', { url, reason: `HTTP ${resp.status}` });
      return [];
    }

    const ct = resp.headers['content-type'] || '';
    if (!ct.includes('html') && !ct.includes('text') && !ct.includes('xml')) {
      emit('skip', { url, reason: 'non-html' });
      return [];
    }
    const { title, description, h1, text, links } = extractPage(resp.data, url);
    const hostname = new URL(url).hostname;
    data.pages[url] = { url, title, description, h1, text, hostname, crawledAt: Date.now(), wordCount: text.split(/\s+/).length };
    data.stats.crawled++;
    data.stats.indexed = Object.keys(data.pages).length;
    emit('crawled', { url, title: title || url, wordCount: data.pages[url].wordCount, linksFound: links.length, stats: { ...data.stats } });
    return links;
  } catch (err) {
    data.stats.errors++;
    emit('error', { url, message: err.message });
    return [];
  }
}

// ─── Main crawl loop ─────────────────────────────────────────────────────────
async function startCrawl() {
  if (crawling) return { ok: false, message: 'Already crawling' };
  crawling = true; shouldStop = false;
  emit('started', { message: 'Crawl started' });
  let count = 0;
  while (count < MAX_PAGES_PER_SESSION && !shouldStop) {
    const data = db.read();
    const visitedSet = new Set(data.visited);
    const nextUrl = data.queue.find(u => !visitedSet.has(u));
    if (!nextUrl) break;
    db.update(d => { d.visited.push(nextUrl); d.queue = d.queue.filter(u => u !== nextUrl); d.stats.queued = d.queue.length; });
    const links = await crawlOne(nextUrl, data);
    db.write(data);
    db.update(d => {
      const seen = new Set([...d.visited, ...d.queue]);
      const fresh = links.filter(l => !seen.has(l));
      d.queue.push(...fresh);
      if (d.queue.length > 5000) d.queue = d.queue.slice(0, 5000);
      d.stats.queued = d.queue.length;
    });
    count++;
    await new Promise(r => setTimeout(r, CRAWL_DELAY_MS));
  }
  crawling = false;
  const finalData = db.read();
  emit('finished', { message: shouldStop ? 'Crawl stopped by user' : 'Crawl complete', stats: finalData.stats });
  return { ok: true };
}

function stopCrawl()  { shouldStop = true; return { ok: true, message: 'Stop signal sent' }; }
function isCrawling() { return crawling; }

function addSeeds(urls) {
  db.update(data => {
    const seen = new Set([...data.visited, ...data.queue]);
    const fresh = urls.filter(u => { try { new URL(u); return !seen.has(u); } catch { return false; } });
    data.seeds.push(...fresh);
    data.queue.push(...fresh);
    data.stats.queued = data.queue.length;
  });
  return { added: urls.length };
}

function clearIndex() {
  db.write({ pages: {}, queue: [], visited: [], seeds: [], stats: { crawled: 0, indexed: 0, queued: 0, errors: 0 } });
  robotsCache.clear();
  return { ok: true };
}

function getStats() {
  const data = db.read();
  return {
    ...data.stats, crawling,
    seeds: data.seeds.slice(0, 20),
    recentPages: Object.values(data.pages).sort((a, b) => b.crawledAt - a.crawledAt).slice(0, 10)
      .map(p => ({ url: p.url, title: p.title, wordCount: p.wordCount, crawledAt: p.crawledAt })),
  };
}

module.exports = { startCrawl, stopCrawl, isCrawling, addSeeds, clearIndex, getStats, emitter };

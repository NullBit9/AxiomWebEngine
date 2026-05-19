const axios   = require('axios');
const cheerio = require('cheerio');

// ─── HTTP helper ──────────────────────────────────────────────────────────────
const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
];
let uaIdx = 0;
function ua() { return UAS[uaIdx++ % UAS.length]; }

async function get(url, params = {}, extraHeaders = {}) {
  return axios.get(url, {
    params,
    timeout: 9000,
    headers: {
      'User-Agent': ua(),
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Cache-Control': 'no-cache',
      'DNT': '1',
      ...extraHeaders,
    },
    maxRedirects: 5,
  });
}

function favicon(hostname) {
  return `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`;
}

function safeHostname(url) {
  try { return new URL(url).hostname; } catch { return url; }
}

// ─── DuckDuckGo HTML scraper ──────────────────────────────────────────────────
async function scrapeDDG({ query, page }) {
  const results = [];
  try {
    const resp = await get('https://html.duckduckgo.com/html/', {
      q: query,
      s: (page - 1) * 10,
      dc: (page - 1) * 10,
      v: 'l',
      o: 'json',
      api: 'd.js',
    }, { Referer: 'https://html.duckduckgo.com/' });

    const $ = cheerio.load(resp.data);

    $('.result__body, .web-result').each((_, el) => {
      const titleEl   = $(el).find('.result__title a, .result__a').first();
      const snippetEl = $(el).find('.result__snippet').first();
      const urlEl     = $(el).find('.result__url').first();

      const title = titleEl.text().trim();
      let href    = titleEl.attr('href') || '';

      // DDG wraps URLs in a redirect — extract real URL
      try {
        const u = new URL('https://duckduckgo.com' + href);
        href = u.searchParams.get('uddg') || href;
        href = decodeURIComponent(href);
      } catch {}

      const description = snippetEl.text().trim();
      const displayUrl  = urlEl.text().trim();

      if (!title || !href || !href.startsWith('http')) return;

      const hostname = safeHostname(href);
      results.push({
        title, url: href,
        description, display_url: displayUrl || hostname,
        hostname, favicon: favicon(hostname), source: 'ddg',
      });
    });
  } catch (e) {
    console.warn('[DDG]', e.message);
  }
  return results;
}

// ─── Bing HTML scraper ────────────────────────────────────────────────────────
async function scrapeBing({ query, page }) {
  const results = [];
  try {
    const resp = await get('https://www.bing.com/search', {
      q: query,
      first: (page - 1) * 10 + 1,
      FORM: 'PERE',
    }, { Referer: 'https://www.bing.com/' });

    const $ = cheerio.load(resp.data);

    $('#b_results .b_algo').each((_, el) => {
      const titleEl   = $(el).find('h2 a').first();
      const snippetEl = $(el).find('.b_caption p, .b_algoSlug').first();
      const citeEl    = $(el).find('cite').first();

      const title       = titleEl.text().trim();
      const href        = titleEl.attr('href') || '';
      const description = snippetEl.text().replace(/\s+/g, ' ').trim();
      const displayUrl  = citeEl.text().trim();

      if (!title || !href.startsWith('http')) return;

      const hostname = safeHostname(href);
      results.push({
        title, url: href,
        description, display_url: displayUrl || hostname,
        hostname, favicon: favicon(hostname), source: 'bing',
      });
    });
  } catch (e) {
    console.warn('[Bing]', e.message);
  }
  return results;
}

// ─── Mojeek (independent index, privacy-focused) ────────────────────────────
async function scrapeMojeek({ query, page }) {
  const results = [];
  try {
    const resp = await get('https://www.mojeek.com/search', {
      q: query,
      s: (page - 1) * 10,
    });

    const $ = cheerio.load(resp.data);

    $('ul.results-standard li').each((_, el) => {
      const titleEl = $(el).find('a.title, h2 a').first();
      const descEl  = $(el).find('p.s').first();
      const title   = titleEl.text().trim();
      const href    = titleEl.attr('href') || '';
      if (!title || !href.startsWith('http')) return;
      const hostname = safeHostname(href);
      results.push({
        title, url: href,
        description: descEl.text().trim(), display_url: hostname,
        hostname, favicon: favicon(hostname), source: 'mojeek',
      });
    });
  } catch (e) {
    console.warn('[Mojeek]', e.message);
  }
  return results;
}

// ─── DDG Instant Answers ─────────────────────────────────────────────────────
async function ddgInstant(query) {
  try {
    const resp = await get('https://api.duckduckgo.com/', {
      q: query, format: 'json', no_redirect: 1, no_html: 1, skip_disambig: 1,
    });
    const d = resp.data;
    if (d.AbstractText) {
      return {
        title: d.Heading,
        description: d.AbstractText,
        url: d.AbstractURL,
        thumbnail: d.Image
          ? (d.Image.startsWith('http') ? d.Image : 'https://duckduckgo.com' + d.Image)
          : null,
      };
    }
  } catch {}
  return null;
}

// ─── Suggestions ─────────────────────────────────────────────────────────────
async function suggest(query) {
  try {
    const resp = await get('https://ac.duckduckgo.com/ac/', { q: query, type: 'list' });
    return Array.isArray(resp.data) ? (resp.data[1] || []) : [];
  } catch {
    return [];
  }
}

// ─── News: Bing News + Google News RSS ───────────────────────────────────────
async function scrapeNews({ query, page }) {
  const results = [];

  await Promise.allSettled([
    // Bing News HTML
    (async () => {
      try {
        const resp = await get('https://www.bing.com/news/search', {
          q: query, first: (page - 1) * 10 + 1, FORM: 'NSBABR',
        });
        const $ = cheerio.load(resp.data);
        $('.news-card, .newsitem').each((_, el) => {
          const titleEl  = $(el).find('a.title, [class*="title"] a').first();
          const descEl   = $(el).find('[class*="snippet"], [class*="abstract"]').first();
          const sourceEl = $(el).find('[class*="source"]').first();
          const timeEl   = $(el).find('time').first();
          const imgEl    = $(el).find('img').first();
          const title    = titleEl.text().trim();
          const href     = titleEl.attr('href') || '';
          if (!title || !href.startsWith('http')) return;
          results.push({
            title, url: href,
            description: descEl.text().trim(),
            source: sourceEl.text().trim() || safeHostname(href),
            age: timeEl.attr('datetime') || timeEl.text().trim() || '',
            thumbnail: imgEl.attr('src') || imgEl.attr('data-src') || null,
          });
        });
      } catch (e) { console.warn('[Bing News]', e.message); }
    })(),

    // Google News RSS
    (async () => {
      try {
        const resp = await get('https://news.google.com/rss/search', {
          q: query, hl: 'en-US', gl: 'US', ceid: 'US:en',
        });
        const $ = cheerio.load(resp.data, { xmlMode: true });
        $('item').each((_, el) => {
          const title   = $(el).find('title').text().trim();
          let href      = $(el).find('link').text().trim();
          const desc    = $(el).find('description').text().replace(/<[^>]+>/g, '').trim().slice(0, 220);
          const pubDate = $(el).find('pubDate').text().trim();
          const source  = $(el).find('source').text().trim();
          if (!title || !href) return;
          if (!href.startsWith('http')) href = 'https://news.google.com' + href;
          results.push({
            title, url: href,
            description: desc,
            source: source || safeHostname(href),
            age: pubDate, thumbnail: null,
          });
        });
      } catch (e) { console.warn('[Google News RSS]', e.message); }
    })(),
  ]);

  // Deduplicate by hostname+title
  const seen = new Set();
  const deduped = results.filter(r => {
    const key = safeHostname(r.url) + r.title.slice(0, 40);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { type: 'news', query, page, results: deduped.slice(0, 15) };
}

// ─── Images: Bing Images HTML ─────────────────────────────────────────────────
async function scrapeImages({ query, page }) {
  const results = [];
  try {
    const resp = await get('https://www.bing.com/images/search', {
      q: query,
      first: (page - 1) * 28 + 1,
      FORM: 'HDRSC2',
    });
    const $ = cheerio.load(resp.data);
    $('a.iusc, .imgpt').each((_, el) => {
      try {
        const m = $(el).attr('m') || $(el).find('[m]').attr('m');
        if (m) {
          const meta = JSON.parse(m);
          if (!meta.murl) return;
          results.push({
            title: meta.t || '',
            url: meta.purl || meta.pu || meta.murl,
            thumbnail: meta.murl,
            source: safeHostname(meta.purl || ''),
          });
          return;
        }
        // fallback
        const img  = $(el).find('img').first();
        const href = $(el).attr('href') || $(el).find('a[href]').attr('href') || '';
        const src  = img.attr('src') || img.attr('data-src') || '';
        if (!src) return;
        results.push({
          title: img.attr('alt') || '',
          url: href.startsWith('http') ? href : src,
          thumbnail: src,
          source: safeHostname(href || src),
        });
      } catch {}
    });
  } catch (e) {
    console.warn('[Bing Images]', e.message);
  }
  return { type: 'images', query, page, results: results.filter(r => r.thumbnail).slice(0, 24) };
}

// ─── MERGE & RANK ─────────────────────────────────────────────────────────────
// Score by: appearing in multiple sources (big bonus), position rank, quality signals
function mergeAndRank(batches, query) {
  const map = new Map();

  batches.forEach((batch, batchIdx) => {
    // Weight: DDG first (usually highest quality), then Bing, Mojeek
    const batchWeight = [1.3, 1.1, 1.0, 1.0][batchIdx] || 1.0;

    batch.forEach((r, posIdx) => {
      if (!r?.url || !r?.title) return;

      let normUrl;
      try {
        const u = new URL(r.url);
        normUrl = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '');
      } catch { normUrl = r.url; }

      const posScore = Math.max(0, 10 - posIdx) * batchWeight;

      if (map.has(normUrl)) {
        const existing = map.get(normUrl);
        existing.score += posScore + 9; // big multi-source bonus
        existing.sourceCount++;
        if ((r.description || '').length > (existing.description || '').length) {
          existing.description = r.description;
        }
      } else {
        let score = posScore;
        if ((r.description || '').length > 40) score += 2;
        if (r.title.length > 10 && r.title.length < 120) score += 1;
        map.set(normUrl, { ...r, score, sourceCount: 1 });
      }
    });
  });

  // Boost on query keyword match in title/url
  const qWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 3);
  for (const [, r] of map) {
    const text = (r.title + ' ' + r.url).toLowerCase();
    qWords.forEach(w => { if (text.includes(w)) r.score += 1.5; });
  }

  return [...map.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ score, sourceCount, source, hostname, ...r }) => r);
}

// ─── Main entry point ─────────────────────────────────────────────────────────
async function search({ query, type, page }) {
  page = page || 1;

  if (type === 'news')   return scrapeNews({ query, page });
  if (type === 'images') return scrapeImages({ query, page });

  const { correctQuery, getSimilarQueries } = require('./spellcheck');

  // Web: run all scrapers in parallel
  const [ddg, bing, mojeek, instant] = await Promise.allSettled([
    scrapeDDG({ query, page }),
    scrapeBing({ query, page }),
    scrapeMojeek({ query, page }),
    ddgInstant(query),
  ]);

  const batches = [
    ddg.status     === 'fulfilled' ? ddg.value     : [],
    bing.status    === 'fulfilled' ? bing.value    : [],
    mojeek.status  === 'fulfilled' ? mojeek.value  : [],
  ];

  const results     = mergeAndRank(batches, query);
  const infobox     = instant.status === 'fulfilled' ? instant.value : null;
  const sourceCount = batches.filter(b => b.length > 0).length;

  // Spell correction + similar queries (only on page 1)
  const typoResult  = page === 1 ? correctQuery(query) : null;
  const similar     = page === 1 ? getSimilarQueries(query) : [];

  // Merge in locally-indexed results (top 3, interleaved at positions 0, 3, 6)
  const indexed = searchIndex(query, 3);
  const merged  = [...results];
  indexed.forEach((r, i) => {
    const pos = Math.min(i * 3, merged.length);
    merged.splice(pos, 0, r);
  });

  return {
    type: 'web', query, page,
    totalResults: null, sourceCount, infobox,
    results: merged,
    typo: typoResult,
    similar,
  };
}

// ─── Spellcheck + similar queries ────────────────────────────────────────────
const { correctQuery, getSimilarQueries } = require('./spellcheck');
const { searchIndex } = require('./ranker');
search.correctQuery      = correctQuery;
search.getSimilarQueries = getSimilarQueries;
search.suggest           = suggest;
module.exports = search;

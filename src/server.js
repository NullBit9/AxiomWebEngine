require('dotenv').config();
const express   = require('express');
const path      = require('path');
const rateLimit = require('express-rate-limit');
const NodeCache = require('node-cache');
const search    = require('./search');
const crawler   = require('./crawler');

const app   = express();
const cache = new NodeCache({ stdTTL: parseInt(process.env.CACHE_TTL) || 300 });

// ── HTML escaping ─────────────────────────────────────────────────────────────
function h(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function timeAgo(ts) {
  const d = Date.now() - ts;
  if (d < 60000)   return Math.floor(d/1000)+'s ago';
  if (d < 3600000) return Math.floor(d/60000)+'m ago';
  return Math.floor(d/3600000)+'h ago';
}

// ── Pure HTML renderer ────────────────────────────────────────────────────────
function renderHTML({ q, type, page, results, error }) {
  const isHome    = !q;
  const items     = results?.results || [];
  const totalPgs  = 10;
  const types     = ['web','images','news'];

  const CSS = `
    *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
    :root{
      --bg:#131312;--bg2:#1e1e1c;--bg3:#262624;
      --text:#e8e8e4;--text2:#999993;--text3:#666661;
      --border:rgba(255,255,255,0.08);--border2:rgba(255,255,255,0.14);
      --green:#1D9E75;--blue:#5b9fd4;--url:#4ec9a0;
    }
    @media(prefers-color-scheme:light){
      :root{
        --bg:#fff;--bg2:#f5f5f3;--bg3:#ebebea;
        --text:#1a1a18;--text2:#5a5a57;--text3:#9a9a97;
        --border:rgba(0,0,0,0.09);--border2:rgba(0,0,0,0.16);
        --blue:#185FA5;--url:#0F6E56;
      }
    }
    html,body{min-height:100%;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.5}
    a{color:inherit;text-decoration:none}

    /* ── HOME ── */
    .home{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;padding:40px 24px}
    .logo{font-family:'Courier New',monospace;font-size:52px;font-weight:700;letter-spacing:-1px;margin-bottom:6px}
    .logo .g{color:var(--green)}
    .logo .gap{margin-right:6px}
    .tagline{font-size:12px;color:var(--text3);letter-spacing:2px;text-transform:uppercase;margin-bottom:40px}

    /* ── SEARCH FORM ── */
    .search-form{display:flex;width:100%;max-width:560px;gap:0}
    .search-input{flex:1;height:48px;padding:0 16px;font-size:15px;background:var(--bg2);border:1.5px solid var(--border2);border-right:none;border-radius:4px 0 0 4px;color:var(--text);outline:none}
    .search-input:focus{border-color:var(--green)}
    .search-btn{width:48px;height:48px;background:var(--green);border:none;border-radius:0 4px 4px 0;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}
    .search-btn:hover{opacity:.85}
    .search-btn svg{stroke:white}

    /* ── TYPE TABS ── */
    .type-tabs{display:flex;gap:0;margin-bottom:0}
    .type-tab{padding:4px 14px;font-size:13px;color:var(--text3);border-bottom:2px solid transparent;cursor:pointer}
    .type-tab:hover{color:var(--text)}
    .type-tab.active{color:var(--green);border-bottom-color:var(--green);font-weight:500}
    .home-tabs{display:flex;gap:20px;margin-bottom:24px}
    .home-tab{font-size:13px;color:var(--text3);padding:3px 0;border-bottom:1.5px solid transparent;cursor:pointer}
    .home-tab:hover{color:var(--text)}
    .home-tab.active{color:var(--green);border-bottom-color:var(--green)}

    /* ── TOP BAR ── */
    .topbar{display:flex;align-items:center;gap:14px;padding:12px 20px;border-bottom:0.5px solid var(--border);position:sticky;top:0;background:var(--bg);z-index:10}
    .top-logo{font-family:'Courier New',monospace;font-size:18px;font-weight:700;letter-spacing:-0.5px;flex-shrink:0}
    .top-logo .g{color:var(--green)}
    .top-logo .gap{margin-right:3px}
    .top-form{display:flex;flex:1;max-width:520px}
    .top-input{flex:1;height:38px;padding:0 12px;font-size:14px;background:var(--bg2);border:0.5px solid var(--border2);border-right:none;border-radius:4px 0 0 4px;color:var(--text);outline:none}
    .top-input:focus{border-color:var(--green)}
    .top-btn{width:38px;height:38px;background:var(--green);border:none;border-radius:0 4px 4px 0;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}
    .top-btn:hover{opacity:.85}
    .top-btn svg{stroke:white}

    /* ── TABS BAR ── */
    .tabs-bar{display:flex;padding:0 20px;border-bottom:0.5px solid var(--border);background:var(--bg)}

    /* ── LAYOUT ── */
    .layout{max-width:860px;margin:0 auto;padding:0 20px}
    .meta{font-size:12px;color:var(--text3);padding:14px 0 8px;border-bottom:0.5px solid var(--border);margin-bottom:4px}

    /* ── WEB RESULTS ── */
    .result{padding:18px 0;border-bottom:0.5px solid var(--border)}
    .result:last-child{border-bottom:none}
    .result-site{display:flex;align-items:center;gap:6px;margin-bottom:3px}
    .result-favicon{width:14px;height:14px;border-radius:2px;object-fit:contain;vertical-align:middle}
    .result-display-url{font-size:12px;color:var(--text2)}
    .result-title{font-size:18px;font-weight:500;color:var(--blue);margin-bottom:4px;line-height:1.3}
    .result-title:hover{text-decoration:underline}
    .result-desc{font-size:14px;color:var(--text2);line-height:1.6}
    .indexed-badge{font-size:10px;padding:1px 6px;border-radius:10px;background:rgba(29,158,117,.12);color:var(--green);border:0.5px solid rgba(29,158,117,.3);margin-left:6px;vertical-align:middle}

    /* ── NEWS ── */
    .news-item{display:flex;gap:12px;padding:16px 0;border-bottom:0.5px solid var(--border)}
    .news-item:last-child{border-bottom:none}
    .news-thumb{width:80px;height:60px;object-fit:cover;border-radius:4px;background:var(--bg3);flex-shrink:0}
    .news-source{font-size:11px;color:var(--url);margin-bottom:3px}
    .news-title{font-size:15px;font-weight:500;color:var(--blue);margin-bottom:4px;line-height:1.35}
    .news-title:hover{text-decoration:underline}
    .news-desc{font-size:13px;color:var(--text2);line-height:1.5}
    .news-age{font-size:11px;color:var(--text3);margin-top:5px}

    /* ── IMAGES ── */
    .image-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;padding:16px 0}
    .image-card{border-radius:4px;overflow:hidden;border:0.5px solid var(--border);background:var(--bg3)}
    .image-card img{width:100%;height:120px;object-fit:cover;display:block}
    .image-cap{padding:5px 7px;font-size:11px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-top:0.5px solid var(--border)}

    /* ── INFOBOX ── */
    .infobox{border:0.5px solid var(--border2);border-radius:4px;padding:14px;margin:14px 0;display:flex;gap:12px}
    .infobox img{width:64px;height:64px;object-fit:cover;border-radius:4px;flex-shrink:0}
    .infobox-title{font-size:15px;font-weight:500;margin-bottom:3px}
    .infobox-desc{font-size:13px;color:var(--text2);line-height:1.6}
    .infobox-url{font-size:11px;color:var(--url);margin-top:5px}

    /* ── TYPO ── */
    .typo-box{background:var(--bg2);border:0.5px solid var(--border2);border-left:3px solid var(--green);border-radius:4px;padding:10px 14px;margin:12px 0;font-size:14px;color:var(--text2)}
    .typo-box a{color:var(--blue);font-style:italic;font-weight:500}
    .typo-box a:hover{text-decoration:underline}

    /* ── PAGINATION ── */
    .pagination{display:flex;gap:4px;justify-content:center;padding:24px 0 40px;flex-wrap:wrap}
    .page-link{min-width:34px;height:34px;padding:0 8px;font-size:13px;background:none;border:0.5px solid var(--border);border-radius:4px;color:var(--text2);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
    .page-link:hover{border-color:var(--green);color:var(--green)}
    .page-link.active{background:var(--green);border-color:var(--green);color:#fff;font-weight:500}
    .page-link.disabled{opacity:.3;pointer-events:none}

    /* ── ERROR / EMPTY ── */
    .msg{padding:40px 0;text-align:center;color:var(--text2);font-size:14px}

    @media(max-width:600px){
      .topbar{padding:10px 14px}
      .layout{padding:0 14px}
      .result-title{font-size:16px}
    }
  `;

  // ── search form helper ──────────────────────────────────────────────────────
  function typeTab(t, label, home = false) {
    const cls = home ? `home-tab${type===t?' active':''}` : `type-tab${type===t?' active':''}`;
    if (type === t) return `<span class="${cls}">${label}</span>`;
    // POST form button styled as a tab link
    return `<form method="POST" action="/html" style="display:inline">
      <input type="hidden" name="q" value="${h(q)}"/>
      <input type="hidden" name="type" value="${t}"/>
      <input type="hidden" name="page" value="1"/>
      <button type="submit" class="${cls}" style="background:none;border:none;cursor:pointer;font:inherit;padding:4px 14px">${label}</button>
    </form>`;
  }

  function pageLink(p, label, disabled = false) {
    if (disabled) return `<span class="page-link disabled">${label}</span>`;
    if (p === page) return `<span class="page-link active">${label}</span>`;
    return `<form method="POST" action="/html" style="display:inline">
      <input type="hidden" name="q" value="${h(q)}"/>
      <input type="hidden" name="type" value="${h(type)}"/>
      <input type="hidden" name="page" value="${p}"/>
      <button type="submit" class="page-link" style="background:none;border:0.5px solid var(--border);cursor:pointer;font:inherit">${label}</button>
    </form>`;
  }

  function searchForm(cls, inputCls, btnCls) {
    return `<form class="${cls}" action="/html" method="POST">
      <input type="hidden" name="type" value="${h(type)}"/>
      <input type="hidden" name="page" value="1"/>
      <input class="${inputCls}" name="q" type="text" value="${h(q)}" placeholder="What are you looking for?" autocomplete="off" spellcheck="false"/>
      <button class="${btnCls}" type="submit" aria-label="Search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
      </button>
    </form>`;
  }

  // ── HOME page ───────────────────────────────────────────────────────────────
  if (isHome) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>AxiomWeb</title>
  <link rel="icon" href="/favicon.ico"/>
  <style>${CSS}</style>
</head>
<body>
<div class="home">
  <div class="logo"><span class="gap">Axiom</span><span class="g">Web</span></div>
  <div class="tagline">The web, axiomatically</div>
  <div class="home-tabs">
    ${typeTab('web','Web',true)}
    ${typeTab('images','Images',true)}
    ${typeTab('news','News',true)}
  </div>
  ${searchForm('search-form','search-input','search-btn')}
  <div style="margin-top:20px;font-size:12px;color:var(--text3)">
    <a href="/" style="color:var(--text3)">JS version</a>
    &nbsp;·&nbsp;
    <a href="/crawler" style="color:var(--text3)">Crawler</a>
  </div>
</div>
</body>
</html>`;
  }

  // ── RESULTS page ────────────────────────────────────────────────────────────
  let body = '';

  // Typo banner
  if (results?.typo?.corrected && results.typo.corrected !== q) {
    const fix = results.typo.corrected;
    body += `<div class="typo-box">Did you mean <a href="/html?q=${encodeURIComponent(fix)}&type=${h(type)}">${h(fix)}</a>? (searching for: ${h(q)})</div>`;
  }

  // Infobox
  if (results?.infobox) {
    const ib = results.infobox;
    body += `<div class="infobox">
      ${ib.thumbnail ? `<img src="${h(ib.thumbnail)}" alt="" loading="lazy"/>` : ''}
      <div>
        <div class="infobox-title">${h(ib.title||'')}</div>
        <div class="infobox-desc">${h((ib.description||'').slice(0,280))}</div>
        ${ib.url ? `<div class="infobox-url">${h(ib.url)}</div>` : ''}
      </div>
    </div>`;
  }

  body += `<div class="meta">${items.length} results${results?.cached?' (cached)':''}</div>`;

  if (error) {
    body += `<div class="msg">Search failed: ${h(error)}</div>`;
  } else if (!items.length) {
    body += `<div class="msg">No results for <strong>${h(q)}</strong>. Try different keywords.</div>`;
  } else if (type === 'images') {
    body += `<div class="image-grid">`;
    for (const r of items) {
      body += `<a class="image-card" href="${h(r.url)}" target="_blank" rel="noopener noreferrer">
        <img src="${h(r.thumbnail||'')}" alt="${h(r.title||'')}" loading="lazy" onerror="this.style.display='none'"/>
        <div class="image-cap">${h(r.title||r.source||'')}</div>
      </a>`;
    }
    body += `</div>`;
  } else if (type === 'news') {
    for (const r of items) {
      body += `<div class="news-item">
        ${r.thumbnail ? `<img class="news-thumb" src="${h(r.thumbnail)}" alt="" loading="lazy" onerror="this.style.display='none'"/>` : ''}
        <div>
          <div class="news-source">${h(r.source||'')}</div>
          <a class="news-title" href="${h(r.url)}" target="_blank" rel="noopener noreferrer">${h(r.title||'')}</a>
          ${r.description ? `<div class="news-desc">${h(r.description.slice(0,180))}</div>` : ''}
          ${r.age ? `<div class="news-age">${h(r.age)}</div>` : ''}
        </div>
      </div>`;
    }
  } else {
    for (const r of items) {
      let display = '';
      try { display = r.display_url || new URL(r.url).hostname; } catch { display = r.url; }
      body += `<div class="result">
        <div class="result-site">
          <img class="result-favicon" src="https://www.google.com/s2/favicons?domain=${h(display)}&sz=32" alt="" loading="lazy" onerror="this.style.display='none'"/>
          <span class="result-display-url">${h(display)}</span>
          ${r.indexed ? `<span class="indexed-badge">AxiomWeb</span>` : ''}
        </div>
        <a class="result-title" href="${h(r.url)}" target="_blank" rel="noopener noreferrer">${h(r.title||r.url)}</a>
        ${r.description ? `<div class="result-desc">${h(r.description.slice(0,220))}</div>` : ''}
      </div>`;
    }
  }

  // Pagination
  const pgLinks = [];
  pgLinks.push(pageLink(page-1, '← Prev', page <= 1));
  const start = Math.max(1, page-2), end = Math.min(totalPgs, page+2);
  if (start > 1) pgLinks.push(pageLink(1,'1'), '<span class="page-link disabled">…</span>');
  for (let p = start; p <= end; p++) pgLinks.push(pageLink(p, String(p)));
  if (end < totalPgs) pgLinks.push('<span class="page-link disabled">…</span>', pageLink(totalPgs, String(totalPgs)));
  pgLinks.push(pageLink(page+1, 'Next →', page >= totalPgs));
  body += `<div class="pagination">${pgLinks.join('')}</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>${h(q)} — AxiomWeb</title>
  <link rel="icon" href="/favicon.ico"/>
  <style>${CSS}</style>
</head>
<body>
<div class="topbar">
  <a class="top-logo" href="/html"><span class="gap">Axiom</span><span class="g">Web</span></a>
  ${searchForm('top-form','top-input','top-btn')}
</div>
<div class="tabs-bar">
  ${typeTab('web','Web')}
  ${typeTab('images','Images')}
  ${typeTab('news','News')}
</div>
<div class="layout">${body}</div>
</body>
</html>`;
}

// ── /search?q= ────────────────────────────────────────────────────────────────
app.get('/search', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));
app.get('/api/search', async (req, res) => {
  const { q, type = 'web', page = '1' } = req.query;
  if (!q?.trim()) return res.status(400).json({ error: 'Query required' });
  const key = `${q}:${type}:${page}`;
  const hit = cache.get(key);
  if (hit) return res.json({ ...hit, cached: true });
  try {
    const data = await search({ query: q.trim(), type, page: parseInt(page) });
    cache.set(key, data);
    res.json(data);
  } catch (err) {
    console.error('[search]', err.message);
    res.status(500).json({ error: err.message || 'Search failed' });
  }
});

// ── /api/suggest ──────────────────────────────────────────────────────────────
app.get('/api/suggest', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.json({ suggestions: [] });
  try { res.json({ suggestions: await search.suggest(q) }); }
  catch { res.json({ suggestions: [] }); }
});

// ── Crawler API ────────────────────────────────────────────────────────────────
app.get('/api/crawler/stats',  (req, res) => res.json(crawler.getStats()));
app.post('/api/crawler/start', async (req, res) => res.json(await crawler.startCrawl()));
app.post('/api/crawler/stop',  (req, res) => res.json(crawler.stopCrawl()));
app.post('/api/crawler/clear', (req, res) => res.json(crawler.clearIndex()));

app.post('/api/crawler/seeds', (req, res) => {
  const { urls } = req.body;
  if (!Array.isArray(urls) || !urls.length) return res.status(400).json({ error: 'urls[] required' });
  res.json(crawler.addSeeds(urls));
});

// ── SSE: live crawl progress ──────────────────────────────────────────────────
app.get('/api/crawler/stream', (req, res) => {
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: 'stats', ...crawler.getStats() })}\n\n`);
  const handler = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
  crawler.emitter.on('progress', handler);
  const hb = setInterval(() => res.write(': heartbeat\n\n'), 20000);
  req.on('close', () => { crawler.emitter.off('progress', handler); clearInterval(hb); });
});

// ── Crawler admin UI ──────────────────────────────────────────────────────────
app.get('/crawler', (req, res) => res.sendFile(path.join(__dirname, '../public/crawler.html')));

// ── /html — pure server-rendered no-JS search ─────────────────────────────────
async function handleHtml(req, res) {
  const src  = req.method === 'POST' ? req.body : req.query;
  const q    = (src.q    || '').trim();
  const type = src.type  || 'web';
  const page = parseInt(src.page) || 1;
  let results = null, error = null;

  if (q) {
    const key = `html:${q}:${type}:${page}`;
    const hit = cache.get(key);
    if (hit) {
      results = hit;
    } else {
      try {
        results = await search({ query: q, type, page });
        cache.set(key, results);
      } catch (err) {
        error = err.message;
      }
    }
  }

  res.send(renderHTML({ q, type, page, results, error }));
}

app.get('/html', handleHtml);
app.get('/html/index.html', handleHtml);
app.post('/html', express.urlencoded({ extended: false }), handleHtml);
app.post('/html/index.html', express.urlencoded({ extended: false }), handleHtml);

// ── Root ──────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  AxiomWeb       → http://localhost:${PORT}`);
  console.log(`  Crawler admin  → http://localhost:${PORT}/crawler`);
  console.log(`  Engines        → DDG · Bing · Mojeek + local index\n`);
});

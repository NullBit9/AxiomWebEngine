const db = require('./db');

// ─── Tokenise ─────────────────────────────────────────────────────────────────
const STOP = new Set(['a','an','the','is','are','was','were','be','been','has','have',
  'had','do','does','did','will','would','could','should','may','might','for','of',
  'in','on','at','by','to','up','out','off','from','into','with','about','after',
  'before','through','without','between','and','but','or','not','this','that','it',
  'its','we','you','he','she','they','i','me','my','your','our','their','what','which',
  'who','when','where','how','if','then','than','so','as','just','also','more','some']);

function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP.has(w));
}

// ─── TF score for a single document ──────────────────────────────────────────
function tf(tokens, term) {
  const count = tokens.filter(t => t === term).length;
  return count / (tokens.length || 1);
}

// ─── IDF across corpus (simplified — computed on the fly) ─────────────────────
function idf(pages, term) {
  const N = Object.keys(pages).length || 1;
  const df = Object.values(pages).filter(p => {
    const tokens = tokenize(p.title + ' ' + p.description + ' ' + p.text);
    return tokens.includes(term);
  }).length;
  return Math.log((N + 1) / (df + 1)) + 1; // smoothed
}

// ─── Score a page against a query ────────────────────────────────────────────
function scorePage(page, queryTerms, idfCache) {
  const titleTokens = tokenize(page.title + ' ' + page.h1);
  const descTokens  = tokenize(page.description);
  const bodyTokens  = tokenize(page.text);
  const allTokens   = [...titleTokens, ...descTokens, ...bodyTokens];

  let score = 0;
  for (const term of queryTerms) {
    const idfScore = idfCache[term] || 1;

    // TF-IDF with field weighting: title > description > body
    score += tf(titleTokens, term) * idfScore * 4.0;
    score += tf(descTokens,  term) * idfScore * 2.0;
    score += tf(bodyTokens,  term) * idfScore * 1.0;

    // Exact phrase bonus in title
    if ((page.title || '').toLowerCase().includes(term)) score += 1.5;
    if ((page.description || '').toLowerCase().includes(term)) score += 0.5;
  }

  // Freshness: slight recency boost
  const ageHours = (Date.now() - (page.crawledAt || 0)) / 3_600_000;
  score *= (1 + Math.max(0, 1 - ageHours / (24 * 30))); // fades over 30 days

  // Content quality: reward pages with real content
  if (page.wordCount > 200) score *= 1.1;
  if (page.wordCount > 800) score *= 1.1;

  return score;
}

// ─── Main: search the local index ────────────────────────────────────────────
function searchIndex(query, limit = 5) {
  const data = db.read();
  const pages = data.pages;

  if (!Object.keys(pages).length) return [];

  const queryTerms = [...new Set(tokenize(query))];
  if (!queryTerms.length) return [];

  // Pre-compute IDF for each query term (expensive but small corpus)
  const idfCache = {};
  for (const term of queryTerms) {
    idfCache[term] = idf(pages, term);
  }

  const scored = Object.values(pages)
    .map(page => ({ page, score: scorePage(page, queryTerms, idfCache) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ page }) => ({
    title:       page.title || page.url,
    url:         page.url,
    description: page.description || page.text.slice(0, 200),
    display_url: page.hostname,
    favicon:     `https://www.google.com/s2/favicons?domain=${page.hostname}&sz=32`,
    source:      'index',
    indexed:     true,
  }));
}

module.exports = { searchIndex };

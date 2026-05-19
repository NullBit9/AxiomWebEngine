const natural = require('natural');

// ─── Common English word corpus (top ~5000 words + tech/web terms) ────────────
// We build a lightweight corpus from common words. For production you'd load
// a full dictionary file, but this covers the vast majority of search queries.
const COMMON_WORDS = `
the be to of and a in that have it for not on with he as you do at
this but his by from they we say her she or an will my one all would
there their what so up out if about who get which go me when make can like
time no just him know take people into year your good some could them see other
than then now look only come its over think also back after use two how our work
first well way even new want because any these give day most us great between
need large often hand high place hold today become next where much before
through long great few also down open example still though free look never again
come give most tell very have after great play small end put home read hand
port large spell add even land here must big high such follow act why ask
men change went light kind off need house picture try us again animal point
mother world near build self earth father head stand own page should country
found answer school grow study still learn plant cover food sun four between state
keep eye never last let thought city tree cross farm hard start might story saw
far sea draw left late run don't while press close night real life few north
open seem together next white children begin got walk example ease paper group
always music those both mark book letter until mile river car feet care second
enough plain girl usual young ready above ever red list though feel talk bird
soon body dog family direct pose leave song measure door product black short
numeral class wind question happen complete ship area half rock order fire south
problem piece told knew pass since top whole king space heard best hour better
true during hundred five remember step early hold west ground interest reach
fast verb sing listen six table travel less morning ten simple several vowel
toward war lay against pattern slow center love person money serve appear road
map rain rule govern pull cold notice voice unit power town fine drive exist
tell common gold possible plane stead dry wonder laugh thousands ago ran check
game shape equate hot miss brought heat snow tire bring yes distant fill east
paint language among grand ball yet wave drop heart am present heavy dance engine
position arm wide sail material size vary settle describe peak provide
search google bing web internet browser site url http https www com org
javascript python code html css node npm install error function class
react angular vue typescript api rest json server client database sql
github gitlab repository commit push pull request issue branch merge
linux windows mac ubuntu debian docker kubernetes cloud aws azure gcp
youtube twitter facebook instagram reddit discord slack github email
download upload install setup config settings enable disable update
`.trim().split(/\s+/).filter(Boolean);

// Deduplicate
const CORPUS = [...new Set(COMMON_WORDS)];

// Build natural Spellcheck instance
const spellcheck = new natural.Spellcheck(CORPUS);

// ─── Levenshtein distance helper ─────────────────────────────────────────────
function levenshtein(a, b) {
  return natural.LevenshteinDistance(a.toLowerCase(), b.toLowerCase());
}

// ─── Correct a single word ───────────────────────────────────────────────────
function correctWord(word) {
  const lower = word.toLowerCase();
  // Skip: short words, numbers, URLs, camelCase/PascalCase tech terms
  if (lower.length <= 2) return null;
  if (/\d/.test(word)) return null;
  if (/[A-Z]/.test(word.slice(1))) return null; // camelCase
  if (spellcheck.isCorrect(lower)) return null;

  const candidates = spellcheck.getCorrections(lower, 2); // max edit distance 2
  if (!candidates.length) return null;

  // Pick best candidate by edit distance, preferring shorter edits
  const best = candidates
    .map(c => ({ word: c, dist: levenshtein(lower, c) }))
    .sort((a, b) => a.dist - b.dist)[0];

  // Only suggest if very close (edit distance ≤ 2)
  if (best.dist <= 2 && best.word !== lower) return best.word;
  return null;
}

// ─── Correct a full query ─────────────────────────────────────────────────────
// Returns { corrected: string, corrections: [{original, fixed}] } or null
function correctQuery(query) {
  const words = query.trim().split(/\s+/);
  const corrections = [];

  const correctedWords = words.map(word => {
    // Strip punctuation for checking but preserve original
    const stripped = word.replace(/[^a-zA-Z']/g, '');
    if (!stripped) return word;
    const fix = correctWord(stripped);
    if (fix && fix !== stripped.toLowerCase()) {
      corrections.push({ original: stripped, fixed: fix });
      return word.replace(stripped, fix);
    }
    return word;
  });

  if (!corrections.length) return null;

  return {
    corrected: correctedWords.join(' '),
    corrections,
  };
}

// ─── Generate similar/related search queries ─────────────────────────────────
function getSimilarQueries(query) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(w => w.length > 2);
  const similar = new Set();

  // Strategy 1: Synonym/related expansions for common patterns
  const expansions = {
    'how to': ['tutorial', 'guide', 'example', 'steps'],
    'what is': ['definition', 'meaning', 'explained', 'overview'],
    'best': ['top', 'recommended', 'popular', 'alternatives'],
    'fix': ['solve', 'troubleshoot', 'repair', 'debug'],
    'error': ['fix', 'solution', 'troubleshoot', 'resolve'],
    'install': ['setup', 'configure', 'download', 'getting started'],
    'vs': ['comparison', 'difference', 'alternative'],
    'free': ['open source', 'alternatives', 'no cost'],
    'download': ['install', 'get', 'setup'],
    'review': ['comparison', 'pros cons', 'rating'],
    'example': ['tutorial', 'demo', 'sample', 'guide'],
    'python': ['javascript', 'node.js', 'typescript'],
    'javascript': ['typescript', 'python', 'node.js'],
    'react': ['vue', 'angular', 'svelte', 'next.js'],
    'github': ['gitlab', 'bitbucket', 'repository'],
  };

  // Strategy 2: Add/remove/swap words
  const stopWords = new Set(['a','an','the','is','are','was','were','be','been','has','have','had','do','does','did','will','would','could','should','may','might','shall','can','need','dare','ought','used','for','of','in','on','at','by','to','up','out','off','over','from','into','with','about','after','before','through','during','without','between']);

  // Variant 1: query + "tutorial"
  if (!query.includes('tutorial') && !query.includes('guide') && words.length <= 3) {
    similar.add(query + ' tutorial');
    similar.add(query + ' guide');
  }

  // Variant 2: query + "examples"
  if (!query.includes('example') && words.length <= 3) {
    similar.add(query + ' examples');
  }

  // Variant 3: Remove stop words to make more specific
  const noStop = words.filter(w => !stopWords.has(w));
  if (noStop.length < words.length && noStop.length >= 1) {
    similar.add(noStop.join(' '));
  }

  // Variant 4: "how to" prefixing
  if (!query.toLowerCase().startsWith('how to') && words.length <= 3) {
    similar.add('how to ' + query);
  }

  // Variant 5: Apply known expansions
  for (const [trigger, options] of Object.entries(expansions)) {
    if (query.toLowerCase().includes(trigger)) {
      options.slice(0, 2).forEach(opt => {
        const variant = query.toLowerCase().replace(trigger, opt);
        if (variant !== query.toLowerCase()) similar.add(variant);
      });
    }
  }

  // Variant 6: "best X" / "top X" variants
  if (!query.toLowerCase().startsWith('best ') && !query.toLowerCase().startsWith('top ')) {
    similar.add('best ' + query);
  }

  // Filter: remove duplicates of original, keep max 6, ensure they differ enough
  return [...similar]
    .filter(s => s.toLowerCase() !== query.toLowerCase())
    .filter(s => s.trim().length > 2)
    .slice(0, 6);
}

module.exports = { correctQuery, getSimilarQueries, correctWord };

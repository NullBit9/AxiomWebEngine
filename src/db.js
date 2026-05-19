const fs   = require('fs');
const path = require('path');

const DB_DIR  = path.join(__dirname, '../data');
const DB_FILE = path.join(DB_DIR, 'index.json');

function ensureDb() {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({
      pages: {},          // url → PageRecord
      queue: [],          // urls to crawl
      visited: [],        // already crawled urls
      seeds: [],          // original seed urls
      stats: { crawled: 0, indexed: 0, queued: 0, errors: 0 }
    }, null, 2));
  }
}

function read() {
  ensureDb();
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { pages: {}, queue: [], visited: [], seeds: [], stats: { crawled: 0, indexed: 0, queued: 0, errors: 0 } };
  }
}

function write(data) {
  ensureDb();
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// Atomic update helper
function update(fn) {
  const data = read();
  fn(data);
  write(data);
  return data;
}

module.exports = { read, write, update };

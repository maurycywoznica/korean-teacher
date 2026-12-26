// Lokalna „baza”: pliki JSON w db/ (cały katalog jest w .gitignore).
//  progress.json  — liczniki fiszek (stary format, zostaje bez zmian)
//  attempts.jsonl — KAŻDA odpowiedź w ćwiczeniach (dopisywane linia po linii)
//  history.json   — sesje, podpowiedzi „Na teraz”, przeglądy MiMo, propozycje, zmiany ustawień
//  settings.json  — klucz MiMo i ustawienia (chmod 600)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DB_DIR = process.env.KT_DB_DIR || path.join(ROOT, 'db'); // KT_DB_DIR = osobna baza do testów
const FILES = {
  progress: path.join(DB_DIR, 'progress.json'),
  attempts: path.join(DB_DIR, 'attempts.jsonl'),
  history: path.join(DB_DIR, 'history.json'),
  settings: path.join(DB_DIR, 'settings.json'),
};

function ensureDir() {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return typeof fallback === 'function' ? fallback() : fallback;
  }
}

function writeJson(file, data, mode) {
  ensureDir();
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
  if (mode) fs.chmodSync(file, mode);
}

// ---------- progress (fiszki) ----------
function loadProgress() {
  const db = readJson(FILES.progress, () => ({ items: {} }));
  if (!db.items) db.items = {};
  return db;
}
function saveProgress(db) {
  writeJson(FILES.progress, db);
}

// ---------- attempts ----------
let attemptsCache = null;
function loadAttempts() {
  if (attemptsCache) return attemptsCache;
  attemptsCache = [];
  if (fs.existsSync(FILES.attempts)) {
    for (const line of fs.readFileSync(FILES.attempts, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        attemptsCache.push(JSON.parse(line));
      } catch {
        /* uszkodzona linia — pomijamy */
      }
    }
  }
  return attemptsCache;
}
function appendAttempt(a) {
  ensureDir();
  loadAttempts().push(a);
  fs.appendFileSync(FILES.attempts, JSON.stringify(a) + '\n');
}

// ---------- history ----------
function emptyHistory() {
  return { version: 1, sessions: [], suggestions: [], reviews: [], proposals: [], tuning_log: [], legacy_sittings: [], legacy_progress: {} };
}
let historyCache = null;
function loadHistory() {
  if (historyCache) return historyCache;
  if (!fs.existsSync(FILES.history)) {
    historyCache = emptyHistory();
    const progress = loadProgress();
    historyCache.legacy_sittings = reconstructLegacySittings(progress);
    // migawka liczników sprzed logowania odpowiedzi — punkt startowy dla modelu pamięci
    historyCache.legacy_progress = JSON.parse(JSON.stringify(progress.items || {}));
    historyCache.migrated_at = Date.now();
    saveHistory(historyCache);
    return historyCache;
  }
  historyCache = { ...emptyHistory(), ...readJson(FILES.history, emptyHistory) };
  return historyCache;
}
function saveHistory(h = historyCache) {
  historyCache = h;
  writeJson(FILES.history, h);
}

// Przed tą wersją aplikacja nie zapisywała sesji — odtwarzamy je z czasów
// ostatniej odpowiedzi na każdą kartę (dolne oszacowanie, oznaczone jako reconstructed).
function reconstructLegacySittings(progress) {
  const marks = Object.entries(progress.items || {})
    .filter(([, e]) => e && e.last_action_at)
    .map(([key, e]) => ({ ts: e.last_action_at, deck: key.split(':')[0] }))
    .sort((a, b) => a.ts - b.ts);
  const out = [];
  const GAP = 40 * 60 * 1000;
  for (const m of marks) {
    const cur = out[out.length - 1];
    if (cur && m.ts - cur.end <= GAP) {
      cur.end = m.ts;
      cur.items_touched += 1;
      cur.decks[m.deck] = (cur.decks[m.deck] || 0) + 1;
    } else {
      out.push({ start: m.ts, end: m.ts, items_touched: 1, decks: { [m.deck]: 1 }, reconstructed: true });
    }
  }
  return out;
}

// ---------- settings ----------
function loadSettings() {
  return readJson(FILES.settings, () => ({}));
}
function saveSettings(s) {
  writeJson(FILES.settings, s, 0o600);
}

// ---------- reset (z kopią zapasową) ----------
function resetAll() {
  ensureDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(DB_DIR, `backup-${stamp}`);
  fs.mkdirSync(backup, { recursive: true });
  for (const key of ['progress', 'attempts', 'history']) {
    if (fs.existsSync(FILES[key])) fs.copyFileSync(FILES[key], path.join(backup, path.basename(FILES[key])));
  }
  saveProgress({ items: {} });
  fs.writeFileSync(FILES.attempts, '');
  attemptsCache = [];
  const h = emptyHistory();
  h.migrated_at = Date.now();
  saveHistory(h);
  return backup;
}

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  FILES, DB_DIR,
  loadProgress, saveProgress,
  loadAttempts, appendAttempt,
  loadHistory, saveHistory,
  loadSettings, saveSettings,
  resetAll, newId,
};

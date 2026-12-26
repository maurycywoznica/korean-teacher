// Talie (fiszki) + stan pamięci każdej karty / umiejętności liczony z historii odpowiedzi.

const fs = require('fs');
const path = require('path');
const store = require('./store');
const M = require('./model');
const H = require('./hangul');

const DATA_DIR = path.join(__dirname, '..', 'data');

const DECKS = {
  samogloski: 'samogloski.json',
  spolgloski: 'spolgloski.json',
  polaczenia: 'polaczenia.json',
  slowa: 'slowa.json',
  frazy: 'frazy.json',
  zdania: 'zdania.json',
  gramatyka: 'gramatyka.json',
};
const FLASH_DECKS = ['samogloski', 'spolgloski', 'polaczenia', 'slowa', 'frazy', 'zdania'];
const MODULE_LABELS = {
  samogloski: 'Samogłoski',
  spolgloski: 'Spółgłoski',
  polaczenia: 'Połączenia',
  slowa: 'Słówka',
  frazy: 'Zwroty',
  zdania: 'Zdania ze słuchu',
  gramatyka: 'Gramatyka',
  batchim: 'Batchim',
  powtorka: 'Sprawdzian pamięci',
  naprawa: 'Nadrabiam słabości',
};

// Prywatne materiały (np. z kursu) leżą w data/private/<ten sam plik>.json — poza gitem — i dokładają się do danych aplikacji:
// listy są doklejane na końcu, obiekty uzupełniane o nowe klucze.
const PRIVATE_DIR = process.env.KT_PRIVATE_DIR || path.join(DATA_DIR, 'private');
function merge(base, extra) {
  if (Array.isArray(base)) return [...base, ...extra];
  if (base && typeof base === 'object') {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra)) out[k] = k in base ? merge(base[k], v) : v;
    return out;
  }
  return extra;
}

const cache = new Map();
function readDataFile(file) {
  const files = [path.join(DATA_DIR, file), path.join(PRIVATE_DIR, file)].filter((f) => fs.existsSync(f));
  const stamp = files.map((f) => fs.statSync(f).mtimeMs).join('|');
  const hit = cache.get(file);
  if (hit && hit.stamp === stamp) return hit.data;
  const data = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).reduce(merge);
  cache.set(file, { stamp, data });
  return data;
}

function loadDeck(name) {
  if (!DECKS[name]) return [];
  const items = readDataFile(DECKS[name]);
  // zdania z zajęć (mają datę lekcji) przed własnymi zdaniami aplikacji
  return name === 'zdania' ? [...items].sort((a, b) => Boolean(b.lesson) - Boolean(a.lesson)) : items;
}

function loadBatchim() {
  return readDataFile('batchim.json');
}

// baza wiedzy (zakładka Wiedza) + co uczeń już przeczytał
function loadKnowledge() {
  const kb = readDataFile('knowledge.json');
  const read = store.loadHistory().knowledge_read || {};
  return {
    topics: kb.topics.map((t) => ({
      ...t,
      lessons: t.lessons.map((l) => ({
        ...l,
        read_at: read[`${t.id}:${l.id}`] || null,
        // przykłady: [słowo, wymowa Hangulem, znaczenie] + jak to brzmi łacinką
        blocks: l.blocks.map((b) => (b.t === 'examples' ? { ...b, items: b.items.map((it) => [...it.slice(0, 3), H.romanizePron(it[1])]) } : b)),
      })),
    })),
  };
}

function markLessonRead(topic, lesson, isRead = true) {
  const kb = readDataFile('knowledge.json');
  const t = kb.topics.find((x) => x.id === topic);
  if (!t || !t.lessons.some((l) => l.id === lesson)) throw Object.assign(new Error('Nie ma takiej lekcji'), { status: 404 });
  const h = store.loadHistory();
  h.knowledge_read = h.knowledge_read || {};
  if (isRead) h.knowledge_read[`${topic}:${lesson}`] = h.knowledge_read[`${topic}:${lesson}`] || Date.now();
  else delete h.knowledge_read[`${topic}:${lesson}`];
  store.saveHistory(h);
  return { ok: true, read_at: h.knowledge_read[`${topic}:${lesson}`] || null };
}

// tekst karty w języku nauki: zdania mają `text`, słówka i zwroty `ko`, litery `char`
const textOf = (item) => item.text || item.ko || item.char;

function itemLabel(deck, item) {
  if (!item) return '?';
  if (item.text || item.ko) return `${textOf(item)} (${item.pl})`;
  const name = item.name_pl || item.name_en || '';
  return name ? `${item.char} (${name})` : item.char;
}

// stan każdej karty z talii: migawka starych liczników + wszystkie nowe odpowiedzi
function deckStates(deck, now = Date.now()) {
  const items = loadDeck(deck);
  const legacy = store.loadHistory().legacy_progress || {};
  const states = new Map();
  for (const it of items) states.set(it.id, M.stateFromLegacy(legacy[`${deck}:${it.id}`]));
  for (const a of store.loadAttempts()) {
    if (a.mod !== deck) continue;
    const st = states.get(a.item);
    if (st) M.applyAttempt(st, a.ok, a.ts, a.ms);
  }
  return { items, states, now };
}

function batchimSkillKeys() {
  const b = loadBatchim();
  return [...Object.keys(b.finals), ...Object.keys(b.rules)];
}

function batchimStates() {
  const states = new Map();
  for (const key of batchimSkillKeys()) states.set(key, M.emptyState());
  for (const a of store.loadAttempts()) {
    if (a.mod !== 'batchim') continue;
    for (const s of a.skills || []) {
      const st = states.get(s);
      if (st) M.applyAttempt(st, a.ok, a.ts, a.ms);
    }
  }
  return states;
}

function skillInfo(key) {
  const b = loadBatchim();
  if (b.finals[key]) {
    const f = b.finals[key];
    return { key, kind: 'final', label: `batchim ${key}`, short: key, tier: f.tier, type: f.type, sound: f.sound, note: f.note };
  }
  if (b.rules[key]) {
    const r = b.rules[key];
    return { key, kind: 'rule', label: r.name, short: r.name, tier: r.tier, note: r.note };
  }
  return null;
}

// które poziomy batchimu są odblokowane (kolejny, gdy poprzedni jest w ~70% opanowany)
function batchimUnlockedTier(states) {
  const byTier = {};
  for (const key of batchimSkillKeys()) {
    const info = skillInfo(key);
    (byTier[info.tier] = byTier[info.tier] || []).push(key);
  }
  let unlocked = 1;
  for (let t = 1; t < 5; t++) {
    const keys = byTier[t] || [];
    if (!keys.length) {
      unlocked = t + 1;
      continue;
    }
    const seen = keys.filter((k) => states.get(k).n > 0);
    const seenFrac = seen.length / keys.length;
    const avg = seen.length ? seen.reduce((s, k) => s + states.get(k).ewma, 0) / seen.length : 0;
    if (seenFrac >= 0.6 && avg >= require('./tuning').get('unlock_threshold')) unlocked = t + 1;
    else break;
  }
  return Math.min(unlocked, 5);
}

module.exports = {
  DECKS, FLASH_DECKS, MODULE_LABELS,
  PRIVATE_DIR, readDataFile, loadDeck, loadBatchim, loadKnowledge, markLessonRead, textOf, itemLabel,
  deckStates, batchimStates, batchimSkillKeys, skillInfo, batchimUnlockedTier,
};

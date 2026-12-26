// Wzorce błędów, których uczeń sam nie widzi — liczone skryptem (bez AI) z dziennika odpowiedzi
// (db/attempts.jsonl). Model dostaje tylko ten skrót (~1–2 tys. tokenów), nigdy surowy dziennik.
//   scan(attempts, { now, label }) — czysta funkcja (test: tests/patterns.test.js)
//   scanStore(now)                 — to samo na danych aplikacji, z etykietami kart

const H = require('./hangul');
const C = require('./content');
const store = require('./store');

const DAY = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3000; // ponytail: pełna historia do 3000 odpowiedzi; okno czasowe, gdy dziennik urośnie
const SOUND = { 'ㄱ': 'k', 'ㄴ': 'n', 'ㄷ': 't', 'ㄹ': 'l', 'ㅁ': 'm', 'ㅂ': 'p', 'ㅇ': 'ng' };
const PART = { onset: 'początek sylaby', vowel: 'samogłoska', coda: 'końcówka' };
// sylaba łacinką → nagłos, samogłoska, końcówka (dłuższe samogłoski muszą być przed krótszymi)
const SYL = /^([^aeiouwy]*)(yae|yeo|wae|ae|ya|eo|ye|wa|oe|yo|wo|we|wi|yu|eu|ui|a|e|o|u|i)(.*)$/;
const TESTED = new Set(['choice', 'exam']); // fiszka to samoocena; te typy sprawdza aplikacja
const SUMMARY = ['answers', 'acc', 'days_since_last'];

const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : null);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const daysAgo = (now, ts) => Math.round((now - ts) / DAY);
const accOf = (xs) => pct(xs.filter((a) => a.ok).length, xs.length);
const stat = (xs) => `${accOf(xs)}% z ${xs.length}`;
const trail = (xs) => xs.slice(-6).map((a) => (a.ok ? '+' : '-')).join('');

function group(xs, key) {
  const m = new Map();
  for (const x of xs) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// „사랑” albo „sa-rang” → ['sa', 'rang'] (wymowa łacinką, sylaba po sylabie)
function syllables(s) {
  s = String(s || '').trim();
  if (/[가-힣]/.test(s)) return H.romanizePron(s).split('-');
  return /^[a-z]+(-[a-z]+)*$/i.test(s) ? s.toLowerCase().split('-') : null;
}

// co dokładnie poszło nie tak w jednej złej odpowiedzi: [{ part: 'coda', from: 't', to: 'k' }]
function soundDiff(a) {
  if (a.type === 'sound') {
    const from = SOUND[a.answer] || a.answer;
    const to = SOUND[a.chosen] || a.chosen;
    return from && to && from !== to ? [{ part: 'coda', from, to }] : [];
  }
  if (a.type !== 'read' && a.type !== 'hear') return [];
  const x = syllables(a.answer);
  const y = syllables(a.chosen);
  if (!x || !y || x.length !== y.length) return [];
  const out = [];
  x.forEach((sx, i) => {
    const p = sx.match(SYL);
    const q = y[i].match(SYL);
    if (!p || !q) return;
    ['onset', 'vowel', 'coda'].forEach((part, k) => {
      if (p[k + 1] !== q[k + 1]) out.push({ part, from: p[k + 1] || '∅', to: q[k + 1] || '∅' });
    });
  });
  return out;
}

function example(a, label) {
  if (a.type === 'sound') return `${label('batchim', a.item)}: ${a.answer}→${a.chosen}`;
  return `${a.answer}→${a.chosen}${a.type === 'hear' ? ' (słuch)' : ''}`;
}

// co ćwiczyć przy danej karcie: talia → jej id, batchim → umiejętności (klucze lekcji batchimu)
function target(xs) {
  const a = xs[xs.length - 1];
  if (a.mod !== 'batchim') return { module: a.mod, keys: [a.item] };
  return { module: 'batchim', keys: [...new Set(xs.flatMap((x) => x.skills || []))].slice(0, 3) };
}

// te same dźwięki mylone w różnych słowach i typach zadań (np. końcówka p↔m w 밥 i 밤)
function confusions(xs, label, now) {
  const groups = new Map();
  for (const a of xs) {
    if (a.ok || a.mod !== 'batchim') continue;
    for (const d of soundDiff(a)) {
      const pair = [d.from, d.to].sort().join('↔');
      const key = `${d.part}|${pair}`;
      const g = groups.get(key) || { part: PART[d.part], pair, n: 0, dirs: {}, ex: new Set(), keys: new Set(), last: 0 };
      const dir = `${d.from}→${d.to}`;
      g.n += 1;
      g.dirs[dir] = (g.dirs[dir] || 0) + 1;
      g.ex.add(example(a, label));
      for (const s of a.skills || []) g.keys.add(s);
      g.last = Math.max(g.last, a.ts);
      groups.set(key, g);
    }
  }
  return [...groups.values()]
    .filter((g) => g.n >= 2)
    .sort((a, b) => b.n - a.n)
    .slice(0, 6)
    .map((g) => ({ part: g.part, pair: g.pair, n: g.n, dirs: g.dirs, examples: [...g.ex].slice(0, 3), module: 'batchim', keys: [...g.keys].slice(0, 4), days_ago: daysAgo(now, g.last) }));
}

// czyta „jak napisane”, a nie „jak się mówi” (옷 → os zamiast ot)
function spelled(xs, label) {
  const wrong = xs.filter((a) => a.mod === 'batchim' && !a.ok && (a.type === 'read' || a.type === 'hear'));
  const hits = wrong.filter((a) => {
    const spell = (syllables(label('batchim', a.item)) || []).join('-');
    const said = (syllables(a.answer) || []).join('-');
    return spell && spell !== said && spell === (syllables(a.chosen) || []).join('-');
  });
  return hits.length >= 2 ? { n: hits.length, of_wrong: wrong.length, examples: [...new Set(hits.map((a) => example(a, label)))].slice(0, 3) } : null;
}

// batchimy i reguły wymowy z niską skutecznością
function weakRules(xs, label) {
  const rows = [];
  for (const [key, ys] of group(xs.filter((a) => a.mod === 'batchim').flatMap((a) => (a.skills || []).map((k) => ({ k, ok: a.ok }))), (r) => r.k)) {
    const name = label('skill', key);
    rows.push({ key, ...(name !== key && { label: name }), n: ys.length, acc: accOf(ys) });
  }
  return rows.filter((r) => r.n >= 3 && r.acc < 70).sort((a, b) => a.acc - b.acc || b.n - a.n).slice(0, 6);
}

// karty oporne na powtórki i karty zapominane (było dobrze, ostatnio źle)
function items(xs, label, now) {
  const stubborn = [];
  const regressions = [];
  for (const ys of group(xs, (a) => `${a.mod}|${a.item}`).values()) {
    const last = ys[ys.length - 1];
    const base = { item: label(last.mod, last.item), ...target(ys) };
    if (ys.length >= 5 && accOf(ys) <= 50) {
      stubborn.push({ ...base, n: ys.length, acc: accOf(ys), last: trail(ys) });
      continue;
    }
    let run = 0;
    for (let i = ys.length - 2; i >= 0 && ys[i].ok; i--) run += 1;
    if (!last.ok && run >= 2) regressions.push({ ...base, good_before: run, failed_in: last.type, days_ago: daysAgo(now, last.ts) });
  }
  return {
    stubborn: stubborn.sort((a, b) => a.acc - b.acc || b.n - a.n).slice(0, 6),
    regressions: regressions.sort((a, b) => b.good_before - a.good_before).slice(0, 5),
  };
}

// dobrze, ale z wahaniem: mediana czasu ≥ 1,8× typowej dla tego rodzaju zadania i ≥ 5 s
function slow(xs, label) {
  const timed = xs.filter((a) => a.ok && a.ms > 0 && a.ms < 120000);
  const typical = new Map([...group(timed, (a) => `${a.mod}|${a.type}`)].map(([k, ys]) => [k, median(ys.map((a) => a.ms))]));
  const out = [];
  for (const ys of group(timed, (a) => `${a.mod}|${a.type}|${a.item}`).values()) {
    if (ys.length < 2) continue;
    const med = median(ys.map((a) => a.ms));
    const typ = typical.get(`${ys[0].mod}|${ys[0].type}`);
    if (med >= 5000 && med >= 1.8 * typ) out.push({ r: med / typ, row: { item: label(ys[0].mod, ys[0].item), ...target(ys), type: ys[0].type, sec: Math.round(med / 1000), typical_sec: Math.round(typ / 1000) } });
  }
  return out.sort((a, b) => b.r - a.r).slice(0, 5).map((o) => o.row);
}

// różnice trybów: słuch vs czytanie, samoocena na fiszkach vs test (tylko wyraźne, ≥ 15 pkt proc.)
function gaps(xs) {
  const out = {};
  const hear = xs.filter((a) => a.mod === 'batchim' && a.type === 'hear');
  const read = xs.filter((a) => a.mod === 'batchim' && a.type === 'read');
  if (hear.length >= 4 && read.length >= 4 && Math.abs(accOf(hear) - accOf(read)) >= 15) out.hear_vs_read = { hear: stat(hear), read: stat(read) };
  const selfVsTest = [];
  for (const [mod, ys] of group(xs.filter((a) => a.mod !== 'batchim'), (a) => a.mod)) {
    const self = ys.filter((a) => a.type === 'flash');
    const test = ys.filter((a) => TESTED.has(a.type));
    if (self.length >= 5 && test.length >= 5 && Math.abs(accOf(self) - accOf(test)) >= 15) selfVsTest.push({ module: mod, self: stat(self), test: stat(test) });
  }
  if (selfVsTest.length) out.self_vs_test = selfVsTest;
  return out;
}

function scan(attempts, { now = Date.now(), label = (mod, id) => id } = {}) {
  const xs = [...attempts].sort((a, b) => a.ts - b.ts).slice(-MAX_ATTEMPTS);
  if (!xs.length) return { answers: 0 };
  const it = items(xs, label, now);
  const out = {
    answers: xs.length,
    acc: accOf(xs),
    days_since_last: daysAgo(now, xs[xs.length - 1].ts),
    confusions: confusions(xs, label, now),
    spelled_not_said: spelled(xs, label),
    weak_rules: weakRules(xs, label),
    stubborn: it.stubborn,
    regressions: it.regressions,
    slow: slow(xs, label),
    ...gaps(xs),
  };
  // puste sekcje wypadają — każdy token dla modelu ma coś znaczyć
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
}

const hasFindings = (s) => Object.keys(s).some((k) => !SUMMARY.includes(k));

function scanStore(now = Date.now()) {
  const words = new Map(C.loadBatchim().words.map((w) => [w.id, w.ko]));
  const decks = new Map(C.FLASH_DECKS.map((d) => [d, new Map(C.loadDeck(d).map((it) => [it.id, it]))]));
  const label = (mod, id) => {
    if (mod === 'skill') {
      const i = C.skillInfo(id);
      return i && i.kind === 'rule' ? i.label : id;
    }
    if (mod === 'batchim') return words.get(id) || id;
    const it = decks.get(mod) && decks.get(mod).get(id);
    return it ? C.itemLabel(mod, it) : id;
  };
  return scan(store.loadAttempts(), { now, label });
}

module.exports = { scan, scanStore, hasFindings, soundDiff };

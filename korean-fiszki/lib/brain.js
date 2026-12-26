// „Mózg” aplikacji — warstwa danych: skrót wyników (digest), posiedzenia, rytm,
// tłumaczenie kluczy od mózgu (AI) na prawdziwe karty. Co z tym robi mózg: lib/coach.js (Na teraz), lib/review.js (Obserwacje).

const store = require('./store');
const C = require('./content');
const M = require('./model');
const B = require('./batchim');
const llm = require('./llm');

const HOUR = M.HOUR;
const MERGE_GAP = 30 * 60 * 1000; // sesje bliżej niż 30 min = jedno posiedzenie
const MODULES = [...C.FLASH_DECKS, 'batchim'];
const WEEKDAYS = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];


const pad = (n) => String(n).padStart(2, '0');
function localIso(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localHuman(ts) {
  const d = new Date(ts);
  return `${localIso(ts).replace('T', ' ')} (${WEEKDAYS[d.getDay()]})`;
}
const round1 = (x) => Math.round(x * 10) / 10;

// ---------- posiedzenia (z odstępami) ----------
function sittings() {
  const h = store.loadHistory();
  const agg = new Map();
  for (const a of store.loadAttempts()) {
    if (!a.sid) continue;
    const g = agg.get(a.sid) || { start: a.ts, end: a.ts, answers: 0, correct: 0, modules: {} };
    g.start = Math.min(g.start, a.ts);
    g.end = Math.max(g.end, a.ts);
    g.answers += 1;
    if (a.ok) g.correct += 1;
    g.modules[a.mod] = (g.modules[a.mod] || 0) + 1;
    agg.set(a.sid, g);
  }
  const sessionMeta = new Map(h.sessions.map((s) => [s.id, s]));
  const real = [...agg.entries()].map(([sid, g]) => ({ ...g, plan: Boolean(sessionMeta.get(sid)?.plan_id) }));
  const legacy = (h.legacy_sittings || []).map((l) => ({
    start: l.start, end: l.end, answers: l.items_touched, correct: null, modules: { ...l.decks }, reconstructed: true,
  }));
  const all = [...legacy, ...real].sort((a, b) => a.start - b.start);
  const merged = [];
  for (const s of all) {
    const last = merged[merged.length - 1];
    if (last && s.start - last.end <= MERGE_GAP) {
      last.end = Math.max(last.end, s.end);
      last.answers += s.answers;
      last.correct = (last.correct ?? 0) + (s.correct ?? 0);
      last.unknown = last.unknown || s.correct === null;
      for (const [k, v] of Object.entries(s.modules)) last.modules[k] = (last.modules[k] || 0) + v;
      last.reconstructed = last.reconstructed && s.reconstructed;
      last.plan = last.plan || s.plan;
    } else {
      merged.push({ ...s, modules: { ...s.modules }, unknown: s.correct === null });
    }
  }
  return merged.map((s, i) => ({
    start: s.start,
    end: s.end,
    when: localHuman(s.start),
    minutes: Math.max(1, Math.round((s.end - s.start) / 60000)),
    answers: s.answers,
    accuracy: s.unknown ? null : Math.round((s.correct / Math.max(1, s.answers)) * 100),
    modules: s.modules,
    reconstructed: Boolean(s.reconstructed),
    from_plan: Boolean(s.plan),
    gap_h: i ? round1((s.start - merged[i - 1].start) / HOUR) : null,
  }));
}

function rhythm(sits, now) {
  const days = new Set(sits.map((s) => new Date(s.start).toDateString()));
  let streak = 0;
  for (let d = 0; d < 60; d++) {
    const day = new Date(now - d * 24 * HOUR).toDateString();
    if (days.has(day)) streak += 1;
    else if (d > 0) break;
  }
  const gaps = sits.map((s) => s.gap_h).filter((g) => g !== null);
  const hours = sits.slice(-10).map((s) => new Date(s.start).getHours()).sort((a, b) => a - b);
  const last = sits[sits.length - 1];
  return {
    sittings_total: sits.length,
    days_active: days.size,
    streak_days: streak,
    avg_gap_h: gaps.length ? round1(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
    typical_hour: hours.length ? hours[Math.floor(hours.length / 2)] : null,
    hours_since_last: last ? round1((now - last.end) / HOUR) : null,
  };
}

// ---------- skrót danych dla mózgu ----------
function compactRow(r) {
  return { id: r.id, label: r.label, n: r.n, acc: r.acc, mastery: r.mastery, last_h: r.last_h, due_in_h: r.due_in_h };
}

function deckDigest(deck, now) {
  const { items, states } = C.deckStates(deck, now);
  const rows = items.map((it) => ({ id: it.id, label: C.itemLabel(deck, it), ...M.summarize(states.get(it.id), now) }));
  const seen = rows.filter((r) => r.seen);
  return {
    total: rows.length,
    seen: seen.length,
    mastered: rows.filter((r) => r.mastered).length,
    weak_count: rows.filter((r) => r.weak).length,
    due_count: seen.filter((r) => r.due_in_h !== null && r.due_in_h <= 0).length,
    unseen: rows.length - seen.length,
    weakest: seen.filter((r) => r.mastery < 80).sort((a, b) => a.mastery - b.mastery).slice(0, 8).map(compactRow),
    overdue: seen.filter((r) => r.due_in_h !== null && r.due_in_h <= 0).sort((a, b) => a.due_in_h - b.due_in_h).slice(0, 8).map(compactRow),
    unseen_sample: rows.filter((r) => !r.seen).slice(0, 10).map((r) => `${r.id}=${r.label}`),
  };
}

function buildDigest(now = Date.now()) {
  const sits = sittings();
  const h = store.loadHistory();
  const bo = B.skillsOverview(now);
  const modules = {};
  for (const deck of C.FLASH_DECKS) modules[deck] = deckDigest(deck, now);
  modules.batchim = {
    unlocked_tier: bo.tier,
    tiers_info: '1: ㄱㄴㄷㄹㅁㅂㅇ wprost · 2: ㅋㄲㅅㅆㅈㅊㅌㅎㅍ (neutralizacja) · 3: przeniesienie 연음 · 4: podwójne batchimy + ㅎ · 5: unosowienie, usztywnienie, palatalizacja, upłynnienie',
    skills: bo.skills.map((s) => ({ key: s.key, label: s.short, tier: s.tier, unlocked: s.unlocked, n: s.n, acc: s.acc, mastery: s.mastery, last_h: s.last_h, due_in_h: s.due_in_h })),
  };
  const catalog = {};
  for (const deck of C.FLASH_DECKS) {
    catalog[deck] = C.loadDeck(deck).map((it) => (deck === 'slowa' ? `${it.id}=${it.ko}` : `${it.id}=${it.char}`));
  }
  catalog.batchim = C.batchimSkillKeys();
  const knowledge = C.loadKnowledge().topics.map((t) => ({
    topic: t.id,
    lessons: t.lessons.map((l) => ({ id: l.id, title: l.title, tier: l.tier, read: Boolean(l.read_at) })),
  }));
  return {
    now: localHuman(now),
    learner: 'Polak, początkujący. Uczy się czytać Hangul: samogłoski, spółgłoski, połączenia, batchim (końcówki sylab) i proste słówka. Ćwiczy w aplikacji na fiszkach (zapamiętane / nie wiem) i w ćwiczeniach batchimu (wybór odpowiedzi). Uczy się nieregularnie — kiedy ma wenę: czasem kilka razy dziennie, czasem z kilkudniową przerwą.',
    legend: 'n = liczba odpowiedzi, acc = % poprawnych, mastery = 0–100 (średnia ważona ostatnich odpowiedzi), last_h = godziny od ostatniej odpowiedzi, due_in_h = za ile godzin wypada powtórka (ujemne = zaległa).',
    rhythm: rhythm(sits, now),
    sittings: sits.slice(-15).map((s) => ({ when: s.when, minutes: s.minutes, answers: s.answers, accuracy: s.accuracy, modules: s.modules, gap_h_from_prev: s.gap_h, reconstructed: s.reconstructed || undefined })),
    modules,
    knowledge,
    course_lessons: require('./courses').catalog().lessons.map((l) => ({ id: l.id, date: l.date, title: l.title, words: l.word_count, ...l.progress })),
    app_settings: require('./tuning').values(),
    latest_review: latestReview(h),
    catalog,
  };
}

function latestReview(h) {
  const r = (h.reviews || [])[(h.reviews || []).length - 1];
  return r ? { when: localHuman(r.ts), headline: r.headline, observations: r.observations.map((o) => o.title) } : null;
}

// ---------- klucze od mózgu → prawdziwe karty / umiejętności ----------
function normalizeModule(m) {
  const s = String(m || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  if (MODULES.includes(s)) return s;
  if (s.includes('batch') || s.includes('받침')) return 'batchim';
  if (s.startsWith('samog')) return 'samogloski';
  if (s.startsWith('spol') || s.startsWith('spół')) return 'spolgloski';
  if (s.startsWith('pola') || s.startsWith('połą')) return 'polaczenia';
  if (s.startsWith('slow') || s.startsWith('słów') || s.includes('word')) return 'slowa';
  return null;
}

function makeKeyResolver(module) {
  if (module === 'batchim') {
    const keys = new Set(C.batchimSkillKeys());
    return (raw) => {
      let k = String(raw || '').trim().replace(/^batchim[:\s]+/i, '');
      if (keys.has(k)) return k;
      if (keys.has(`rule:${k}`)) return `rule:${k}`;
      const m = k.match(/[ㄱ-ㅎ]+/);
      if (m && keys.has(m[0])) return m[0];
      return null;
    };
  }
  const items = C.loadDeck(module);
  const ids = new Set(items.map((it) => it.id));
  const byChar = new Map(items.map((it) => [it.ko || it.char, it.id]));
  return (raw) => {
    let k = String(raw || '').trim();
    k = k.replace(new RegExp(`^${module}:`), '').split('=')[0].trim();
    if (ids.has(k)) return k;
    if (byChar.has(k)) return byChar.get(k);
    return null;
  };
}

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const strList = (v, max, n) => (Array.isArray(v) ? v.map((x) => str(x, n)).filter(Boolean).slice(0, max) : []);
const clampInt = (v, lo, hi, dflt) => {
  const x = Math.round(Number(v));
  return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : dflt;
};

// etykiety do wyświetlenia (podpowiedź trzyma same klucze)
function focusItem(module, key) {
  if (module === 'batchim') {
    const i = C.skillInfo(key);
    return { key, label: i ? (i.kind === 'final' ? key : i.short) : key, title: i ? i.note : '', tier: i ? i.tier : null };
  }
  const it = C.loadDeck(module).find((x) => x.id === key);
  return { key, label: it ? it.ko || it.char : key, title: it ? it.pl || it.name_pl || it.name_en || '' : '' };
}


function status() {
  const now = Date.now();
  const sits = sittings();
  return { config: llm.publicConfig(), sittings: sits.slice(-30), rhythm: rhythm(sits, now), now };
}

module.exports = { buildDigest, sittings, rhythm, normalizeModule, makeKeyResolver, focusItem, localHuman, status, MODULES, str, clampInt };

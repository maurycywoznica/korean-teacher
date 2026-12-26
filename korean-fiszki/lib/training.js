// Sesje treningowe: budowanie kolejki zadań (fiszki + ćwiczenia batchim + runda „Na teraz”)
// i zapisywanie każdej odpowiedzi.

const store = require('./store');
const C = require('./content');
const M = require('./model');
const B = require('./batchim');
const Q = require('./questions');
const chapters = require('./chapters');
const tuning = require('./tuning');

// długości sesji i zasada siedmiu żyją w lib/tuning.js — MiMo może je stroić (z dziennikiem i „Cofnij”)
const flashSize = () => tuning.get('flash_session_size');
const batchimSize = () => tuning.get('batchim_session_size');
const HIDE_MS = 24 * 60 * 60 * 1000;
const hideAfter = () => tuning.get('hide_after'); // zasada siedmiu: 7× zapamiętane → ukryj na 24h

function isHidden(entry, now = Date.now()) {
  return Boolean(entry && entry.hidden_until && entry.hidden_until > now);
}

function publicEntry(key, entry) {
  return {
    key,
    remembered: entry?.remembered || 0,
    forgotten: entry?.forgotten || 0,
    needs_review: Boolean(entry?.needs_review),
    hidden_until: entry?.hidden_until || null,
    hidden_count: entry?.hidden_count || 0,
  };
}

// Kolejka fiszek: najpierw to, co wskazało MiMo, potem „nie wiem” z ostatnich sesji,
// potem reszta wg pilności (słabe i zaległe przed świeżo opanowanymi).
// Zasada rozdziałów: NOWE karty tylko z otwartych rozdziałów; widziane wracają jako powtórki.
// Zdania: najwyżej `maxNew` nowych, po kolei z pliku; widziane tylko po błędzie albo po terminie —
// inaczej sesję dopełniłyby zdania sprzed minuty.
function flashQueue(deck, { focus = [], count = flashSize(), scope = null, maxNew = deck === 'zdania' ? tuning.get('new_sentences') : Infinity } = {}) {
  const progress = store.loadProgress();
  const now = Date.now();
  const { items, states } = C.deckStates(deck, now);
  const byId = new Map(items.map((it) => [it.id, it]));
  const entry = (id) => progress.items[`${deck}:${id}`];
  const seen = (id) => (states.get(id) || {}).n > 0;
  const sentences = deck === 'zdania';
  const waiting = (it) => !seen(it.id) || Boolean(entry(it.id)?.needs_review) || M.dueTs(states.get(it.id)) <= now;
  const allowed = (it) => (scope ? chapters.inScope(deck, it, scope) : true) && chapters.eligible(deck, it, seen(it.id)) && (!sentences || waiting(it));

  const picked = [];
  const used = new Set();
  let newLeft = maxNew;
  const push = (it) => {
    if (!it || used.has(it.id) || !allowed(it)) return;
    if (!seen(it.id) && newLeft-- <= 0) return;
    used.add(it.id);
    picked.push(it);
  };
  focus.forEach((id) => push(byId.get(id)));
  const available = items.filter((it) => !isHidden(entry(it.id), now) && allowed(it));
  available.filter((it) => entry(it.id)?.needs_review).forEach(push);
  available
    .map((it, i) => ({ it, p: sentences && !seen(it.id) ? 1 - i / 1000 : M.priority(states.get(it.id), now) + Math.random() * 0.35 }))
    .sort((a, b) => b.p - a.p)
    .forEach(({ it }) => push(it));

  return picked.slice(0, count).map((it) => {
    const e = entry(it.id);
    return {
      kind: 'flash',
      mod: deck,
      item: it.id,
      card: { ...it, progress: publicEntry(`${deck}:${it.id}`, e), is_review: Boolean(e?.needs_review) },
    };
  });
}

function batchimTasks({ focus = [], count = batchimSize(), maxTier = null } = {}) {
  const { tasks, tier, chosen } = B.buildExercises({ focus, count, maxTier });
  return { tasks: tasks.map((t) => ({ ...t, mod: 'batchim' })), tier, chosen };
}

// Rozgrzewka (propozycja MiMo z przeglądu: „Rozgrzewka słabej samogłoski na starcie sesji”):
// w przeplatanej rundzie najsłabsze karty mogły trafić na sam koniec albo przepaść przy porzuceniu —
// teraz 2 najsłabsze (opanowanie < 30%) idą na pozycje 1 i 3.
function warmUp(tasks, now = Date.now()) {
  const deckStates = {};
  const bStates = C.batchimStates();
  const mastery = (t) => {
    if (t.kind === 'flash') {
      deckStates[t.mod] = deckStates[t.mod] || C.deckStates(t.mod, now).states;
      return deckStates[t.mod].get(t.item);
    }
    return bStates.get(t.skill);
  };
  const weak = tasks
    .map((t, i) => ({ t, i, st: mastery(t) }))
    .filter((x) => x.st && x.st.n > 0 && x.st.ewma < 0.3)
    .sort((a, b) => a.st.ewma - b.st.ewma)
    .slice(0, 2)
    .map((x) => x.t);
  if (!weak.length) return tasks;
  const rest = tasks.filter((t) => !weak.includes(t));
  rest.splice(0, 0, weak[0]);
  if (weak[1]) rest.splice(Math.min(2, rest.length), 0, weak[1]);
  weak.forEach((t) => (t.warmup = true));
  return rest;
}

// miesza zadania z bloków w jedną rundę (przeplatanie zamiast bloków po kolei) i usuwa duplikaty
function interleave(parts, rng = Math.random) {
  const seen = new Set();
  const all = [];
  parts.forEach((part) =>
    part.forEach((t, i) => {
      const key = t.kind === 'flash' ? `${t.mod}:${t.item}` : `${t.type}:${t.display}`;
      if (seen.has(key)) return;
      seen.add(key);
      all.push({ t, pos: (i + 0.5) / part.length + rng() * 0.12 });
    })
  );
  const out = all.sort((a, b) => a.pos - b.pos).map((x) => x.t);
  // ta sama karta/umiejętność nie dwa razy pod rząd
  for (let i = 1; i < out.length - 1; i++) {
    const same = (x, y) => x && y && x.kind === y.kind && (x.kind === 'flash' ? x.mod === y.mod && x.item === y.item : x.skill === y.skill);
    if (same(out[i], out[i - 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]];
  }
  return out;
}

// ---------- „Orzech do zgryzienia” ----------
// Najpierw kilka słów z głoskami/samogłoskami, które sprawiają problem — do osłuchania i obejrzenia
// budowy (faza „orzech”). Dopiero potem odpytywanie z tych samych rzeczy (faza „odpytanie”).
function jamoForKeys(keys) {
  const chars = new Set();
  const byId = new Map();
  for (const d of ['samogloski', 'spolgloski', 'polaczenia']) {
    for (const it of C.loadDeck(d)) byId.set(it.id, it.char || it.symbol);
  }
  for (const k of keys || []) {
    const key = String(k || '');
    if (!key || key.startsWith('rule:')) continue;
    if (key.length === 1) chars.add(key);
    else if (byId.has(key)) chars.add(byId.get(key));
  }
  return chars;
}

function orzechTasks(chars, count, now = Date.now()) {
  if (!chars.size || count <= 0) return [];
  const { items, states } = C.deckStates('slowa', now);
  const progress = store.loadProgress();
  const entry = (it) => progress.items[`slowa:${it.id}`];
  const hit = (it) => (it.syllables || []).some((s) => chars.has(s.cho) || chars.has(s.jung) || chars.has(s.jong));
  // nieznane słowa do osłuchania idą pierwsze, potem zapomniane, znane coraz dalej (z lekkim losowaniem,
  // żeby przy kolejnym podejściu nie leciała zawsze ta sama lista)
  const rank = (it) => {
    const e = entry(it);
    if (!e) return 0;
    if (e.needs_review) return 1;
    return 2 + Math.min(10, e.remembered || 0);
  };
  return items
    .filter(
      (it) =>
        hit(it) &&
        !isHidden(entry(it), now) &&
        chapters.eligible('slowa', it, (states.get(it.id) || {}).n > 0)
    )
    .map((it) => ({ it, r: rank(it), n: Math.random() }))
    .sort((a, b) => a.r - b.r || a.n - b.n)
    .slice(0, count)
    .map(({ it }) => ({
      kind: 'flash',
      mod: 'slowa',
      item: it.id,
      phase: 'orzech',
      orzech: true,
      card: { ...it, progress: publicEntry(`slowa:${it.id}`, entry(it)), is_review: Boolean(entry(it)?.needs_review) },
    }));
}

// ---------- „Sprawdzian pamięci” (bez podpowiedzi, na starcie sesji) ----------
// Tylko karty, które już widziałeś — cel: sprawdzić, co REALNIE pamiętasz, zanim dojdą nowe rzeczy.
// Pytania z wyborem (obiektywne), priorytet: dawno nie widziane i najsłabsze.
function recallTasks(count, taken = new Set(), rng = Math.random) {
  if (count <= 0) return [];
  const now = Date.now();
  const progress = store.loadProgress();
  const pool = [];
  for (const deck of ['frazy', 'slowa', 'samogloski', 'spolgloski', 'polaczenia']) {
    const { items, states } = C.deckStates(deck, now);
    for (const it of items) {
      const st = states.get(it.id);
      if (!st || st.n === 0) continue; // tylko widziane
      if (taken.has(`${deck}:${it.id}`)) continue;
      if (isHidden(progress.items[`${deck}:${it.id}`], now)) continue;
      pool.push({ deck, it, st, due: st.last_ts || 0 });
    }
  }
  // dawno nie widziane pierwsze, wewnątrz tego samego czasu — najsłabsze
  pool.sort((a, b) => a.due - b.due || a.st.ewma - b.st.ewma || rng() - 0.5);
  const out = [];
  for (const cand of pool.slice(0, Math.max(count * 3, 12))) {
    if (out.length >= count) break;
    const q = Q.deckQuestion(cand.deck, cand.it, C.loadDeck(cand.deck), rng);
    if (q) out.push({ ...q, phase: 'powtorka', recall: true });
  }
  return out;
}

// ---------- „Nadrabiam słabości” — aplikacja sama projektuje ćwiczenie naprawcze ----------
// Słabe karty i umiejętności (ewma < 0.6, min. 2 odpowiedzi) → pytania z wyborem + ćwiczenia batchimu
// skupione na pomyłkach. Cel: 15 zadań trafionych w błędy, nie losowanie.
function weakTasks(count = 15, rng = Math.random) {
  const now = Date.now();
  const parts = [];
  const weakBatchim = [];
  for (const [key, st] of C.batchimStates()) {
    if (st.n >= 2 && st.ewma < 0.6) weakBatchim.push(key);
  }
  if (weakBatchim.length) {
    const n = Math.min(8, Math.max(3, Math.round(count * 0.4)));
    parts.push(...B.buildExercises({ focus: weakBatchim.slice(0, 10), count: n }).tasks.map((t) => ({ ...t, mod: 'batchim' })));
  }
  const weakItems = [];
  for (const deck of ['frazy', 'slowa', 'samogloski', 'spolgloski', 'polaczenia']) {
    const { items, states } = C.deckStates(deck, now);
    for (const it of items) {
      const st = states.get(it.id);
      if (st && st.n >= 2 && st.ewma < 0.6) weakItems.push({ deck, it, st });
    }
  }
  weakItems.sort((a, b) => a.st.ewma - b.st.ewma);
  for (const cand of weakItems) {
    if (parts.length >= count) break;
    const q = Q.deckQuestion(cand.deck, cand.it, C.loadDeck(cand.deck), rng);
    if (q) parts.push({ ...q, phase: 'naprawa' });
  }
  return M.shuffle(parts, rng).slice(0, count);
}

function startSession({ source = 'deck', deck, suggestion_id, focus, label, max_tier, chapter } = {}) {
  let tasks = [];
  let title = '';
  let blocks = [];
  let meta = {};
  let dropSlowa = false;

  // rozdział (opcjonalnie) zawęża sesję do swojego materiału; „Sprawdzian pamięci” na starcie
  // zabiera część budżetu sesji (pytania z tego, co już widziałeś — bez podpowiedzi)
  const chDef = chapter ? chapters.defs().find((c) => c.id === chapter) : null;
  const scope = chDef?.scope?.deck ? chDef.scope : null;
  let recallWanted = ['now', 'deck', 'batchim'].includes(source) ? tuning.get('recall_size') : 0;
  // rozdział rządzi swoim materiałem: batchim → ćwiczenia z jego poziomu, talia → jego zakres
  if (chDef?.scope?.module === 'batchim') {
    deck = 'batchim';
    focus = Q.batchimKeysForTier(chDef.scope.tier);
    max_tier = chDef.scope.tier;
    label = chDef.title;
  } else if (scope) {
    deck = scope.deck;
  }
  // Talia liter (samogłoski, spółgłoski, połączenia) to test literek, nie słówek.
  // Orzech i sprawdzian pamięci z innych talii zostają przy „Na teraz”, batchimie i słówkach.
  // Zdania tak samo: sesja to same zdania.
  const PLAIN_DECKS = ['samogloski', 'spolgloski', 'polaczenia', 'zdania'];
  const plainDeck = PLAIN_DECKS.includes(deck);
  if (plainDeck) recallWanted = 0;

  // „Orzech do zgryzienia” NA POCZĄTKU KAŻDEJ sesji: słowa z głoskami, które będą w odpytywaniu.
  // Wpisana w Ustawieniach długość sesji obejmuje też orzecha (20 = razem z rozbiegiem).
  const withOrzech = (tasks, nut) => {
    const nutItems = new Set(nut.map((t) => `${t.mod}:${t.item}`));
    const rest = tasks.filter((t) => !nutItems.has(`${t.mod}:${t.item}`));
    rest.forEach((t) => (t.phase = 'odpytanie'));
    nut.forEach((t) => (t.phase = 'orzech'));
    return [...nut, ...rest];
  };

  if (source === 'now') {
    // „Na teraz”: to, co podsunęło MiMo (albo podpowiedź lokalna), w jednej przeplatanej rundzie
    const coach = require('./coach');
    const L = require('./letters');
    const sug = (suggestion_id && coach.byId(suggestion_id)) || coach.current();
    // faza liter: dwuznaki samogłoskowe poniżej 60% — nie prowadzimy słówkami
    const letterPhase = L.vowelCompoundMastery() < 0.6;
    dropSlowa = letterPhase;
    let sugBlocks = sug.blocks;
    if (letterPhase) {
      sugBlocks = sugBlocks.filter((b) => b.module !== 'slowa');
      if (!sugBlocks.some((b) => b.module !== 'zdania')) {
        sugBlocks = [...sugBlocks, { module: 'polaczenia', focus: [], count: 8, why: 'dwuznaki samogłoskowe — najpierw litery', new: false, scope: { deck: 'polaczenia', kind: L.VOWEL_KIND } }];
      }
    }
    const nut = letterPhase ? [] : orzechTasks(jamoForKeys(sugBlocks.filter((b) => !b.new).flatMap((b) => b.focus)), tuning.get('orzech_size'));
    const quiz = Math.max(4, tuning.get('now_session_size') - nut.length - recallWanted);
    // zdania dobieramy najpierw: mają własny limit nowych, a widziane wchodzą tylko po terminie,
    // więc bywa ich mniej niż w planie — wolne miejsca biorą pozostałe bloki
    const sentences = new Map(sugBlocks.filter((b) => b.module === 'zdania').map((b) => [b, flashQueue('zdania', { focus: b.focus, count: b.count, ...(!b.new && { maxNew: 0 }) })]));
    const fixed = (b) => sentences.has(b);
    const reserved = [...sentences.values()].reduce((n, part) => n + part.length, 0);
    const open = sugBlocks.filter((b) => !fixed(b));
    const total = reserved + (open.length ? Math.max(4, quiz - reserved) : 0);
    const sum = open.reduce((n, b) => n + (Number(b.count) || 0), 0) || 1;
    const counts = sugBlocks.map((b) => (fixed(b) ? sentences.get(b).length : Math.max(2, Math.round(((Number(b.count) || 8) * (total - reserved)) / sum))));
    for (let i = 0; counts.reduce((a, c) => a + c, 0) !== total && i < 200; i++) {
      const j = i % counts.length;
      if (fixed(sugBlocks[j])) continue;
      if (counts.reduce((a, c) => a + c, 0) < total) counts[j] += 1;
      else if (counts[j] > 2) counts[j] -= 1;
    }
    const parts = sugBlocks.map((b, bi) => {
      const count = counts[bi];
      const scope = b.scope || (letterPhase && b.module === 'polaczenia' ? { deck: 'polaczenia', kind: L.VOWEL_KIND } : null);
      const part = fixed(b) ? sentences.get(b) : b.module === 'batchim' ? batchimTasks({ focus: b.focus, count }).tasks : flashQueue(b.module, { focus: b.focus, count, scope });
      part.forEach((t) => {
        t.block = bi;
        if (b.new) t.is_new_block = true;
      });
      return part;
    });
    tasks = withOrzech(warmUp(interleave(parts)).slice(0, total), nut);
    title = 'Na teraz';
    blocks = sugBlocks.map((b, bi) => ({ module: b.module, label: C.MODULE_LABELS[b.module] || b.module, focus: b.focus, count: tasks.filter((t) => t.block === bi).length, why: b.why, new: Boolean(b.new) }));
    meta = { suggestion_id: sug.id, suggestion_source: sug.source };
  } else if (source === 'sprawdzian') {
    // obiektywny test pamięci: same pytania z wyborem, bez podpowiedzi, z rzeczy już widzianych
    tasks = recallTasks(10);
    title = 'Sprawdzian pamięci';
    blocks = [{ module: 'powtorka', label: 'Sprawdzian pamięci', focus: [], count: tasks.length, why: 'bez podpowiedzi — sprawdzamy, co realnie pamiętasz' }];
  } else if (source === 'naprawa') {
    // aplikacja sama projektuje ćwiczenie: same Twoje słabości
    tasks = weakTasks(15);
    title = 'Nadrabiam słabości';
    blocks = [{ module: 'naprawa', label: 'Słabości', focus: [], count: tasks.length, why: 'pytania dobrane do Twoich błędów' }];
  } else if (deck === 'batchim') {
    // focus = ćwiczenia do konkretnej lekcji z Wiedzy; bez focus = tryb adaptacyjny
    const lessonFocus = Array.isArray(focus) ? focus.map(String).slice(0, 20) : [];
    const maxTier = Number.isInteger(max_tier) && max_tier >= 1 && max_tier <= 5 ? max_tier : null;
    // orzech: słowa z tymi samymi głoskami, które zaraz będą odpytywane; długość sesji = ćwiczenia + orzech
    const probe = batchimTasks({ focus: lessonFocus, count: Math.max(4, batchimSize() - recallWanted), maxTier });
    const nut = orzechTasks(jamoForKeys(lessonFocus.length ? lessonFocus : probe.chosen), tuning.get('orzech_size'));
    const r = nut.length ? batchimTasks({ focus: lessonFocus, count: Math.max(4, batchimSize() - nut.length - recallWanted), maxTier }) : probe;
    tasks = r.tasks;
    tasks = withOrzech(tasks, nut);
    const lessonLabel = typeof label === 'string' ? label.slice(0, 80) : '';
    title = lessonLabel ? `Batchim · ${lessonLabel}` : 'Batchim';
    blocks = [{
      module: 'batchim',
      label: 'Batchim',
      focus: r.chosen,
      count: tasks.length,
      why: lessonFocus.length ? 'ćwiczenia do przeczytanej lekcji' : `adaptacyjnie · odblokowany poziom ${r.tier}/5`,
    }];
  } else if (C.FLASH_DECKS.includes(deck)) {
    // orzech: słowa z najsłabszymi literami z tej talii (albo losowymi, gdy talia jest jeszcze świeża);
    // długość sesji = fiszki + orzech, więc wpisana liczba trzyma się całości
    const { items, states } = C.deckStates(deck, Date.now());
    const withHistory = items.filter((it) => (states.get(it.id) || {}).n > 0);
    const picked = (withHistory.length
      ? withHistory.sort((a, b) => (states.get(a.id).ewma || 0) - (states.get(b.id).ewma || 0))
      : [...items].sort(() => Math.random() - 0.5)
    ).slice(0, 6);
    // litery wprost, a ze słówek — jamo, które je budują
    const weakChars = picked.flatMap((it) =>
      it.char || it.symbol ? [it.char || it.symbol] : (it.syllables || []).flatMap((s) => [s.cho, s.jung, s.jong].filter(Boolean))
    );
    const nut = plainDeck ? [] : orzechTasks(jamoForKeys(weakChars), tuning.get('orzech_size'));
    tasks = flashQueue(deck, { count: Math.max(3, flashSize() - nut.length - recallWanted), scope });
    tasks = withOrzech(tasks, nut);
    title = chDef ? chDef.title : C.MODULE_LABELS[deck];
    blocks = [{ module: deck, label: title, focus: [], count: tasks.length, why: chDef ? 'materiał rozdziału' : '' }];
  } else if (source === 'letter-test') {
    const L = require('./letters');
    tasks = L.vowelTestTasks(12);
    title = 'Sprawdź dwuznaki';
    blocks = [{ module: 'polaczenia', label: 'Samogłoski złożone', focus: [], count: tasks.length, why: 'tylko te 11 znaków, bez słówek' }];
  } else {
    throw Object.assign(new Error('Nieznany moduł'), { status: 400 });
  }

  // „Sprawdzian pamięci” na starcie — NAJPIERW on, potem orzech i odpytywanie (fazy zostają)
  if (recallWanted > 0 && tasks.length) {
    const taken = new Set(tasks.map((t) => `${t.mod}:${t.item}`));
    const recall = recallTasks(recallWanted, taken).filter((t) => !(dropSlowa && t.mod === 'slowa'));
    if (recall.length) {
      tasks = [...recall, ...tasks];
      blocks = [{ module: 'powtorka', label: 'Sprawdzian pamięci', focus: [], count: recall.length, why: 'bez podpowiedzi — co pamiętasz z poprzednich sesji?' }, ...blocks];
    }
  }
  if (dropSlowa) tasks = tasks.filter((t) => t.mod !== 'slowa');

  const h = store.loadHistory();
  const session = {
    id: store.newId('s'),
    started_at: Date.now(),
    ended_at: null,
    last_ts: null,
    source,
    deck: deck || null,
    title,
    total: tasks.length,
    answered: 0,
    correct: 0,
    ...meta,
  };
  h.sessions.push(session);
  if (h.sessions.length > 2000) h.sessions = h.sessions.slice(-2000);
  store.saveHistory(h);
  // tempo rundy (stroi je MiMo): po dobrej odpowiedzi aplikacja sama przechodzi dalej
  return { session_id: session.id, title, blocks, tasks, pace: { auto_advance_ms: tuning.get('auto_advance_ms') } };
}

function bumpFlashProgress(deck, itemId, ok) {
  const key = `${deck}:${itemId}`;
  const db = store.loadProgress();
  const e = db.items[key] || { remembered: 0, forgotten: 0, needs_review: false, hidden_until: null };
  if (ok) {
    e.remembered = (e.remembered || 0) + 1;
    e.needs_review = false;
    if (e.remembered >= hideAfter()) {
      e.hidden_until = Date.now() + HIDE_MS;
      e.hidden_count = (e.hidden_count || 0) + 1;
    }
  } else {
    e.forgotten = (e.forgotten || 0) + 1;
    e.needs_review = true; // karta wraca w NASTĘPNEJ sesji
  }
  e.last_action_at = Date.now();
  db.items[key] = e;
  store.saveProgress(db);
  return publicEntry(key, e);
}

const clip = (v, n) => (v === undefined || v === null ? null : String(v).slice(0, n));

function recordAnswer(body = {}) {
  const mod = String(body.mod || '');
  const item = clip(body.item, 80);
  if (!item || !(C.FLASH_DECKS.includes(mod) || mod === 'batchim')) {
    throw Object.assign(new Error('bad request'), { status: 400 });
  }
  const ok = Boolean(body.ok);
  const ms = Number.isFinite(Number(body.ms)) ? Math.max(0, Math.min(600000, Math.round(Number(body.ms)))) : null;
  const allSkills = new Set(C.batchimSkillKeys());
  const attempt = {
    ts: Date.now(),
    sid: clip(body.session_id, 40),
    mod,
    item,
    type: clip(body.type, 12) || (mod === 'batchim' ? 'choice' : 'flash'),
    ok,
    ms,
  };
  if (mod === 'batchim') {
    attempt.skills = (Array.isArray(body.skills) ? body.skills : []).map(String).filter((s) => allSkills.has(s)).slice(0, 6);
    attempt.chosen = clip(body.chosen, 40);
    attempt.answer = clip(body.answer, 40);
  }
  store.appendAttempt(attempt);

  let progress = null;
  if (mod !== 'batchim') progress = bumpFlashProgress(mod, item, ok);

  if (attempt.sid) {
    const h = store.loadHistory();
    const s = h.sessions.find((x) => x.id === attempt.sid);
    if (s) {
      s.answered += 1;
      if (ok) s.correct += 1;
      s.last_ts = attempt.ts;
      store.saveHistory(h);
    }
  }
  return { ok: true, progress };
}

function finishSession(sessionId) {
  const h = store.loadHistory();
  const s = h.sessions.find((x) => x.id === sessionId);
  if (!s) throw Object.assign(new Error('Nie ma takiej sesji'), { status: 404 });
  s.ended_at = s.ended_at || Date.now();
  store.saveHistory(h);
  return {
    ok: true,
    summary: { answered: s.answered, correct: s.correct, total: s.total, minutes: Math.round((s.ended_at - s.started_at) / 60000) },
  };
}

// --- stare endpointy (zostawione dla zgodności) ---
function legacySession(deck) {
  const tasks = flashQueue(deck);
  return { name: deck, session_size: flashSize(), in_session: tasks.length, items: tasks.map((t) => t.card) };
}

module.exports = { flashSize, isHidden, publicEntry, flashQueue, recallTasks, weakTasks, startSession, recordAnswer, finishSession, legacySession };

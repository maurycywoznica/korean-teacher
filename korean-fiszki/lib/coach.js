// „Na teraz” — czego warto się poduczyć W TEJ CHWILI.
// Bez grafiku i godzin: uczeń wchodzi, kiedy ma wenę, a aplikacja od razu wie,
// co z całej historii warto przećwiczyć + ile dorzucić nowego. Sesja z tego = jedna intensywna, mieszana runda.
//
// Podział pracy: skrypt układa rundę (zaległe, słabe, nowe — localSuggestion) i liczy wzorce błędów
// (lib/patterns.js). Mózg (domyślnie DeepSeek Flash) dostaje tylko wzorce + plan (~1–2 tys. tokenów),
// nazywa to, czego uczeń sam nie widzi, i wskazuje, co z tym ćwiczyć — to idzie na początek rundy.
// Kiedy mózg myśli: po każdej skończonej sesji i przy wejściu, gdy podpowiedź jest nieświeża.
// Zanim odpowie — działa podpowiedź lokalna (bez AI), żeby nigdy nie czekać.

const store = require('./store');
const C = require('./content');
const brain = require('./brain');
const review = require('./review');
const llm = require('./llm');
const P = require('./patterns');
const tuning = require('./tuning');
const T = require('./textcheck');

const HOUR = 60 * 60 * 1000;
const STALE_ANSWERS = 8; // po tylu nowych odpowiedziach podpowiedź jest nieaktualna
const STALE_MS = 8 * HOUR;
const runtime = { thinking: false, started_at: null, last_error: null };

const PEDAGOGIC_ORDER = ['samogloski', 'spolgloski', 'polaczenia', 'slowa'];
const { str } = brain;

function attemptsSince(ts) {
  return store.loadAttempts().filter((a) => a.ts > ts).length;
}

function isStale(s, now = Date.now()) {
  return !s || attemptsSince(s.ts) >= STALE_ANSWERS || now - s.ts > STALE_MS;
}

function lessonFor(digest, tier) {
  const lessons = (digest.knowledge.find((k) => k.topic === 'batchim') || { lessons: [] }).lessons;
  const intro = lessons.find((l) => l.id === 'l0');
  if (intro && !intro.read && !digest.modules.batchim.skills.some((s) => s.n > 0)) return 'l0';
  const l = lessons.find((x) => x.tier === tier);
  return l && !l.read ? l.id : null;
}

// co widać przy bloku; zdań nie pokazujemy, bo najpierw trzeba je zrozumieć ze słuchu
const blockLabels = (b) => (b.module === 'zdania' ? `${b.focus.length} do posłuchania` : b.focus.map((k) => brain.focusItem(b.module, k).label).join(' '));

// ---------- podpowiedź lokalna (bez AI, natychmiast) ----------
function localSuggestion(digest) {
  const S = tuning.get('now_session_size');
  const NEW = tuning.get('new_per_session');
  const cands = [];
  for (const deck of C.FLASH_DECKS) {
    if (require('./letters').vowelCompoundMastery() < 0.6 && deck === 'slowa') continue;
    const m = digest.modules[deck];
    // zdanie wraca dopiero po terminie, więc słabe, ale świeże, nie zajmują miejsca w rundzie
    const sentences = deck === 'zdania';
    const rows = sentences ? m.overdue : [...m.overdue, ...m.weakest];
    const focus = [...new Set(rows.map((r) => r.id))].slice(0, 8);
    const need = m.due_count + (sentences ? 0 : m.weak_count * 1.5);
    if (need > 0 && focus.length) {
      const worst = sentences ? null : m.weakest[0];
      cands.push({ module: deck, focus, need, max: sentences ? m.due_count : Infinity, labels: sentences ? ['zdania ze słuchu'] : rows.slice(0, 3).map((r) => r.label.split(' (')[0]), why: m.due_count ? `${m.due_count} czeka na powtórkę${worst ? `, najsłabiej: ${worst.label.split(' (')[0]}` : ''}` : 'najsłabsze karty' });
    }
  }
  const bSkills = digest.modules.batchim.skills.filter((s) => s.unlocked);
  const bWeak = bSkills
    .filter((s) => s.n > 0 && (s.mastery < 75 || (s.due_in_h !== null && s.due_in_h <= 0)))
    .sort((a, b) => a.mastery - b.mastery);
  if (bWeak.length) cands.push({ module: 'batchim', focus: bWeak.slice(0, 6).map((s) => s.key), need: bWeak.length * 1.5, labels: bWeak.slice(0, 3).map((s) => s.label), why: 'batchimy, które jeszcze się mylą' });

  cands.sort((a, b) => b.need - a.need);
  const picks = cands.slice(0, 3);
  // przeplatanie: batchim do domknięcia zawsze wchodzi (zamiast najmniej pilnej talii)
  const bCand = cands.find((c) => c.module === 'batchim');
  if (bCand && !picks.includes(bCand)) picks[Math.min(picks.length, 2)] = bCand;
  const blocks = [];

  // nowe: batchim w odblokowanym poziomie, którego jeszcze nie było, albo kolejne karty z talii
  const bNew = bSkills.filter((s) => !s.n).map((s) => s.key);
  const newBlocks = [];
  if (NEW > 0) {
    const bPick = bNew.slice(0, Math.ceil(NEW / 2));
    if (bPick.length) newBlocks.push({ module: 'batchim', focus: bPick, count: bPick.length * 3, why: `nowe w poziomie ${digest.modules.batchim.unlocked_tier}`, new: true });
    const deck = PEDAGOGIC_ORDER.find((d) => digest.modules[d].unseen > 0 && !(require('./letters').vowelCompoundMastery() < 0.6 && d === 'slowa'));
    const deckNew = NEW - bPick.length;
    if (deck && deckNew > 0) {
      const ids = digest.modules[deck].unseen_sample.map((x) => x.split('=')[0]).slice(0, deckNew);
      newBlocks.push({ module: deck, focus: ids, count: ids.length, why: 'nowe karty', new: true });
    }
  }
  // nowe zdania mają własny limit, niezależny od „nowych rzeczy”
  const seenSentences = C.deckStates('zdania').states;
  const freshSentences = C.loadDeck('zdania').map((z) => z.id).filter((id) => !seenSentences.get(id).n).slice(0, tuning.get('new_sentences'));
  if (freshSentences.length) newBlocks.push({ module: 'zdania', focus: freshSentences, count: freshSentences.length, why: 'posłuchaj i sprawdź, czy rozumiesz', new: true });
  const newTotal = newBlocks.reduce((s, b) => s + b.focus.length, 0); // ile nowych rzeczy
  const rest = Math.max(S - newBlocks.reduce((s, b) => s + b.count, 0), 8);
  const needSum = picks.reduce((s, c) => s + c.need, 0) || 1;
  // żaden moduł nie zjada całej rundy (max ~40%), reszta rozdzielona po równo
  const cap = Math.ceil(S * 0.4);
  const counts = picks.map((c) => Math.min(cap, c.max ?? Infinity, Math.max(5, Math.round((rest * c.need) / needSum))));
  let left = rest - counts.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0 && i < 50; i++) {
    const j = i % counts.length;
    if (counts[j] < Math.min(cap, picks[j]?.max ?? Infinity)) {
      counts[j] += 1;
      left -= 1;
    }
  }
  picks.forEach((c, i) => blocks.push({ module: c.module, focus: c.focus, count: counts[i], why: c.why, new: false }));
  blocks.push(...newBlocks);
  if (!blocks.some((b) => b.module !== 'zdania')) blocks.unshift({ module: 'samogloski', focus: [], count: S, why: 'na start', new: true });

  const weakLabels = picks.flatMap((c) => c.labels).slice(0, 4);
  const headline = weakLabels.length
    ? `Domykamy ${weakLabels.join(', ')}${newTotal ? ` + ${newTotal} nowych` : ''}`
    : newTotal
      ? `Wszystko się trzyma — idziemy dalej: ${newTotal} nowych`
      : 'Szybka runda powtórek';
  const due = C.FLASH_DECKS.reduce((s, d) => s + digest.modules[d].due_count, 0);
  const notes = [];
  if (due) notes.push(`${due} kart czeka na powtórkę — najpierw te, które czekają najdłużej.`);
  if (bWeak.length) notes.push(`Batchim do domknięcia: ${bWeak.slice(0, 5).map((s) => s.label).join(', ')}.`);
  if (newTotal) notes.push(`Nowe w tej rundzie: ${newBlocks.map((b) => `${C.MODULE_LABELS[b.module]} — ${blockLabels(b)}`).join('; ')}.`);
  const hasBatchim = blocks.some((b) => b.module === 'batchim');
  return {
    source: 'local',
    headline,
    notes,
    blocks,
    lesson: hasBatchim ? lessonFor(digest, digest.modules.batchim.unlocked_tier) : null,
  };
}

// ---------- mózg: wzorce z błędów → co ćwiczyć ----------
const MAX_PATTERNS = 3;
const MAX_TOKENS = 3000; // odpowiedź to ~300–600 tokenów; zapas na tryb myślenia
const TEMPERATURE = 0.4;

// stały tekst (bez liczb z danych) — DeepSeek trzyma go w cache, kolejne wywołania płacą za niego ~50× mniej
function coachSystem() {
  return `Jesteś „Mózgiem” aplikacji Korean Teacher — trenerem koreańskiego dla Polaka (początkujący).
Skrypt policzył już z dziennika odpowiedzi wzorce błędów (patterns) i ułożył rundę (plan). Rundy nie układasz od zera.
Twoje zadanie: wybrać 0–${MAX_PATTERNS} wzorce, których uczeń sam nie zauważy, nazwać je po ludzku i powiedzieć, co z nimi przećwiczyć teraz.
Dane (patterns): answers/acc = wszystkie odpowiedzi i % poprawnych; confusions = co z czym się myli (part: miejsce w sylabie, pair: pomylone dźwięki łacinką, dirs: w którą stronę, ∅ = brak głoski); spelled_not_said = czyta „jak napisane” zamiast „jak się mówi”; weak_rules = słabe batchimy i reguły wymowy; stubborn = karty, które mimo powtórek nie wchodzą (last: ostatnie wyniki, + dobrze, - źle, najnowszy na końcu); regressions = było dobrze, ostatnio źle (good_before: ile dobrych z rzędu, failed_in: typ zadania); slow = dobrze, ale z wahaniem (sec vs typical_sec); hear_vs_read = słuch vs czytanie; self_vs_test = samoocena na fiszkach vs test z wyborem; days_ago = ile dni temu. Wpisy mają module i keys — klucze do ćwiczenia.
Zasady:
- każdy wzorzec musi wynikać z liczb w patterns — przepisz je do "evidence" zwykłymi słowami, bez nazw pól (confusions, weak_rules, n=…), np. „4 pomyłki p↔m na końcu sylaby; ㅂ 60% dobrze”;
- łącz wpisy, które mówią o tym samym (np. ta sama pomyłka w confusions i w weak_rules);
- "practice.module" i "practice.focus" bierz WYŁĄCZNIE z module i keys wpisów, z których wynika wzorzec;
- mało danych = mniej wzorców (nawet 0); niczego nie wymyślaj;
- litery i słowa koreańskie przepisuj dokładnie z danych;
- po polsku, krótko, na „Ty”, bez żargonu.
Zwróć WYŁĄCZNIE JSON:
{"headline": "max 90 znaków — co teraz ćwiczymy i po co", "patterns": [{"pattern": "max 100 znaków — co się powtarza", "evidence": "max 140 znaków — liczby z danych zwykłymi słowami", "practice": {"module": "batchim", "focus": ["ㄷ", "ㄱ"], "why": "max 80 znaków — jak to przećwiczyć"}}]}`;
}

// wszystko, co widzi model: wzorce ze skryptu + co skrypt już zaplanował
function coachInput(now = Date.now(), local = localSuggestion(brain.buildDigest(now))) {
  return {
    now: brain.localHuman(now),
    patterns: P.scanStore(now),
    plan: local.blocks.map((b) => `${C.MODULE_LABELS[b.module] || b.module}${b.new ? ' (nowe)' : ''}: ${blockLabels({ ...b, focus: b.focus.slice(0, 6) })}`),
  };
}

function sanitize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Pusta odpowiedź modelu');
  const patterns = [];
  for (const p of (Array.isArray(raw.patterns) ? raw.patterns : []).slice(0, MAX_PATTERNS)) {
    const pattern = str(p && p.pattern, 140);
    if (!pattern) continue;
    const pr = p.practice && typeof p.practice === 'object' ? p.practice : {};
    const module = brain.normalizeModule(pr.module);
    const resolve = module && brain.makeKeyResolver(module);
    const focus = resolve ? [...new Set((Array.isArray(pr.focus) ? pr.focus : []).map(resolve).filter(Boolean))].slice(0, 6) : [];
    patterns.push({ pattern, evidence: str(p.evidence, 240), practice: focus.length ? { module, focus, why: str(pr.why, 120) } : null });
  }
  return { headline: str(raw.headline, 120), patterns };
}

// runda = ćwiczenia z wzorców (na początek) + plan skryptu; długość wyrównuje training.startSession
function compose(clean, local) {
  const count = Math.max(4, Math.round(tuning.get('now_session_size') * 0.2));
  const fromPatterns = clean.patterns
    .filter((p) => p.practice)
    .slice(0, 2)
    .map((p) => ({ module: p.practice.module, focus: p.practice.focus, count, why: p.practice.why || p.pattern, new: false, pattern: true }));
  return { headline: clean.headline || local.headline, notes: [], patterns: clean.patterns, blocks: [...fromPatterns, ...local.blocks], lesson: local.lesson };
}

function auditSuggestion(c, context) {
  return T.audit([['headline', c.headline], ...c.patterns.map((p, i) => [`patterns.${i}`, `${p.pattern} ${p.evidence} ${p.practice ? p.practice.why : ''}`])], { context });
}

function fixRequest(issues) {
  return `W tej odpowiedzi są błędy w tekście: ${issues.map((i) => `${i.field}: ${i.problems.join(', ')} („${i.text}”)`).join('; ')}.
Zwróć cały JSON jeszcze raz, poprawnie: litery koreańskie pisz dokładnie tak jak w danych (np. ㅓ, ㄷ, ㅌ), bez encji HTML i bez słów, których nie ma w danych.`;
}

// gdy po poprawce dalej coś nie gra: wzorce z błędami wypadają, nagłówek bierzemy z planu skryptu
function scrub(c, issues) {
  const bad = new Set(issues.map((i) => i.field));
  return { headline: bad.has('headline') ? '' : c.headline, patterns: c.patterns.filter((_, i) => !bad.has(`patterns.${i}`)) };
}

function save(s) {
  const h = store.loadHistory();
  h.suggestions = h.suggestions || [];
  const full = { id: store.newId('n'), ts: Date.now(), answers_total: store.loadAttempts().length, ...s };
  h.suggestions.push(full);
  if (h.suggestions.length > 60) h.suggestions = h.suggestions.slice(-60);
  store.saveHistory(h);
  return full;
}

async function think(reason = 'ręcznie') {
  if (runtime.thinking) throw Object.assign(new Error('Mózg już myśli nad podpowiedzią — chwilka.'), { status: 409 });
  const cfg = llm.getConfig();
  if (!cfg.api_key) throw Object.assign(new Error(cfg.blocked_reason || `Brak klucza ${cfg.label} — wklej go w Ustawieniach.`), { status: 400 });
  runtime.thinking = true;
  runtime.started_at = Date.now();
  try {
    const now = Date.now();
    const local = localSuggestion(brain.buildDigest(now));
    const input = coachInput(now, local);
    if (!P.hasFindings(input.patterns)) throw Object.assign(new Error('Za mało błędów, żeby szukać wzorców — poćwicz, a mózg będzie miał z czego wnioskować.'), { status: 400 });
    const messages = [
      { role: 'system', content: coachSystem() },
      { role: 'user', content: `Dane ucznia:\n${JSON.stringify(input)}` },
    ];
    const context = JSON.stringify(input) + store.loadAttempts().map((a) => a.chosen || '').join(' ');
    let r = await llm.chatJson({ messages, maxTokens: MAX_TOKENS, temperature: TEMPERATURE });
    let clean = sanitize(r.json);
    let check = auditSuggestion(clean, context);
    const text_check = { retried: false, issues: check.issues };
    if (!check.ok) {
      // model czasem psuje znaki (ㅓ → ə) albo wymyśla słowa — jedna poprawka, potem wypada to, co złe
      text_check.retried = true;
      const r2 = await llm.chatJson({ messages: [...messages, { role: 'assistant', content: r.content.slice(0, 6000) }, { role: 'user', content: fixRequest(check.issues) }], maxTokens: MAX_TOKENS, temperature: TEMPERATURE });
      r = { ...r2, ms: r.ms + r2.ms, usage: llm.addUsage(r.usage, r2.usage) };
      clean = sanitize(r2.json);
      check = auditSuggestion(clean, context);
      text_check.issues_after_retry = check.issues;
    }
    if (!check.ok) clean = scrub(clean, check.issues);
    const s = save({ source: 'ai', by: cfg.label, model: r.model, reason, duration_ms: r.ms, usage: r.usage, text_check, ...compose(clean, local) });
    runtime.last_error = null;
    return s;
  } catch (err) {
    runtime.last_error = { at: Date.now(), message: err.message };
    throw err;
  } finally {
    runtime.thinking = false;
    runtime.started_at = null;
  }
}

// w tle, bez czekania — z bezpiecznikiem na błędy
function kick(reason) {
  const cfg = llm.getConfig();
  if (!cfg.api_key || !cfg.auto_analysis || runtime.thinking || review.runtime.reviewing) return false;
  if (runtime.last_error && Date.now() - runtime.last_error.at < 10 * 60 * 1000) return false;
  think(`auto:${reason}`)
    .then((s) => console.log(`[mózg] na teraz: ${s.headline}`))
    .catch((e) => console.warn(`[mózg] podpowiedź nie wyszła: ${e.message}`));
  return true;
}

function latest() {
  const h = store.loadHistory();
  return (h.suggestions || [])[(h.suggestions || []).length - 1] || null;
}

// aktualna podpowiedź; nieświeża → lokalna od ręki + mózg w tle
function current({ autoKick = true } = {}) {
  const now = Date.now();
  let s = latest();
  if (isStale(s, now)) s = save(localSuggestion(brain.buildDigest(now)));
  if (autoKick && s.source === 'local') kick('wejście');
  return s;
}

function byId(id) {
  const h = store.loadHistory();
  return (h.suggestions || []).find((s) => s.id === id) || null;
}

function decorate(s) {
  if (!s) return null;
  return {
    ...s,
    usage: undefined,
    blocks: s.blocks.map((b) => ({ ...b, label: C.MODULE_LABELS[b.module] || b.module, focus_items: b.module === 'zdania' ? [] : b.focus.map((k) => brain.focusItem(b.module, k)) })),
    lesson_info: s.lesson ? lessonInfo(s.lesson) : null,
    answers_since: attemptsSince(s.ts),
  };
}

function lessonInfo(id) {
  const t = C.loadKnowledge().topics.find((x) => x.id === 'batchim');
  const l = t && t.lessons.find((x) => x.id === id);
  return l ? { id: l.id, title: l.title, minutes: l.minutes, read: Boolean(l.read_at) } : null;
}

function status() {
  const s = current();
  const cfg = llm.getConfig();
  return {
    suggestion: decorate(s),
    thinking: runtime.thinking,
    thinking_for_s: runtime.started_at ? Math.round((Date.now() - runtime.started_at) / 1000) : null,
    has_key: Boolean(cfg.api_key),
    auto: Boolean(cfg.auto_analysis),
    model: cfg.model,
    by: cfg.label,
    last_error: runtime.last_error,
  };
}

module.exports = { current, status, think, kick, byId, decorate, localSuggestion, sanitize, coachInput, coachSystem, runtime, isStale };

// Przegląd mózgu — zasada projektu: mózg (DeepSeek albo MiMo) obserwuje ucznia, stroi aplikację i proponuje jej rozwój.
// Cel nadrzędny: optymalizować proces nauki koreańskiego ucznia.
//
//  obserwacje  → widoczne w zakładce „Obserwacje”
//  tuning      → ustawienia nauki zmieniane od razu (w granicach z lib/tuning.js, z dziennikiem i „Cofnij”)
//  propozycje  → lista rozwoju aplikacji; każda rozbudowa aplikacji zaczyna się od niej (README.md → „Zasada projektu”)

const fs = require('fs');
const path = require('path');
const store = require('./store');
const brain = require('./brain');
const llm = require('./llm');
const P = require('./patterns');
const tuning = require('./tuning');
const T = require('./textcheck');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const WINDOW_DAYS = 21;
const runtime = { reviewing: false, last_error: null };

const TYPE_PL = { flash: 'fiszka', sound: 'jak brzmi końcówka', read: 'jak to brzmi na głos', same: 'czy brzmią tak samo' };
const KINDS = ['ćwiczenie', 'treść', 'wiedza', 'plan', 'interfejs', 'inne'];
const PRIORITIES = ['wysoki', 'średni', 'niski'];
const STATUSES = ['nowa', 'do zrobienia', 'wdrożona', 'odrzucona'];

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : null);
const sec = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);

// ---------- co aplikacja już umie (żeby mózg nie proponował rzeczy, które są) ----------
const APP_FEATURES = [
  'Z zajęć: datowane lekcje z kursu, krótkie zasady i przykłady; czytanie i rozpoznawanie słuchowe tylko z danej lekcji; sprawdzanie na serwerze, zapis po każdej odpowiedzi i wznowienie po odświeżeniu, powtórka samych błędów, osobne oznaczanie przeczytania i wykonania pracy domowej. Dostępne niezależnie od egzaminów ogólnej ścieżki.',
  'Fiszki: samogłoski, spółgłoski, połączenia, słówka — przycisk „zapamiętane / nie wiem”, audio ElevenLabs',
  'Zdania ze słuchu (talia „zdania”): przód karty to sam dźwięk całego zdania, tył to tekst, tłumaczenie, słowa do odsłuchania i uwaga; samoocena „rozumiem / nie rozumiem” po odwróceniu; najpierw zdania z zajęć; osobny limit nowych (new_sentences) także w „Na teraz”',
  'Powtórki rozłożone w czasie (pudełka Leitnera + średnia ważona); 7× zapamiętane → karta znika na 24 h',
  'Batchim: 3 typy ćwiczeń (jak brzmi końcówka — odpowiedzi k/n/t/l/m/p/ng; jak to brzmi na głos — odpowiedzi łacinką; czy dwie sylaby brzmią tak samo), 5 poziomów odblokowywanych progiem',
  'Wiedza: 7 lekcji batchimu (poziomy 0–5 + ściąga) z klikanymi przykładami i przyciskiem „Ćwicz ten poziom”; przy błędzie przycisk „Zasada” otwiera lekcję',
  'Gramatyka (13 tematów) i tablica alfabetu',
  'Strona główna „Na teraz”: skrypt z całej historii układa rundę (zaległe + słabe + dawka nowego) — bez grafiku, uczeń wchodzi, kiedy ma wenę',
  'Wzorce błędów liczone skryptem (lib/patterns.js): co z czym się myli (np. końcówka p↔m w różnych słowach), czytanie „jak napisane”, słabe reguły, karty oporne na powtórki, regresje, wahanie, słuch vs czytanie, samoocena vs test; mózg nazywa 1–3 z nich i dokłada ich ćwiczenie na początek „Na teraz”',
  'Sesja „Na teraz”: intensywna, mieszana runda (moduły przeplatane), tryb skupienia bez menu, licznik serii, auto-dźwięk, szybkie przejście po dobrej odpowiedzi TYLKO przy zadaniach bez dźwięku (z dźwiękiem i po fiszce czeka na „Przejdź do następnej”, żeby dało się odsłuchać), „Jeszcze runda”',
  'Runda „Na teraz” zaczyna się rozgrzewką: 2 najsłabsze karty (opanowanie < 30%) na pozycjach 1 i 3',
  'Mózg (DeepSeek Flash albo MiMo): ten przegląd (obserwacje, strojenie ustawień, propozycje rozwoju)',
  'Statystyki postępów, ciemny motyw, działa lokalnie (localhost)',
  '„Orzech do zgryzienia”: runda „Na teraz” i batchim zaczynają się od kilku słów z głoskami, które sprawiają problem — ale nie sesja talii liter (samogłoski, spółgłoski, połączenia). W fazie liter (dwuznaki poniżej 60%) „Na teraz” nie dokłada słówek.',
  'Dwuznaki samogłoskowe: osobno „Ucz się” (przykłady, bez oceniania) i „Sprawdź” (tylko te 11 znaków, bez słówek). Lektor czyta lekcje gramatyki, Wiedzy i kartę dwuznaku (osobny głos, cache).',
  'Ścieżka rozdziałów (data/chapters.json): kolejne rozdziały odblokowują się przez egzamin zaliczeniowy (≥80%, pytania z wyborem, bez podpowiedzi); po zaliczeniu karty rozdziału zostają tylko jako powtórki; NOWE karty tylko z otwartych rozdziałów',
  'Dwa tory: „Czytanie” (alfabet 1–3 → batchim 1–5) i „Słowa i zwroty” (Przetrwanie od pierwszego dnia → słowa z poznanych liter → tematy: kolory, liczby, rodzina, jedzenie); talia „frazy” (24 zwroty) i słówka tematyczne w slowa.json (pole topic)',
  'Diagnoza na starcie (pierwszy kafelek): następny rozdział, słabe punkty z całej historii (karty + batchim, z celnością), liczniki; przyciski „Nadrabiam słabości” (auto-ćwiczenie z samych błędów) i „Sprawdzian pamięci”',
  '„Sprawdzian pamięci” na starcie każdej sesji nauki (faza „powtorka”, pytania z wyborem z widzianych kart, bez podpowiedzi; wielkość w Ustawieniach recall_size)',
  'Egzaminy rozdziałów: pytania budowane z materiału rozdziału (litery → dźwięk, słowa/zwroty → znaczenie, batchim → ćwiczenia), odpowiedzi liczą się do modelu pamięci; wyniki w historii (history.exams)',
];

// ---------- dane o zachowaniu ucznia (pomyłki i trudne karty liczy lib/patterns.js) ----------
function behaviorDigest(now = Date.now()) {
  const since = now - WINDOW_DAYS * DAY;
  const attempts = store.loadAttempts().filter((a) => a.ts >= since);

  // skuteczność i tempo per typ ćwiczenia
  const byType = new Map();
  for (const a of attempts) {
    const key = `${a.mod}|${a.type || 'flash'}`;
    const g = byType.get(key) || { module: a.mod, type: a.type || 'flash', n: 0, ok: 0, msOk: [], msBad: [] };
    g.n += 1;
    if (a.ok) g.ok += 1;
    if (a.ms > 0 && a.ms < 120000) (a.ok ? g.msOk : g.msBad).push(a.ms);
    byType.set(key, g);
  }
  const by_exercise = [...byType.values()].map((g) => ({
    module: g.module,
    type: TYPE_PL[g.type] || g.type,
    n: g.n,
    acc: pct(g.ok, g.n),
    median_s_ok: sec(median(g.msOk)),
    median_s_wrong: sec(median(g.msBad)),
  }));

  // sesje: czy kończy, jak długie, o której
  const h = store.loadHistory();
  const sess = h.sessions.filter((s) => s.started_at >= since && s.total > 0);
  const started = sess.length;
  const finished = sess.filter((s) => s.answered / s.total >= 0.9).length;
  const dropped = sess.filter((s) => s.answered > 0 && s.answered / s.total < 0.6);
  const sits = brain.sittings().filter((s) => s.start >= since);
  const hours = {};
  for (const s of sits) {
    const hr = new Date(s.start).getHours();
    hours[hr] = (hours[hr] || 0) + 1;
  }
  const days = new Set(sits.map((s) => new Date(s.start).toDateString()));

  return {
    window_days: WINDOW_DAYS,
    answers: attempts.length,
    accuracy: pct(attempts.filter((a) => a.ok).length, attempts.length),
    by_exercise,
    sessions: {
      started,
      finished_90pct: finished,
      dropped_before_60pct: dropped.map((s) => ({ title: s.title, answered: s.answered, total: s.total })),
      not_started: sess.filter((s) => s.answered === 0).length,
    },
    sittings_per_hour: hours,
    active_days: days.size,
  };
}

// skutki wcześniejszych zmian ustawień: skuteczność przed i po
function tuningEffects(now = Date.now()) {
  const h = store.loadHistory();
  const attempts = store.loadAttempts();
  return (h.tuning_log || []).slice(-10).map((e) => {
    const before = attempts.filter((a) => a.ts < e.ts && a.ts >= e.ts - 7 * DAY);
    const after = attempts.filter((a) => a.ts >= e.ts);
    return {
      id: e.id,
      when_days_ago: Math.round(((now - e.ts) / DAY) * 10) / 10,
      param: e.param,
      from: e.from,
      to: e.to,
      status: e.status,
      why: e.why,
      acc_before: pct(before.filter((a) => a.ok).length, before.length),
      n_before: before.length,
      acc_after: pct(after.filter((a) => a.ok).length, after.length),
      n_after: after.length,
    };
  });
}

function reviewInput(now = Date.now()) {
  const h = store.loadHistory();
  const digest = brain.buildDigest(now);
  delete digest.catalog;
  const prev = (h.reviews || [])[h.reviews?.length - 1];
  return {
    goal: 'Optymalizować proces nauki koreańskiego tego ucznia.',
    app_features: APP_FEATURES,
    progress: digest,
    behavior: behaviorDigest(now),
    patterns: P.scanStore(now),
    settings: tuning.describe().map((p) => ({ param: p.key, label: p.label, value: p.value, min: p.min, max: p.max, step: p.step, default: p.default, needs_user_ok: Boolean(p.needs_ok) })),
    settings_changes: tuningEffects(now),
    proposals_so_far: (h.proposals || []).slice(-25).map((p) => ({ id: p.id, title: p.title, kind: p.kind, status: p.status, note: p.note || undefined, age_days: Math.round((now - p.ts) / DAY) })),
    previous_review: prev ? { when_days_ago: Math.round(((now - prev.ts) / DAY) * 10) / 10, headline: prev.headline } : null,
  };
}

const REVIEW_SYSTEM = `Jesteś „Mózgiem” aplikacji Korean Teacher i jednocześnie jej współprojektantem.
ZASADA PROJEKTU: Twoim celem jest optymalizacja procesu nauki koreańskiego tego jednego ucznia (Polak, początkujący). Obserwujesz go, stroisz aplikację i mówisz, co w niej zbudować. Twoje propozycje są listą, od której zaczyna się każda rozbudowa aplikacji — więc pisz je tak, żeby programista mógł je od razu wdrożyć.

Robisz PRZEGLĄD na podstawie danych (JSON):
- progress: postępy w modułach, rytm i odstępy między sesjami, plan, przeczytane lekcje;
- behavior: zachowanie z ostatnich tygodni — skuteczność i tempo w każdym typie ćwiczeń, porzucone sesje, pory nauki;
- patterns: wzorce błędów policzone skryptem z całej historii — co z czym się myli (confusions), czytanie „jak napisane” (spelled_not_said), słabe reguły (weak_rules), karty oporne na powtórki (stubborn), regresje, wahanie (slow), słuch vs czytanie, samoocena vs test;
- settings: ustawienia nauki, które możesz zmienić (z granicami);
- settings_changes: Twoje wcześniejsze zmiany ze skutecznością przed i po;
- proposals_so_far: wcześniejsze propozycje i ich status (nowa / do zrobienia / wdrożona / odrzucona);
- app_features: co aplikacja już ma.

Zasady:
1. Każda obserwacja musi wynikać z liczb w danych — podaj je w "evidence". Szukaj wzorców, których uczeń sam nie widzi (np. typ błędu, pora dnia, długość sesji vs skuteczność, porzucanie, czytanie „literka po literce”).
2. "tuning": zmieniaj ustawienia tylko, gdy dane to uzasadniają (0–3 zmiany, małe kroki, w granicach min–max). Przy małej ilości danych (mniej niż ~40 odpowiedzi) — nie zmieniaj nic i napisz, czego brakuje.
3. "proposals": 0–3 NOWE pomysły na rozwój aplikacji, które najbardziej pomogą w nauce. Nie powtarzaj tego, co jest w app_features ani w proposals_so_far (chyba że wdrożona propozycja nie zadziałała — wtedy powiedz to w "previous_effects"). Każda propozycja: konkretny problem z danych → konkretne rozwiązanie → jak zmierzymy, że działa.
4. Jeśli proponujesz treść (słowa, przykłady, wyjaśnienia), wpisz ją gotową w "content" — programista jej użyje (koreański zostanie sprawdzony z regułami wymowy przed wdrożeniem).
5. Pisz po polsku, prosto, bez żargonu, zwracaj się do ucznia na „Ty”.

Zwróć WYŁĄCZNIE JSON:
{
  "headline": "max 100 znaków — najważniejszy wniosek z przeglądu",
  "observations": [ { "title": "krótko", "detail": "1–2 zdania", "evidence": "liczby z danych" } ],
  "tuning": [ { "param": "klucz z settings", "value": 0, "why": "krótko, z liczbami" } ],
  "proposals": [ { "title": "krótko", "kind": "ćwiczenie | treść | wiedza | plan | interfejs | inne", "priority": "wysoki | średni | niski", "problem": "co widać w danych", "idea": "co zbudować — konkretnie", "measure": "po czym poznamy, że działa", "content": "opcjonalnie: gotowa treść do użycia" } ],
  "previous_effects": "1–2 zdania: czy wcześniejsze zmiany i wdrożone propozycje pomogły (albo: za mało danych)"
}
"observations": 2–5 pozycji.`;

// ---------- zapis ----------
const normTitle = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function sanitizeReview(j, existing) {
  const observations = (Array.isArray(j.observations) ? j.observations : [])
    .map((o) => (typeof o === 'string' ? { title: str(o, 120), detail: '', evidence: '' } : { title: str(o.title, 120), detail: str(o.detail, 400), evidence: str(o.evidence, 300) }))
    .filter((o) => o.title)
    .slice(0, 5);
  const known = new Set(existing.map((p) => normTitle(p.title)));
  const proposals = (Array.isArray(j.proposals) ? j.proposals : [])
    .map((p) => ({
      title: str(p.title, 120),
      kind: KINDS.includes(p.kind) ? p.kind : 'inne',
      priority: PRIORITIES.includes(p.priority) ? p.priority : 'średni',
      problem: str(p.problem, 500),
      idea: str(p.idea, 900),
      measure: str(p.measure, 300),
      content: str(p.content, 3000),
    }))
    .filter((p) => p.title && p.idea && !known.has(normTitle(p.title)))
    .slice(0, 3);
  const changes = (Array.isArray(j.tuning) ? j.tuning : []).filter((t) => t && tuning.PARAMS[t.param]).slice(0, 3);
  return {
    headline: str(j.headline, 140) || 'Przegląd nauki',
    observations,
    proposals,
    changes,
    previous_effects: str(j.previous_effects, 500),
  };
}

function auditReview(c, context) {
  const fields = [['headline', c.headline], ['previous_effects', c.previous_effects]];
  c.observations.forEach((o, i) => fields.push([`obs.${i}`, `${o.title} ${o.detail} ${o.evidence}`]));
  c.proposals.forEach((p, i) => {
    fields.push([`prop.${i}`, `${p.title} ${p.problem} ${p.measure}`]);
    // pomysł i treść mogą wnosić nowe słowa (to propozycja na przyszłość) — sprawdzamy tylko znaki
    fields.push([`prop.${i}`, `${p.idea} ${p.content}`, { checkWords: false }]);
  });
  c.changes.forEach((t, i) => fields.push([`tuning.${i}`, String(t.why || '')]));
  return T.audit(fields, { context });
}

function scrubReview(c, issues) {
  const bad = new Set(issues.map((i) => i.field));
  return {
    ...c,
    headline: bad.has('headline') ? 'Przegląd nauki' : c.headline,
    previous_effects: bad.has('previous_effects') ? '' : c.previous_effects,
    observations: c.observations.filter((_, i) => !bad.has(`obs.${i}`)),
    proposals: c.proposals.filter((_, i) => !bad.has(`prop.${i}`)),
    changes: c.changes.map((t, i) => (bad.has(`tuning.${i}`) ? { ...t, why: 'zmiana od mózgu (uzasadnienie miało błędy w tekście)' } : t)),
  };
}

async function runReview(reason = 'ręcznie') {
  if (runtime.reviewing) throw Object.assign(new Error('Przegląd już trwa.'), { status: 409 });
  const cfg = llm.getConfig();
  if (!cfg.api_key) throw Object.assign(new Error(cfg.blocked_reason || `Brak klucza ${cfg.label} — wklej go w Ustawieniach.`), { status: 400 });
  runtime.reviewing = true;
  try {
    const now = Date.now();
    const input = reviewInput(now);
    const messages = [
      { role: 'system', content: REVIEW_SYSTEM },
      { role: 'user', content: `Teraz: ${input.progress.now}\nDane:\n${JSON.stringify(input)}` },
    ];
    const context = JSON.stringify(input) + store.loadAttempts().map((a) => a.chosen || '').join(' ');
    const h0 = store.loadHistory();
    let r = await llm.chatJson({ messages, maxTokens: 12000, temperature: 0.4 });
    let clean = sanitizeReview(r.json || {}, h0.proposals || []);
    let check = auditReview(clean, context);
    const text_check = { retried: false, issues: check.issues };
    if (!check.ok) {
      text_check.retried = true;
      const fix = `W tej odpowiedzi są błędy w tekście: ${check.issues.map((i) => `${i.field}: ${i.problems.join(', ')} („${i.text}”)`).join('; ')}.
Zwróć cały JSON jeszcze raz, poprawnie: litery koreańskie pisz dokładnie tak jak w danych (np. ㅓ, ㄷ, ㅌ), bez encji HTML i bez słów, których nie ma w danych (nowe słowa wolno tylko w polu "content").`;
      const r2 = await llm.chatJson({ messages: [...messages, { role: 'assistant', content: r.content.slice(0, 8000) }, { role: 'user', content: fix }], maxTokens: 12000, temperature: 0.4 });
      r = { ...r2, ms: r.ms + r2.ms, usage: llm.addUsage(r.usage, r2.usage) };
      clean = sanitizeReview(r2.json || {}, h0.proposals || []);
      check = auditReview(clean, context);
      text_check.issues_after_retry = check.issues;
    }
    if (!check.ok) clean = scrubReview(clean, check.issues);
    const id = store.newId('r');
    const applied = tuning.propose(clean.changes, { source: 'mimo', review_id: id });

    const h = store.loadHistory();
    h.reviews = h.reviews || [];
    h.proposals = h.proposals || [];
    const proposals = clean.proposals.map((p) => ({ id: store.newId('m'), ts: now, review_id: id, status: 'nowa', ...p }));
    h.proposals.push(...proposals);
    if (h.proposals.length > 100) h.proposals = h.proposals.slice(-100);
    const review = {
      id,
      ts: now,
      reason,
      model: r.model,
      headline: clean.headline,
      observations: clean.observations,
      previous_effects: clean.previous_effects,
      tuning_ids: applied.map((e) => e.id),
      proposal_ids: proposals.map((p) => p.id),
      answers_seen: input.behavior.answers,
      text_check,
      usage: r.usage,
      duration_ms: r.ms,
    };
    h.reviews.push(review);
    if (h.reviews.length > 30) h.reviews = h.reviews.slice(-30);
    store.saveHistory(h);
    runtime.last_error = null;
    exportMarkdown();
    return review;
  } catch (err) {
    runtime.last_error = { at: Date.now(), message: err.message };
    throw err;
  } finally {
    runtime.reviewing = false;
  }
}

function setProposalStatus(id, statusName, note) {
  if (!STATUSES.includes(statusName)) throw Object.assign(new Error(`Status musi być jednym z: ${STATUSES.join(', ')}`), { status: 400 });
  const h = store.loadHistory();
  const p = (h.proposals || []).find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('Nie ma takiej propozycji'), { status: 404 });
  p.status = statusName;
  p.status_at = Date.now();
  if (typeof note === 'string' && note.trim()) p.note = note.trim().slice(0, 500);
  store.saveHistory(h);
  exportMarkdown();
  return p;
}

function decideTuning(id, action) {
  const e = tuning.decide(id, action);
  exportMarkdown();
  return e;
}

// ---------- automat: „co jakiś czas” ----------
function shouldAutoReview(now = Date.now()) {
  const cfg = llm.getConfig();
  if (!cfg.api_key || !cfg.auto_analysis || runtime.reviewing || require('./coach').runtime.thinking) return false;
  if (runtime.last_error && now - runtime.last_error.at < 60 * 60 * 1000) return false;
  const h = store.loadHistory();
  const last = (h.reviews || [])[h.reviews?.length - 1];
  const lastTs = last ? last.ts : 0;
  const fresh = h.sessions.filter((s) => s.answered > 0 && (s.last_ts || s.started_at) > lastTs).length;
  if (!last) return fresh >= 3;
  if (now - lastTs < 20 * HOUR) return false;
  return fresh >= 4 || (fresh >= 1 && now - lastTs >= 3 * DAY);
}

function maybeAutoReview(reason) {
  if (!shouldAutoReview()) return false;
  runReview(`auto:${reason}`)
    .then((r) => console.log(`[mózg] przegląd: ${r.headline}`))
    .catch((e) => console.warn(`[mózg] przegląd nie wyszedł: ${e.message}`));
  return true;
}

// ---------- odczyt ----------
function status() {
  const h = store.loadHistory();
  const reviews = h.reviews || [];
  const review = reviews[reviews.length - 1] || null;
  const proposals = [...(h.proposals || [])].reverse();
  const cfg = llm.getConfig();
  // ostatnie wzorce nazwane przez mózg (liczone przy „Na teraz”)
  const withPatterns = [...(h.suggestions || [])].reverse().find((s) => s.patterns && s.patterns.length);
  return {
    reviewing: runtime.reviewing,
    last_error: runtime.last_error,
    has_key: Boolean(cfg.api_key),
    brain: cfg.label,
    patterns: withPatterns ? { ts: withPatterns.ts, by: withPatterns.by, model: withPatterns.model, patterns: withPatterns.patterns } : null,
    review,
    reviews_count: reviews.length,
    proposals,
    open_proposals: proposals.filter((p) => p.status === 'nowa' || p.status === 'do zrobienia').length,
    settings: tuning.describe(),
    tuning_log: [...(h.tuning_log || [])].reverse().slice(0, 30),
    pending_tuning: (h.tuning_log || []).filter((e) => e.status === 'czeka na zgodę').length,
  };
}

// czytelna lista dla każdego, kto rozwija aplikację (człowiek, agent) — db/ jest poza gitem
function exportMarkdown() {
  const s = status();
  const fmt = (ts) => new Date(ts).toLocaleString('pl-PL');
  const lines = [
    '# Propozycje mózgu — od tego zaczyna się każda rozbudowa aplikacji',
    '',
    'Zasada projektu (README.md → „Zasada projektu”): Mózg obserwuje naukę, stroi ustawienia i proponuje rozwój. Cel: optymalizować naukę koreańskiego ucznia.',
    'Kolejność: „do zrobienia” (uczeń chce) → „nowa” (jeszcze nie oceniona). Po wdrożeniu: `npm run mimo -- wdrozone <id> "co zrobiono"`.',
    '',
  ];
  if (s.review) {
    lines.push(`## Ostatni przegląd — ${fmt(s.review.ts)}`, '', `**${s.review.headline}**`, '');
    for (const o of s.review.observations) lines.push(`- **${o.title}** — ${o.detail}${o.evidence ? ` _(${o.evidence})_` : ''}`);
    if (s.review.previous_effects) lines.push('', `Skutki wcześniejszych zmian: ${s.review.previous_effects}`);
    lines.push('');
  }
  for (const group of ['do zrobienia', 'nowa', 'wdrożona', 'odrzucona']) {
    const ps = s.proposals.filter((p) => p.status === group);
    if (!ps.length) continue;
    lines.push(`## ${group[0].toUpperCase()}${group.slice(1)} (${ps.length})`, '');
    for (const p of ps) {
      lines.push(`### ${p.title}  \`${p.id}\``, `${p.kind} · priorytet ${p.priority} · ${fmt(p.ts)}`, '');
      if (group === 'wdrożona' || group === 'odrzucona') {
        if (p.note) lines.push(`Notatka: ${p.note}`, '');
        continue;
      }
      lines.push(`- **Problem:** ${p.problem}`, `- **Pomysł:** ${p.idea}`, `- **Miara:** ${p.measure}`);
      if (p.content) lines.push('- **Treść od mózgu (sprawdzić przed użyciem):**', '', '```', p.content, '```');
      lines.push('');
    }
  }
  if (s.tuning_log.length) {
    lines.push('## Zmiany ustawień nauki', '');
    for (const e of s.tuning_log) lines.push(`- ${fmt(e.ts)} · ${tuning.PARAMS[e.param]?.label || e.param}: ${e.from} → ${e.to} · ${e.status} · ${e.why}`);
  }
  fs.writeFileSync(path.join(store.DB_DIR, 'mimo-propozycje.md'), lines.join('\n') + '\n');
}

module.exports = { runReview, maybeAutoReview, shouldAutoReview, status, setProposalStatus, decideTuning, reviewInput, behaviorDigest, sanitizeReview, exportMarkdown, runtime, STATUSES };

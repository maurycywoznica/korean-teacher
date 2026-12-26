// Ścieżka rozdziałów: katalog (data/chapters.json), statusy (zaliczony / następny / otwarty /
// zablokowany), egzaminy zaliczeniowe i zasada „nowe karty tylko z otwartych rozdziałów”.
// Po zaliczeniu rozdziału jego karty zostają wyłącznie jako powtórki.

const store = require('./store');
const C = require('./content');
const M = require('./model');
const Q = require('./questions');

function defs() {
  return C.readDataFile('chapters.json').chapters;
}
function tracks() {
  return C.readDataFile('chapters.json').tracks;
}

function chState() {
  const db = store.loadProgress();
  db.chapters = db.chapters || {};
  return db.chapters;
}
function saveChState(st) {
  const db = store.loadProgress();
  db.chapters = st;
  store.saveProgress(db);
}

function isPassed(id, st = chState()) {
  return Boolean(st[id]?.passed_at);
}
function isUnlocked(ch, st = chState()) {
  return Boolean(ch.always_open) || (ch.requires || []).every((r) => isPassed(r, st));
}

// czy zakres rozdziału obejmuje daną kartę talii
function inScope(deck, item, scope) {
  if (!scope || scope.deck !== deck) return false;
  if (scope.kind && item.kind !== scope.kind) return false;
  if (deck !== 'slowa') return true;
  return (item.topic || null) === (scope.topic || null);
}

function chapterOf(deck, item) {
  for (const ch of defs()) {
    if (ch.scope?.module) continue;
    if (inScope(deck, item, ch.scope)) return ch;
  }
  return null;
}

// nowe karty (nigdy nie widziane) — tylko z rozdziałów otwartych i niezaliczonych;
// widziane karty zawsze mogą wrócić jako powtórki (karty po zaliczeniu = tylko powtórki)
function eligible(deck, item, seen) {
  const ch = chapterOf(deck, item);
  if (!ch) return true;
  if (seen) return true;
  const st = chState();
  return isUnlocked(ch, st) && !isPassed(ch.id, st);
}

function currentChapters(st = chState()) {
  const out = [];
  for (const track of tracks()) {
    const list = defs().filter((c) => c.track === track.id).sort((a, b) => a.order - b.order);
    const next = list.find((c) => !isPassed(c.id, st) && isUnlocked(c, st));
    if (next) out.push(next);
  }
  return out;
}

function maxBatchimTier(st = chState()) {
  let tier = 1;
  for (const ch of defs()) {
    if (ch.scope?.module !== 'batchim') continue;
    if (isUnlocked(ch, st)) tier = Math.max(tier, ch.scope.tier);
  }
  return tier;
}

function scopeCount(scope) {
  if (scope.module === 'batchim') return Q.batchimKeysForTier(scope.tier).length;
  return C.loadDeck(scope.deck).filter((it) => inScope(scope.deck, it, scope)).length;
}

function statusList() {
  const st = chState();
  return tracks().map((track) => {
    const list = defs()
      .filter((c) => c.track === track.id)
      .sort((a, b) => a.order - b.order)
      .map((ch) => {
        const passed = isPassed(ch.id, st);
        const unlocked = isUnlocked(ch, st);
        const current = currentChapters(st).some((c) => c.id === ch.id);
        return {
          id: ch.id,
          title: ch.title,
          icon: ch.icon,
          desc: ch.desc,
          always_open: Boolean(ch.always_open),
          requires: ch.requires || [],
          scope: ch.scope,
          knowledge: ch.knowledge || null,
          exam: ch.exam,
          items: scopeCount(ch.scope),
          status: passed ? 'passed' : current ? 'current' : unlocked ? 'open' : 'locked',
          score: st[ch.id]?.best_score ?? null,
          last_score: st[ch.id]?.last_score ?? null,
          attempts: st[ch.id]?.attempts || 0,
          passed_at: st[ch.id]?.passed_at || null,
        };
      });
    return { ...track, chapters: list };
  });
}

// ---------- egzaminy ----------
const exams = new Map(); // egzamin żyje tylko w pamięci serwera — załadowanie strony go przerywa
const EXAM_TTL = 2 * 60 * 60 * 1000;

function gcExams() {
  const now = Date.now();
  for (const [id, ex] of exams) if (now - ex.started_at > EXAM_TTL) exams.delete(id);
}

function examStart(chapterId) {
  gcExams();
  const ch = defs().find((c) => c.id === chapterId);
  if (!ch) throw Object.assign(new Error('Nie ma takiego rozdziału'), { status: 404 });
  if (!isUnlocked(ch)) throw Object.assign(new Error('Rozdział jeszcze zablokowany — zalicz poprzedni'), { status: 403 });
  const questions = Q.chapterQuestions(ch, { count: ch.exam.size });
  if (!questions.length) throw Object.assign(new Error('Brak pytań do tego rozdziału'), { status: 500 });
  const exam_id = store.newId('x');
  const saved = questions.map((q, i) => ({ qid: `q${i}`, ...q }));
  exams.set(exam_id, { chapter: ch.id, questions: saved, answers: {}, started_at: Date.now() });
  return {
    exam_id,
    chapter: { id: ch.id, title: ch.title, icon: ch.icon, desc: ch.desc, pass: ch.exam.pass, size: saved.length },
    questions: saved.map((q) => ({
      qid: q.qid,
      kind: q.kind,
      type: q.type,
      prompt: q.prompt,
      display: q.display,
      sub: q.sub || '',
      options: q.options,
      tts: q.tts || null,
    })),
  };
}

function examAnswer(exam_id, qid, choice) {
  gcExams();
  const ex = exams.get(exam_id);
  if (!ex) throw Object.assign(new Error('Egzamin wygasł — zacznij od nowa'), { status: 404 });
  const q = ex.questions.find((x) => x.qid === qid);
  if (!q) throw Object.assign(new Error('Nie ma takiego pytania'), { status: 400 });
  if (ex.answers[qid]) {
    return { ok: ex.answers[qid].ok, correct: q.answer, reveal: q.reveal, explain: q.explain || '', already: true };
  }
  const ok = String(choice || '') === q.answer;
  ex.answers[qid] = { ok, choice };
  // odpowiedź z egzaminu liczy się do modelu pamięci (bez tego karty „nie widziane” w egzaminie
  // nie ruszałyby postępu)
  const T = require('./training');
  T.recordAnswer({
    mod: q.mod,
    item: q.item || q.display,
    type: 'exam',
    ok,
    skills: q.skills,
    chosen: choice,
    answer: q.answer,
    ms: null,
  });
  return { ok, correct: q.answer, reveal: q.reveal, explain: q.explain || '', already: false };
}

function examFinish(exam_id) {
  gcExams();
  const ex = exams.get(exam_id);
  if (!ex) throw Object.assign(new Error('Egzamin wygasł — zacznij od nowa'), { status: 404 });
  exams.delete(exam_id);
  const ch = defs().find((c) => c.id === ex.chapter);
  const total = ex.questions.length;
  const correct = ex.questions.filter((q) => ex.answers[q.qid]?.ok).length;
  const score = total ? correct / total : 0;
  const passed = score >= ch.exam.pass;

  const before = statusList();
  const st = chState();
  const cur = st[ch.id] || { attempts: 0, best_score: null, last_score: null };
  cur.attempts = (cur.attempts || 0) + 1;
  cur.last_score = Math.round(score * 100);
  cur.best_score = Math.max(cur.best_score ?? 0, cur.last_score);
  cur.last_at = Date.now();
  if (passed && !cur.passed_at) cur.passed_at = Date.now();
  st[ch.id] = cur;
  saveChState(st);

  const h = store.loadHistory();
  h.exams = h.exams || [];
  h.exams.push({ ts: Date.now(), chapter: ch.id, score: cur.last_score, correct, total, passed });
  if (h.exams.length > 500) h.exams = h.exams.slice(-500);
  store.saveHistory(h);

  const after = statusList();
  const beforeIds = new Set(before.flatMap((t) => t.chapters.filter((c) => c.status !== 'locked').map((c) => c.id)));
  const newly = after
    .flatMap((t) => t.chapters)
    .filter((c) => !beforeIds.has(c.id) && c.status !== 'locked')
    .map((c) => ({ id: c.id, title: c.title, icon: c.icon }));

  return {
    passed,
    score: cur.last_score,
    correct,
    total,
    chapter: { id: ch.id, title: ch.title, icon: ch.icon },
    newly_unlocked: newly,
    track: after.find((t) => t.id === ch.track),
  };
}

module.exports = {
  defs, tracks, statusList, currentChapters, maxBatchimTier,
  chapterOf, inScope, eligible, isPassed, isUnlocked,
  examStart, examAnswer, examFinish,
};

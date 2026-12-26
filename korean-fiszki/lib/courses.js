// Datowane lekcje z zajęć — dostępne niezależnie od ogólnej ścieżki.
// Własne lekcje: data/private/course-lessons.json (poza gitem). Gdy pliku nie ma, działa przykład z data/course-lessons.json.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const H = require('./hangul');
const M = require('./model');
const { PRIVATE_DIR } = require('./content');

function definitions() {
  const own = path.join(PRIVATE_DIR, 'course-lessons.json');
  const file = process.env.KT_COURSE_FILE || (fs.existsSync(own) ? own : path.join(__dirname, '../data/course-lessons.json'));
  return JSON.parse(fs.readFileSync(file, 'utf8')).lessons;
}
function lesson(id) {
  const found = definitions().find((l) => l.id === id);
  if (!found) throw Object.assign(new Error('Nie ma takich zajęć'), { status: 404 });
  return found;
}
function progress(l) {
  const p = store.loadHistory().courses?.[l.id] || {};
  const items = Object.values(p.items || {});
  return { read: p.read || {}, practiced: items.filter((x) => x.n > 0).length, mastered: items.filter((x) => x.streak >= 2).length, mistakes: items.filter((x) => !x.last_ok).length, homework_done: Boolean(p.homework_done) };
}
function catalog() {
  return { lessons: definitions().map((l) => ({ ...l, word_count: l.sections.reduce((n, s) => n + (s.practice === 'write' ? 0 : s.words.length), 0), progress: progress(l) })) };
}
function runById(id) {
  const run = (store.loadHistory().course_runs || []).find((r) => r.id === id);
  if (!run) throw Object.assign(new Error('Nie ma takiej rundy — zacznij ćwiczenie ponownie.'), { status: 404 });
  return run;
}
function session(id) {
  const run = runById(id);
  const q = run.tasks[run.index];
  return { session_id: run.id, lesson: run.lesson, section: run.section, mode: run.mode, title: run.title, total: run.tasks.length, index: run.index,
    finished: !q, summary: { correct: Object.values(run.answers).filter((a) => a.ok).length, answered: Object.keys(run.answers).length, total: run.tasks.length },
    question: q ? { qid: q.qid, kind: q.kind || 'read', display: run.mode === 'listen' ? '' : q.q || q.ko,
      prompt: run.mode === 'listen' ? 'Które słowo słyszysz?' : q.prompt || (q.kind === 'choice' ? 'Co to znaczy?' : 'Jak przeczytasz to słowo?'), options: q.options,
      ...(run.mode === 'listen' || (q.kind === 'choice' && !q.q) ? { tts: q.tts || q.ko } : {}) } : null,
    feedback: q ? run.answers[q.qid] || null : null };
}
// Sekcja z practice: "choice" — pytanie wielokrotnego wyboru. Bez `answer` to słówko: wybierz znaczenie (pl),
// mylące odpowiedzi to znaczenia innych słówek lekcji, najpierw z tej samej sekcji. Z `answer` — odpowiedzi podane wprost (q, answer, wrong).
function choiceTask(w, pool) {
  const others = [...M.shuffle(pool.filter((v) => v.section === w.section)), ...M.shuffle(pool.filter((v) => v.section !== w.section))];
  const answer = w.answer || w.pl;
  const wrong = w.answer ? w.wrong : [...new Set(others.map((v) => v.pl).filter((p) => p !== w.pl))].slice(0, 3);
  if (!wrong?.length) throw new Error(`Za mało odpowiedzi do wyboru: ${w.ko}`);
  const options = M.shuffle([answer, ...wrong]).map((label, i) => ({ id: String(i), label }));
  return { ...w, qid: store.newId('cq'), options, correct: options.find((o) => o.label === answer).id };
}
function start({ lesson: id, section, mode = 'read', mistakes = false } = {}) {
  const l = lesson(id);
  const sections = section ? l.sections.filter((s) => s.id === section) : l.sections;
  if (!sections.length) throw Object.assign(new Error('Nie ma takiej sekcji'), { status: 400 });
  if (!['read', 'listen'].includes(mode)) throw Object.assign(new Error('Nieznany tryb ćwiczenia'), { status: 400 });
  const h = store.loadHistory();
  const items = h.courses?.[id]?.items || {};
  const flat = (list) => list.flatMap((s) => s.words.map((w) => ({ ...w, section: s.id, kind: s.practice || 'read', prompt: s.prompt,
    explain: s.practice ? w.why || '' : [w.why, s.explanation].filter(Boolean).join(' ') })));
  // zadania pisemne (practice: write) nie mają rundy z wyborem — pisze się je na stronie lekcji
  const words = flat(sections).filter((w) => w.kind !== 'write' && (mode !== 'listen' || !w.answer)); // słuchanie tylko dla pojedynczych słów
  const pool = flat(l.sections).filter((w) => w.kind === 'choice' && !w.answer);
  const selected = M.shuffle(words.filter((w) => !mistakes || items[w.ko]?.last_ok === false));
  if (!selected.length) throw Object.assign(new Error(mistakes ? 'Nie ma błędów do powtórki w tej części.' : 'Ta część nie ma ćwiczeń tego rodzaju.'), { status: 400 });
  const sound = (v) => H.romanizePron(v.pron || v.ko);
  const tasks = selected.map((w) => {
    if (mode === 'listen') {
      const other = M.shuffle(words.filter((v) => v.ko !== w.ko && sound(v) !== sound(w)))[0];
      if (!other) throw Object.assign(new Error('Za mało odróżnialnych słów do słuchania — wybierz całą lekcję.'), { status: 400 });
      const options = M.shuffle([w.ko, other.ko]).map((label, i) => ({ id: String(i), label }));
      return { ...w, qid: store.newId('cq'), options, correct: options.find((o) => o.label === w.ko).id };
    }
    if (w.kind === 'choice') return choiceTask(w, pool);
    const variants = [...new Map([w.pron, ...(w.wrong || [])].map((v) => [H.romanizePron(v), v])).values()].slice(0, 4);
    if (variants.length < 2) throw new Error(`Za mało różnych odpowiedzi: ${w.ko}`);
    const options = M.shuffle(variants).map((v, i) => ({ id: String(i), label: H.romanizePron(v), value: v }));
    return { ...w, qid: store.newId('cq'), options: options.map(({ id, label }) => ({ id, label })), correct: options.find((o) => o.value === w.pron).id };
  });
  const run = { id: store.newId('cs'), lesson: id, section: section || null, mode, title: `${l.title}${section ? ' · ' + sections[0].title : ''}`, tasks, index: 0, answers: {}, started_at: Date.now() };
  h.course_runs = [...(h.course_runs || []), run].slice(-100);
  h.sessions.push({ id: run.id, source: 'course', course: id, title: run.title, started_at: run.started_at, ended_at: null, answered: 0, correct: 0, total: tasks.length });
  store.saveHistory(h);
  return session(run.id);
}
function answer({ session_id, qid, choice, ms } = {}) {
  const run = runById(session_id);
  const q = run.tasks[run.index];
  if (!q || q.qid !== qid) throw Object.assign(new Error('To nie jest bieżące pytanie.'), { status: 409 });
  if (run.answers[qid]) return session(run.id); // ponowienie po utracie sieci jest bezpieczne
  const option = q.options.find((o) => o.id === choice);
  if (!option) throw Object.assign(new Error('Nie ma takiej odpowiedzi.'), { status: 400 });
  const ok = choice === q.correct;
  const feedback = { ok, correct: q.correct, chosen: choice, ko: q.ko, pron: q.pron, rom: q.pron ? H.romanizePron(q.pron) : '', pl: q.pl, explain: q.explain, tts: q.tts || q.ko };
  // Dziennik batchimu dostaje tylko przykłady wymowy; słówka i gramatyka (kind: choice) liczą się w sesji i postępie lekcji.
  const journal = q.kind !== 'choice';
  if (journal) require('./training').recordAnswer({ session_id: run.id, mod: 'batchim', item: q.ko, type: run.mode === 'listen' ? 'hear' : 'read', ok, ms, skills: q.skills, chosen: option.label, answer: q.pron });
  run.answers[qid] = feedback;
  const h = store.loadHistory();
  if (!journal) {
    const s = h.sessions.find((x) => x.id === run.id);
    if (s) { s.answered += 1; s.correct += Number(ok); s.last_ts = Date.now(); }
  }
  h.courses = h.courses || {};
  const p = h.courses[run.lesson] = h.courses[run.lesson] || { items: {}, read: {} };
  const item = p.items[q.ko] || { n: 0, correct: 0, streak: 0 };
  p.items[q.ko] = { n: item.n + 1, correct: item.correct + Number(ok), streak: ok ? item.streak + 1 : 0, last_ok: ok, last_at: Date.now() };
  store.saveHistory(h);
  return session(run.id);
}
function next(id) {
  const run = runById(id);
  const q = run.tasks[run.index];
  if (!q) return session(id);
  if (!run.answers[q.qid]) throw Object.assign(new Error('Najpierw odpowiedz na pytanie.'), { status: 409 });
  run.index += 1;
  const h = store.loadHistory();
  if (run.index === run.tasks.length) {
    run.ended_at = Date.now();
    const s = h.sessions.find((s) => s.id === id);
    if (s) s.ended_at = run.ended_at;
  }
  store.saveHistory(h);
  return session(id);
}
function mark({ lesson: id, section, read, homework_done } = {}) {
  const l = lesson(id);
  if (section && !l.sections.some((s) => s.id === section)) throw Object.assign(new Error('Nie ma takiej sekcji'), { status: 400 });
  const h = store.loadHistory();
  h.courses = h.courses || {};
  const p = h.courses[id] = h.courses[id] || { items: {}, read: {} };
  if (section && typeof read === 'boolean') {
    if (read) p.read[section] = Date.now();
    else delete p.read[section];
  }
  if (typeof homework_done === 'boolean') p.homework_done = homework_done;
  store.saveHistory(h);
  return { ok: true, progress: progress(l) };
}
module.exports = { catalog, lesson, start, session, answer, next, mark };

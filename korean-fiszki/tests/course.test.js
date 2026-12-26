const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const scratch = path.join(require('node:os').tmpdir(), `kt-course-tests-${process.pid}`);
fs.mkdirSync(scratch, { recursive: true });
process.env.KT_DB_DIR = scratch;
process.env.KT_COURSE_FILE = path.join(scratch, 'courses.json');
const fixture = { lessons: [{ id: '2026-10-28', date: '2026-10-28', title: 'Zmiany wymowy', intro: 'Lekcja testowa', recording: 'https://example.com/nagranie', sections: [{ id: 'nasal', title: 'Nosówki', explanation: 'Końcówka zmienia się przed dźwiękiem nosowym.', words: [{ ko: '국물', pron: '궁물', pl: 'bulion', wrong: ['국물', '군물'], skills: ['rule:nasal'] }, { ko: '먹는', pron: '멍는', pl: 'jedzący', wrong: ['먹는', '먼는'], skills: ['rule:nasal'] }] }] }] };
fs.writeFileSync(process.env.KT_COURSE_FILE, JSON.stringify(fixture));

test('katalog udostępnia datowane zajęcia bez wymogu zaliczenia ścieżki', () => {
  assert.ok(fs.existsSync(path.join(root, 'lib/courses.js')), 'brakuje modułu lekcji kursowych');
  const C = require('../lib/courses');
  const all = C.catalog();
  assert.equal(all.lessons[0].id, '2026-10-28');
  assert.equal(all.lessons[0].word_count, 2);
  assert.equal(all.lessons[0].progress.practiced, 0);
  assert.equal(require('../lib/store').loadHistory().sessions.length, 0);
});

test('runda zawiera tylko słowa wybranej sekcji i ukrywa rozwiązanie do odpowiedzi', () => {
  const C = require('../lib/courses');
  assert.equal(typeof C.start, 'function', 'brakuje uruchamiania ćwiczeń');
  const run = C.start({ lesson: '2026-10-28', section: 'nasal' });
  assert.equal(run.total, 2);
  assert.ok(['국물', '먹는'].includes(run.question.display));
  assert.ok(run.question.options.length >= 2);
  assert.equal(run.question.correct, undefined);
  assert.equal(run.question.pron, undefined);
  assert.equal(run.question.explain, undefined);
  assert.equal(run.feedback, null);
  assert.equal(C.session(run.session_id).question.qid, run.question.qid);
  assert.throws(() => C.start({ lesson: '2026-10-28', section: 'obca' }), /sekcji/);
});

test('odpowiedź jest sprawdzana na serwerze, zapisywana raz i błędy wracają', () => {
  const C = require('../lib/courses');
  const store = require('../lib/store');
  assert.equal(typeof C.answer, 'function', 'brakuje sprawdzania odpowiedzi');
  const r = C.start({ lesson: '2026-10-28', section: 'nasal' });
  const secret = store.loadHistory().course_runs.find((x) => x.id === r.session_id).tasks[0];
  const wrong = secret.options.find((o) => o.id !== secret.correct).id;
  const before = store.loadAttempts().length;
  assert.throws(() => C.answer({ session_id: r.session_id, qid: r.question.qid, choice: 'brak' }), /odpowiedzi/);
  assert.throws(() => C.next(r.session_id), /odpowiedz/);
  const result = C.answer({ session_id: r.session_id, qid: r.question.qid, choice: wrong, ok: true, ms: 1500 });
  assert.equal(result.feedback.ok, false);
  assert.equal(result.feedback.pron, secret.pron);
  assert.equal(result.summary.answered, 1);
  C.answer({ session_id: r.session_id, qid: r.question.qid, choice: wrong });
  assert.equal(store.loadAttempts().length, before + 1, 'ponowne wysłanie nie podwaja wyniku');
  const retry = C.start({ lesson: '2026-10-28', mistakes: true });
  assert.equal(retry.total, 1);
  assert.equal(retry.question.display, secret.ko);
  const second = C.next(r.session_id);
  assert.equal(second.index, 1);
  assert.equal(second.feedback, null);
  const q2 = store.loadHistory().course_runs.find((x) => x.id === r.session_id).tasks[1];
  C.answer({ session_id: r.session_id, qid: q2.qid, choice: q2.correct });
  const done = C.next(r.session_id);
  assert.equal(done.finished, true);
  assert.equal(done.summary.correct, 1);
  assert.equal(done.summary.answered, 2);
  assert.equal(C.catalog().lessons[0].progress.practiced, 2);
  assert.equal(C.catalog().lessons[0].progress.mastered, 0, 'jedna odpowiedź nie oznacza opanowania');
});

test('słuchanie nie pokazuje słowa przed odpowiedzią i daje dwie odpowiedzi Hangulem', () => {
  const C = require('../lib/courses');
  const r = C.start({ lesson: '2026-10-28', section: 'nasal', mode: 'listen' });
  assert.equal(r.question.display, '', 'słowo nie może zdradzać odpowiedzi w słuchaniu');
  assert.ok(r.question.tts);
  assert.equal(r.question.options.length, 2);
  assert.ok(r.question.options.every((o) => ['국물', '먹는'].includes(o.label)));
});

test('przeczytanie i praca domowa są osobne od wyniku ćwiczeń', () => {
  const C = require('../lib/courses');
  assert.equal(typeof C.mark, 'function', 'brakuje zapisu statusu lekcji');
  C.mark({ lesson: '2026-10-28', section: 'nasal', read: true });
  let p = C.catalog().lessons[0].progress;
  assert.ok(p.read.nasal);
  assert.equal(p.homework_done, false);
  C.mark({ lesson: '2026-10-28', homework_done: true });
  p = C.catalog().lessons[0].progress;
  assert.equal(p.homework_done, true);
  assert.equal(p.mastered, 0);
  assert.throws(() => C.mark({ lesson: '2026-10-28', section: 'fake', read: true }), /sekcji/);
});

test('podsumowanie nauki widzi postęp z zajęć i nie zawiera klucza odpowiedzi', () => {
  const digest = require('../lib/brain').buildDigest();
  assert.ok(Array.isArray(digest.course_lessons), 'brakuje informacji o zajęciach w podsumowaniu');
  assert.equal(digest.course_lessons[0].id, '2026-10-28');
  assert.equal(digest.course_lessons[0].practiced, 2);
  assert.equal(digest.course_lessons[0].homework_done, true);
  assert.equal(digest.course_lessons[0].sections, undefined);
});

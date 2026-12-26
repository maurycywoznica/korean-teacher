const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const scratch = path.join(require('node:os').tmpdir(), `kt-course-choice-${process.pid}`);
fs.mkdirSync(scratch, { recursive: true });
process.env.KT_DB_DIR = scratch;
process.env.KT_COURSE_FILE = path.join(scratch, 'courses.json');
const vocab = [{ ko: '저', pl: 'ja' }, { ko: '나라', pl: 'kraj' }, { ko: '한국', pl: 'Korea' }];
fs.writeFileSync(process.env.KT_COURSE_FILE, JSON.stringify({ lessons: [{ id: '2026-11-04', date: '2026-11-04', title: 'Test', intro: '', sections: [
  { id: 'slowa', title: 'Słówka', practice: 'choice', words: vocab },
  { id: 'gap', title: '은/는', practice: 'choice', prompt: 'Wstaw 은 albo 는', words: [{ q: '사람___', answer: '은', wrong: ['는'], ko: '사람은', pl: 'człowiek', why: 'ㅁ → 은' }] },
] }] }));
const C = require('../lib/courses');
const store = require('../lib/store');

test('słówko: wybór znaczenia z innych słówek lekcji, bez wymowy i bez wpisu do dziennika batchimu', () => {
  const run = C.start({ lesson: '2026-11-04', section: 'slowa' });
  const w = vocab.find((v) => v.ko === run.question.display);
  assert.ok(w, 'pytanie pokazuje słowo po koreańsku');
  assert.equal(run.question.prompt, 'Co to znaczy?');
  assert.equal(run.question.tts, w.ko);
  assert.equal(run.question.correct, undefined);
  assert.deepEqual(run.question.options.map((o) => o.label).sort(), vocab.map((v) => v.pl).sort());
  const good = run.question.options.find((o) => o.label === w.pl);
  const r = C.answer({ session_id: run.session_id, qid: run.question.qid, choice: good.id });
  assert.equal(r.feedback.ok, true);
  assert.equal(r.feedback.rom, '');
  assert.equal(store.loadAttempts().length, 0);
  assert.equal(store.loadHistory().sessions.find((s) => s.id === run.session_id).answered, 1);
});

test('gramatyka: odpowiedzi podane wprost, błąd wraca do powtórki', () => {
  const run = C.start({ lesson: '2026-11-04', section: 'gap' });
  assert.equal(run.question.display, '사람___');
  assert.equal(run.question.prompt, 'Wstaw 은 albo 는');
  assert.equal(run.question.tts, undefined, 'bez podpowiedzi audio');
  const bad = run.question.options.find((o) => o.label === '는');
  const r = C.answer({ session_id: run.session_id, qid: run.question.qid, choice: bad.id });
  assert.equal(r.feedback.ok, false);
  assert.equal(r.feedback.ko, '사람은');
  assert.equal(C.catalog().lessons[0].progress.mistakes, 1);
  assert.equal(C.start({ lesson: '2026-11-04', section: 'gap', mistakes: true }).total, 1);
  assert.throws(() => C.start({ lesson: '2026-11-04', section: 'gap', mode: 'listen' }), /ćwiczeń tego rodzaju/);
});

test('słuchanie działa na słówkach bez zapisanej wymowy', () => {
  const run = C.start({ lesson: '2026-11-04', section: 'slowa', mode: 'listen' });
  assert.equal(run.question.display, '');
  assert.equal(run.question.options.length, 2);
  assert.ok(vocab.some((v) => v.ko === run.question.tts));
});

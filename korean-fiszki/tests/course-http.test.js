const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const db = path.join(require('node:os').tmpdir(), `kt-course-http-${process.pid}`);
fs.mkdirSync(db, { recursive: true });
fs.writeFileSync(path.join(db, 'settings.json'), '{}');
const port = 17400 + process.pid % 300;
let child;
test.after(() => child?.kill());
test('API i nawigacja udostępniają ćwiczenia z ostatnich zajęć', async () => {
  child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port), KT_DB_DIR: db, KT_COURSE_FILE: path.join(root, 'data/course-lessons.json'), MIMO_API_KEY: '' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base); ready = true; break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(ready, 'serwer startuje');
  const response = await fetch(`${base}/api/courses`);
  assert.equal(response.status, 200, 'API katalogu zajęć');
  const data = await response.json();
  assert.ok(data.lessons.some((l) => l.id === '2026-01-05'));
  const html = await (await fetch(base)).text();
  assert.match(html, /href="#zajecia/);
  assert.match(html, /id="view-zajecia"/);
  const run = await (await fetch(`${base}/api/courses/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lesson: '2026-01-05', section: 'przeniesienie' }) })).json();
  assert.ok(run.question.qid);
  const answer = await (await fetch(`${base}/api/courses/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: run.session_id, qid: run.question.qid, choice: run.question.options[0].id }) })).json();
  assert.equal(typeof answer.feedback.ok, 'boolean');
  assert.ok(answer.feedback.pron);
});

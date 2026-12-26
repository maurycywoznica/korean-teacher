const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/courses.js'), 'utf8');
const oldLesson = '2026-10-28';
const otherLesson = '2026-10-21';
const key = (lesson) => `kt-course-run-${lesson}`;
const feedback = { ok: true, correct: 'a', chosen: 'a', ko: '국물', pron: '궁물', rom: 'gungmul', pl: 'bulion', explain: 'Test', tts: '국물' };

function run(session_id, lesson = oldLesson, answered = false) {
  return {
    session_id, lesson, title: session_id, mode: 'read', index: 0, total: 2,
    question: { qid: `${session_id}-q0`, prompt: 'Przeczytaj', display: '국물', options: [{ id: 'a', label: 'gungmul' }] },
    feedback: answered ? feedback : null,
  };
}

function harness() {
  const content = { innerHTML: '' };
  const storage = new Map();
  const storageWrites = [];
  const requests = [];
  const routes = [];
  const toasts = [];
  const sessions = new Map();
  const lessons = [oldLesson, otherLesson].map((id) => ({
    id, date: id, title: `Lekcja ${id}`, intro: 'Test', word_count: 1,
    sections: [{ id: 's1', title: 'Część', explanation: 'Test', words: [] }],
    progress: { read: {}, practiced: 0, mastered: 0, mistakes: 0 },
  }));
  const context = vm.createContext({
    state: { view: 'home' },
    document: { body: {}, activeElement: null, addEventListener() {} },
    performance: { now: () => 1000 },
    $: () => content,
    esc: (value) => String(value ?? ''),
    escK: (value) => String(value ?? ''),
    note: (type, text) => `${type}: ${text}`,
    stopAudio() {},
    showView(name) { context.state.view = name; },
    go(route) { routes.push(route); },
    toast(message) { toasts.push(message); },
    localStorage: {
      getItem: (name) => storage.get(name) ?? null,
      setItem(name, value) { storageWrites.push(['set', name, value]); storage.set(name, value); },
      removeItem(name) { storageWrites.push(['remove', name]); storage.delete(name); },
    },
    async api(url) {
      if (url === '/api/courses') return { lessons };
      const session = sessions.get(decodeURIComponent(url.split('/').pop()));
      assert.ok(session, `Nieoczekiwane API: ${url}`);
      return session;
    },
    post(url, params) {
      return new Promise((resolve, reject) => requests.push({ url, params, resolve, reject }));
    },
  });
  vm.runInContext(source, context, { filename: 'public/courses.js' });
  return {
    context, content, storage, storageWrites, requests, routes, toasts,
    evaluate: (code) => vm.runInContext(code, context),
    async open(session) {
      sessions.set(session.session_id, session);
      await context.showCourses(session.lesson, 'runda', session.session_id);
    },
  };
}

for (const action of ['answer', 'next']) {
  const invoke = (h) => action === 'answer' ? h.context.courseAnswer('a') : h.context.courseNext();
  const response = () => ({ ...run('old-run'), index: action === 'next' ? 1 : 0, feedback: action === 'answer' ? feedback : null });

  for (const destination of ['other lesson', 'new round', 'reopened same round', 'outside courses']) {
    test(`${action}: delayed response cannot overwrite ${destination} or resume pointers`, async () => {
      const h = harness();
      await h.open(run('old-run', oldLesson, action === 'next'));
      const pending = invoke(h);
      assert.equal(h.requests.length, 1);
      assert.equal(h.requests[0].url, `/api/courses/${action}`);
      assert.equal(h.requests[0].params.session_id, 'old-run');
      if (action === 'answer') assert.equal(h.requests[0].params.qid, 'old-run-q0');

      if (destination === 'other lesson') await h.context.showCourses(otherLesson);
      if (destination === 'new round') await h.open(run('new-run'));
      if (destination === 'reopened same round') await h.open(run('old-run', oldLesson, action === 'next'));
      if (destination === 'outside courses') {
        h.context.showView('home');
        h.content.innerHTML = 'Home';
      }
      const screen = h.content.innerHTML;
      const currentRun = h.evaluate('courseRun');
      const writes = h.storageWrites.slice();
      // A different resume target must survive the old response.
      h.storage.set(key(oldLesson), 'newer-resume-target');
      h.requests[0].resolve(response());
      await pending;

      assert.equal(h.content.innerHTML, screen, 'stara odpowiedź nadpisuje ekran');
      assert.equal(h.evaluate('courseRun'), currentRun, 'stara odpowiedź nadpisuje bieżącą rundę');
      assert.equal(h.storage.get(key(oldLesson)), 'newer-resume-target', 'stara odpowiedź nadpisuje wznowienie');
      assert.deepEqual(h.storageWrites, writes, 'stara odpowiedź zapisuje localStorage');
      assert.equal(h.evaluate('courseBusy'), false, 'przycisk nie może pozostać zablokowany');
    });
  }

  test(`${action}: response still updates the current round and resume pointer`, async () => {
    const h = harness();
    await h.open(run('old-run', oldLesson, action === 'next'));
    const screen = h.content.innerHTML;
    const pending = invoke(h);
    const result = response();
    h.requests[0].resolve(result);
    await pending;
    assert.equal(h.evaluate('courseRun'), result);
    assert.notEqual(h.content.innerHTML, screen);
    assert.equal(h.storage.get(key(oldLesson)), 'old-run');
    assert.equal(h.evaluate('courseBusy'), false);
    assert.deepEqual(h.toasts, []);
  });
}

for (const destination of ['other lesson', 'new round', 'outside courses']) {
  test(`start: delayed response cannot navigate after leaving for ${destination}`, async () => {
    const h = harness();
    await h.context.showCourses(oldLesson);
    const params = { lesson: oldLesson, mode: 'read' };
    const pending = h.context.courseStart(params);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, '/api/courses/start');
    assert.equal(h.requests[0].params, params);
    if (destination === 'other lesson') await h.context.showCourses(otherLesson);
    if (destination === 'new round') await h.open(run('new-run'));
    if (destination === 'outside courses') h.context.showView('home');
    const screen = h.content.innerHTML;
    const writes = h.storageWrites.slice();
    h.requests[0].resolve(run('late-start'));
    await pending;
    assert.deepEqual(h.routes, [], 'spóźniony start nie może nawigować');
    assert.equal(h.content.innerHTML, screen);
    assert.deepEqual(h.storageWrites, writes);
    assert.equal(h.evaluate('courseBusy'), false);
  });
}

test('start: response still navigates when the user stays on the lesson', async () => {
  const h = harness();
  await h.context.showCourses(oldLesson);
  const pending = h.context.courseStart({ lesson: oldLesson, mode: 'read' });
  h.requests[0].resolve(run('new-run'));
  await pending;
  assert.deepEqual(h.routes, [`zajecia/${oldLesson}/runda/new-run`]);
  assert.equal(h.evaluate('courseBusy'), false);
});

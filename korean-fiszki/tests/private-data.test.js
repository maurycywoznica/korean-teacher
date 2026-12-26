const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'kt-private-'));
process.env.KT_PRIVATE_DIR = dir;
process.env.KT_DB_DIR = dir;
const write = (f, o) => fs.writeFileSync(path.join(dir, f), JSON.stringify(o));
const C = require('../lib/content');
const courses = require('../lib/courses');

test('data/private dokłada się do danych aplikacji, a własne lekcje zastępują przykład', () => {
  const words = C.loadDeck('slowa').length;
  const topics = C.loadKnowledge().topics.length;
  const finals = Object.keys(C.loadBatchim().finals).length;
  assert.equal(courses.catalog().lessons[0].id, '2026-01-05');

  write('slowa.json', [{ id: 'w-x', ko: '별', pl: 'gwiazda', topic: 'x' }]);
  write('knowledge.json', { topics: [{ id: 'x', title: 'X', lessons: [] }] });
  write('batchim.json', { rules: { 'rule:x': { name: 'X', tier: 5 } }, words: [] });
  write('course-lessons.json', { lessons: [{ id: '2030-01-01', date: '2030-01-01', title: 'Moja', sections: [] }] });

  assert.equal(C.loadDeck('slowa').length, words + 1);
  assert.equal(C.loadKnowledge().topics.length, topics + 1);
  assert.equal(Object.keys(C.loadBatchim().finals).length, finals);
  assert.ok(C.loadBatchim().rules['rule:x'] && C.loadBatchim().rules['rule:yeoneum']);
  assert.deepEqual(courses.catalog().lessons.map((l) => l.id), ['2030-01-01']);
});

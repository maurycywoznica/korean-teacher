const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../lib/hangul');
const C = require('../lib/content');
const { catalog } = require('../lib/courses');
const syllablesOk = (text) => { for (const ch of text) { const d = H.decompose(ch); if (d) assert.equal(H.compose(d.cho, d.jung, d.jong), ch); } };

// Sprawdza lekcje, które widzi aplikacja: data/private/course-lessons.json, a bez nich przykład z repo.
test('lekcje z zajęć mają poprawne przykłady wymowy, ćwiczenia z wyborem i istniejące umiejętności', () => {
  const { lessons } = catalog();
  assert.ok(lessons.length, 'brak lekcji');
  const skills = new Set(C.batchimSkillKeys());
  for (const l of lessons) {
    const seen = new Set();
    for (const s of l.sections) for (const w of s.words) {
      assert.ok(!seen.has(w.ko), `duplikat ${w.ko}`); seen.add(w.ko);
      if (s.practice === 'choice' || s.practice === 'write') {
        assert.match(w.ko, /^[가-힣 ?.,/]+$/u, `pisownia ${w.ko}`); syllablesOk(w.ko);
        assert.ok(w.pl, `brak znaczenia ${w.ko}`);
        if (s.practice === 'write') assert.ok(w.q, `brak polecenia ${w.ko}`);
        if (w.answer) {
          const options = [w.answer, ...w.wrong];
          assert.ok(w.wrong.length >= 1 && new Set(options).size === options.length, `odpowiedzi do wyboru ${w.ko}`);
        }
        continue;
      }
      for (const text of [w.ko, w.pron, ...w.wrong]) { assert.match(text, /^[가-힣]+$/u); syllablesOk(text); }
      const options = [w.pron, ...w.wrong].map(H.romanizePron);
      assert.equal(new Set(options).size, options.length, `powtórzone warianty ${w.ko}`);
      assert.ok(w.skills.every((k) => skills.has(k)), `nieznana umiejętność ${w.ko}`);
    }
  }
});

test('mapa lekcji: każde powiązanie prowadzi do istniejącej treści aplikacji', () => {
  const titles = {
    chapter: new Map(C.readDataFile('chapters.json').chapters.map((c) => [c.id, c.title])),
    grammar: new Map(C.readDataFile('gramatyka.json').map((g) => [g.id, g.title])),
    wiedza: new Map(C.readDataFile('knowledge.json').topics.flatMap((t) => t.lessons.map((x) => [`${t.id}/${x.id}`, x.title]))),
  };
  for (const l of catalog().lessons) for (const r of l.related || []) assert.equal(titles[r.type]?.get(r.id), r.label, `${l.id}: ${r.type} ${r.id}`);
});

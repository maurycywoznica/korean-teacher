const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/patterns');

test('skrypt wzorców: stałe pomyłki, czytanie „jak napisane”, oporne karty, regresje, wahanie', () => {
  const now = Date.UTC(2026, 11, 8);
  let ts = now - 10 * 24 * 3600 * 1000;
  const a = (o) => ({ ts: (ts += 60000), mod: 'batchim', ok: false, ms: 3000, ...o });
  const log = [
    // końcówka p/m myli się w różnych zadaniach: 2× „jak brzmi końcówka”, 1× czytanie
    a({ item: 'bap', type: 'sound', skills: ['ㅂ'], answer: 'ㅂ', chosen: 'ㅁ' }),
    a({ item: 'bap', type: 'sound', skills: ['ㅂ'], answer: 'ㅂ', chosen: 'ㅁ' }),
    a({ item: 'gom', type: 'read', skills: ['ㅁ'], answer: '곰', chosen: '곱' }),
    // 옷 czytane literka po literce (os), a mówi się [옫] (ot) — także na słuch, z odpowiedzią łacinką
    a({ item: '옷', type: 'read', skills: ['ㅅ'], answer: '옫', chosen: '옷' }),
    a({ item: '옷', type: 'hear', skills: ['ㅅ'], answer: '옫', chosen: 'os' }),
    // ㅗ: 5 odpowiedzi, 1 dobra
    ...[0, 0, 1, 0, 0].map((ok) => a({ mod: 'samogloski', item: 'v-o', type: 'flash', ok: Boolean(ok) })),
    // ㅁ: dwa razy dobrze, potem źle w egzaminie
    a({ mod: 'spolgloski', item: 'c-mieum', type: 'flash', ok: true }),
    a({ mod: 'spolgloski', item: 'c-mieum', type: 'flash', ok: true }),
    a({ mod: 'spolgloski', item: 'c-mieum', type: 'exam', ok: false, ms: null }),
    // ㅠ dobrze, ale 12 s, gdy typowo 3 s
    ...[1, 2, 3, 4].map(() => a({ mod: 'samogloski', item: 'v-a', type: 'flash', ok: true })),
    a({ mod: 'samogloski', item: 'v-yu', type: 'flash', ok: true, ms: 12000 }),
    a({ mod: 'samogloski', item: 'v-yu', type: 'flash', ok: true, ms: 12000 }),
  ];
  const s = P.scan(log, { now });

  assert.deepEqual(s.confusions[0], { part: 'końcówka', pair: 'm↔p', n: 3, dirs: { 'p→m': 2, 'm→p': 1 }, examples: ['bap: ㅂ→ㅁ', '곰→곱'], module: 'batchim', keys: ['ㅂ', 'ㅁ'], days_ago: 10 });
  assert.deepEqual(s.spelled_not_said, { n: 2, of_wrong: 3, examples: ['옫→옷', '옫→os (słuch)'] });
  assert.deepEqual(s.stubborn.map((x) => [x.keys[0], x.acc, x.last]), [['v-o', 20, '--+--']]);
  assert.deepEqual(s.regressions.map((x) => [x.keys[0], x.good_before, x.failed_in]), [['c-mieum', 2, 'exam']]);
  assert.deepEqual(s.slow.map((x) => [x.keys[0], x.sec, x.typical_sec]), [['v-yu', 12, 3]]);
  assert.equal('weak_rules' in s, false, 'puste sekcje nie idą do modelu');
  assert.equal(P.hasFindings(P.scan([], { now })), false);
});

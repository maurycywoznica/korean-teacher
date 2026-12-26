const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tmp = () => fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'kt-zdania-'));
process.env.KT_DB_DIR = tmp();
process.env.KT_PRIVATE_DIR = tmp();
for (const k of ['DEEPSEEK_API_KEY', 'MIMO_API_KEY']) delete process.env[k]; // test nigdy nie woła mózgu
fs.writeFileSync(
  path.join(process.env.KT_PRIVATE_DIR, 'zdania.json'),
  JSON.stringify([{ id: 'z-test-01', lesson: '2030-01-01', text: '저는 의사예요', pl: 'Jestem lekarzem.', words: [['저는', 'ja'], ['의사예요', 'jestem lekarzem']] }])
);
const C = require('../lib/content');
const H = require('../lib/hangul');
const brain = require('../lib/brain');

// prawdziwe pliki: własne zdania z repo + zdania z zajęć, jeśli są na tym komputerze
const real = ['zdania.json', 'private/zdania.json']
  .map((f) => path.join(__dirname, '..', 'data', f))
  .filter((f) => fs.existsSync(f))
  .flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')));

test('każde zdanie jest poprawnie zapisane', () => {
  assert.ok(real.length >= 20);
  const bare = (s) => s.replace(/[^\p{L}\p{N}]/gu, '');
  for (const key of ['id', 'text']) assert.equal(new Set(real.map((z) => z[key])).size, real.length, `powtórzone ${key}`);
  for (const z of real) {
    assert.ok(z.text.length <= 40, `za długie: ${z.text}`);
    assert.ok(z.pl.trim(), `brak tłumaczenia: ${z.id}`);
    assert.ok(z.words.every((w) => w.length === 2 && w[0] && w[1]), `puste słowo: ${z.id}`);
    assert.equal(bare(z.words.map((w) => w[0]).join('')), bare(z.text), z.id);
  }
});

test('koreańskie zdania: tylko Hangul, a partykuły pasują do ostatniej sylaby', () => {
  const jong = (ch) => Boolean(H.decompose(ch).jong);
  for (const { id, text, pl } of real) {
    assert.match(text, /^[가-힣 .,?!]+$/, id);
    assert.doesNotMatch(pl, /[가-힣]/, id);
    for (const [, ch, p] of text.matchAll(/([가-힣])([은는을를]) /g)) assert.equal(jong(ch), '은을'.includes(p), text);
    for (const [, ch, p] of text.matchAll(/([가-힣])(이|가) (?:아닙니다|아니에요)/g)) assert.equal(jong(ch), p === '이', text);
  }
});

test('zdania z zajęć idą przed własnymi', () => {
  const deck = C.loadDeck('zdania');
  assert.equal(deck[0].lesson, '2030-01-01');
  assert.ok(deck.length > 20 && deck.slice(1).every((z) => !z.lesson));
});

test('etykieta karty: text, potem ko, potem char', () => {
  assert.equal(C.textOf({ text: 'a', ko: 'b', char: 'c' }), 'a');
  assert.equal(C.textOf({ ko: 'b', char: 'c' }), 'b');
  assert.equal(C.textOf({ char: 'c' }), 'c');
  const z = C.loadDeck('zdania')[0];
  assert.equal(C.itemLabel('zdania', z), '저는 의사예요 (Jestem lekarzem.)');
  assert.equal(brain.focusItem('zdania', z.id).label, z.text);
  assert.equal(brain.normalizeModule('Zdania ze słuchu'), 'zdania');
  const { catalog } = brain.buildDigest();
  assert.ok(catalog.frazy.length && !catalog.frazy.join().includes('undefined'));
});

// ---------- kolejka ----------
const T = require('../lib/training');
const tuning = require('../lib/tuning');
const start = () => T.startSession({ source: 'deck', deck: 'zdania' }).tasks;
const answer = (item, ok) => T.recordAnswer({ mod: 'zdania', item, ok, type: 'flash' });
const ids = () => C.loadDeck('zdania').map((z) => z.id);

test('pierwsza sesja daje pięć pierwszych zdań po kolei', () => {
  const tasks = start();
  assert.ok(tasks.every((t) => t.mod === 'zdania'));
  assert.deepEqual(tasks.map((t) => t.item), ids().slice(0, 5));
});

test('znane zdanie nie wraca od razu, a błędne wraca przed pięcioma nowymi', () => {
  answer(ids()[0], true);
  assert.deepEqual(start().map((t) => t.item), ids().slice(1, 6));
  answer(ids()[1], false);
  assert.deepEqual(start().map((t) => t.item), ids().slice(1, 7));
});

test('zdanie wraca, gdy minie jego termin', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60 * 1000 });
  assert.deepEqual(start().map((x) => x.item).slice(0, 2), [ids()[1], ids()[0]]);
});

// ---------- „Na teraz” ----------
const coach = require('../lib/coach');
const local = () => coach.localSuggestion(brain.buildDigest());
const setNew = (value) => tuning.propose([{ param: 'new_sentences', value }], { source: 'ty' });

test('„Na teraz” proponuje nowe zdania, ale nie zdradza ich treści', () => {
  const s = local();
  const block = s.blocks.find((b) => b.module === 'zdania' && b.new);
  assert.equal(block.focus.length, 5);
  assert.equal(block.count, 5);
  const shown = JSON.stringify([s.headline, s.notes, coach.decorate({ ...s, ts: 0 }).blocks]);
  for (const id of block.focus) assert.ok(!shown.includes(C.loadDeck('zdania').find((z) => z.id === id).text), id);
  setNew(0);
  assert.ok(!local().blocks.some((b) => b.module === 'zdania' && b.new));
  setNew(5);
});

test('runda „Na teraz” ma pięć nowych zdań, a blok powtórek nie wciąga nowych', () => {
  const h = require('../lib/store').loadHistory();
  const blocks = [
    { module: 'samogloski', focus: [], count: 25, why: '', new: false },
    { module: 'zdania', focus: [ids()[1]], count: 12, why: '', new: false },
    { module: 'zdania', focus: ids().slice(2, 7), count: 5, why: '', new: true },
  ];
  h.suggestions.push({ id: 'n-test', ts: Date.now(), source: 'local', headline: '', notes: [], blocks });
  const run = () => T.startSession({ source: 'now', suggestion_id: 'n-test' }).tasks.filter((t) => t.mod === 'zdania');
  let tasks = run();
  assert.deepEqual(tasks.filter((t) => t.block === 1).map((t) => t.item), [ids()[1]]);
  assert.deepEqual(tasks.filter((t) => t.block === 2).map((t) => t.item).sort(), ids().slice(2, 7).sort());
  setNew(0);
  tasks = run();
  assert.deepEqual(tasks.map((t) => t.item), [ids()[1]]);
  setNew(5);
});

test('zdania, które jeszcze czekają na termin, nie skracają rundy „Na teraz”', () => {
  // wszystkie widziane zdania: źle, potem dobrze = słabe, ale do powtórki dopiero jutro
  for (const id of ids().slice(0, 7)) for (const ok of [false, true]) answer(id, ok);
  assert.ok(!local().blocks.some((b) => b.module === 'zdania' && !b.new));
  const h = require('../lib/store').loadHistory();
  const blocks = [
    { module: 'zdania', focus: ids().slice(0, 5), count: 12, why: '', new: false },
    { module: 'spolgloski', focus: [], count: 8, why: '', new: false },
    { module: 'samogloski', focus: [], count: 8, why: '', new: false },
  ];
  h.suggestions.push({ id: 'n-weak', ts: Date.now(), source: 'local', headline: '', notes: [], blocks });
  setNew(0);
  const count = (mod) => T.startSession({ source: 'now', suggestion_id: 'n-weak' }).tasks.filter((t) => t.mod === mod && t.phase === 'odpytanie').length;
  assert.equal(count('zdania'), 0);
  assert.ok(count('spolgloski') > 10, 'wolne miejsca przechodzą na inne bloki');
  setNew(20);
  assert.equal(local().blocks.find((b) => b.module === 'zdania').focus.length, Math.min(20, ids().length - 7));
  setNew(5);
});

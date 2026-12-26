// Dwuznaki samogłoskowe: przeglądanie bez oceniania i test tylko z tych 11 znaków.
// Słówka nie wchodzą do testu. Gdzie nie ma słowa w bazie — sama sylaba, z podpisem że to nie słówko.

const C = require('./content');
const M = require('./model');

const VOWEL_KIND = 'samogłoska złożona';
const LISTEN_ONLY = 'tylko do osłuchania — nie słówko';

function vowelItems() {
  return C.loadDeck('polaczenia').filter((it) => it.kind === VOWEL_KIND);
}

function letterByChar(char) {
  for (const deck of ['samogloski', 'polaczenia', 'spolgloski']) {
    const hit = C.loadDeck(deck).find((it) => it.char === char);
    if (hit) return hit;
  }
  return null;
}

// krótka łacinka do opcji (nie reading_pl — ㅓ ma tam całe zdanie)
function latinOf(char) {
  const it = letterByChar(char);
  return it?.name_en || char;
}

function bricksOf(item) {
  return String(item.components || '')
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((char) => {
      const src = letterByChar(char);
      return { char, reading_pl: src?.reading_pl || '', latin: latinOf(char) };
    });
}

function examplesFor(char, selfTts) {
  const hits = C.loadDeck('slowa')
    .filter((w) => (w.syllables || []).some((s) => s.jung === char))
    .sort((a, b) => (a.syllables?.length || 9) - (b.syllables?.length || 9) || (a.level || 9) - (b.level || 9));
  if (!hits.length) return [{ ko: selfTts, pl: LISTEN_ONLY, rom: '', listen: true }];
  return hits.slice(0, 3).map((w) => ({ ko: w.ko, pl: w.pl, rom: w.rom || '', listen: true }));
}

function browseVowelCompounds() {
  return vowelItems().map((it) => ({
    id: it.id,
    char: it.char,
    components: it.components,
    reading_pl: it.reading_pl,
    ipa: it.ipa || '',
    note: it.note || '',
    tts: it.tts,
    bricks: bricksOf(it),
    examples: examplesFor(it.char, it.tts),
  }));
}

function compositionLabel(item) {
  return bricksOf(item).map((b) => b.latin).join(' + ');
}

function choiceOf(correct, pool, rng) {
  const distract = M.shuffle(pool.filter((l) => l && l !== correct), rng).slice(0, 3);
  if (distract.length < 3) return null;
  const options = M.shuffle([correct, ...distract], rng).map((label, i) => ({ id: `o${i}`, label }));
  return { options, answer: options.find((o) => o.label === correct).id };
}

// 12 pytań: skład (znak → łacinka) i słuch (audio → znak). ㅐ/ㅔ nie idą na gołe „e”.
function vowelTestTasks(count = 12, rng = Math.random) {
  const items = vowelItems();
  const labels = items.map(compositionLabel);
  const chars = items.map((it) => it.char);
  const order = M.shuffle(items, rng);
  const tasks = [];
  const nCompose = Math.ceil(count / 2);
  const nHear = count - nCompose;
  for (let i = 0; i < nCompose; i++) {
    const it = order[i % order.length];
    const made = choiceOf(compositionLabel(it), labels, rng);
    if (!made) continue;
    tasks.push({
      kind: 'choice',
      mod: 'polaczenia',
      item: it.id,
      type: 'compose',
      prompt: 'Z czego się składa?',
      display: it.char,
      sub: '',
      ...made,
      reveal: `${it.char} = ${it.components}`,
      explain: it.note || '',
      tts: it.tts,
    });
  }
  for (let i = 0; i < nHear; i++) {
    const it = order[(i + 3) % order.length];
    const made = choiceOf(it.char, chars, rng);
    if (!made) continue;
    tasks.push({
      kind: 'choice',
      mod: 'polaczenia',
      item: it.id,
      type: 'hear',
      prompt: 'Którą literę słyszysz?',
      display: '?',
      sub: 'Posłuchaj i wskaż znak.',
      ...made,
      reveal: `${it.char} → ${it.reading_pl}`,
      explain: it.note || '',
      tts: it.tts,
      hear: true,
    });
  }
  return M.shuffle(tasks, rng).slice(0, count);
}

function vowelCompoundMastery(now = Date.now()) {
  const { states } = C.deckStates('polaczenia', now);
  const items = vowelItems();
  if (!items.length) return 0;
  return items.reduce((s, it) => s + ((states.get(it.id) || {}).ewma || 0), 0) / items.length;
}

function stripMd(s) {
  return String(s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

function chunkText(text, max = 800) {
  const clean = stripMd(text).slice(0, 2500);
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const parts = [];
  let cur = '';
  for (const s of sentences) {
    const next = cur ? `${cur} ${s}` : s;
    if (next.length > max && cur) {
      parts.push(cur);
      cur = s;
    } else cur = next;
  }
  if (cur) parts.push(cur);
  return parts.filter(Boolean).slice(0, 8);
}

function readScript(kind, id) {
  if (kind === 'grammar') {
    const g = C.loadDeck('gramatyka').find((x) => x.id === id);
    if (!g) return null;
    const bits = [g.title, g.rule, g.why];
    for (const ex of g.examples || []) bits.push(`Przykład: ${ex.ko}. ${ex.pl}.`);
    return { parts: chunkText(bits.join(' ')) };
  }
  if (kind === 'knowledge') {
    const [topic, lesson] = String(id).split('/');
    const kb = C.loadKnowledge();
    const t = kb.topics.find((x) => x.id === topic);
    const l = t && t.lessons.find((x) => x.id === lesson);
    if (!l) return null;
    const bits = [l.title];
    for (const b of l.blocks || []) {
      if (b.t === 'table') continue;
      if (b.t === 'examples') {
        for (const it of b.items || []) bits.push(`Przykład: ${it[0]}. ${it[2] || ''}.`);
      } else if (b.text) bits.push(stripMd(b.text));
    }
    return { parts: chunkText(bits.join(' ')) };
  }
  if (kind === 'letter') {
    const it = browseVowelCompounds().find((x) => x.id === id);
    if (!it) return null;
    const ex = it.examples[0];
    return { parts: chunkText(`${it.char} składa się z ${it.components}. Brzmi: ${it.reading_pl}. Przykład: ${ex.ko}. ${ex.pl}.`) };
  }
  return null;
}

module.exports = { browseVowelCompounds, vowelTestTasks, vowelCompoundMastery, readScript, VOWEL_KIND, LISTEN_ONLY };

// Pytania z wyborem (4 opcje) — używane przez egzaminy rozdziałów, „Sprawdzian pamięci”
// i sesje „Nadrabiam słabości”. Pytanie zawsze w jedną stronę: pokazujemy znak/słowo,
// prosimy o wskazanie znaczenia/dźwięku (bez podpowiedzi w stylu nazwy literki).

const C = require('./content');
const M = require('./model');

function uniqLabels(items, labelFn, exclude) {
  const seen = new Set([exclude]);
  const out = [];
  for (const it of items) {
    const l = String(labelFn(it) || '').trim();
    if (!l || seen.has(l)) continue;
    seen.add(l);
    out.push(l);
  }
  return out;
}

function makeOptions(correctLabel, distractorLabels, rng) {
  const distract = M.shuffle(distractorLabels, rng).slice(0, 3);
  if (distract.length < 3) return null;
  const options = M.shuffle([correctLabel, ...distract], rng).map((label, i) => ({ id: `o${i}`, label }));
  const answer = options.find((o) => o.label === correctLabel).id;
  return { options, answer };
}

// pytanie z fiszki talii liter/słów; null = za mało unikalnych dystraktorów
function deckQuestion(deck, item, pool, rng = Math.random) {
  const others = pool.filter((x) => x.id !== item.id);
  if (deck === 'slowa' || deck === 'frazy') {
    const correct = String(item.pl || '').trim();
    const { options, answer } = makeOptions(correct, uniqLabels(others, (x) => x.pl, correct), rng) || {};
    if (!options) return null;
    return {
      kind: 'choice',
      mod: deck,
      item: item.id,
      type: 'choice',
      prompt: 'Co to znaczy?',
      display: item.ko,
      sub: '',
      options,
      answer,
      reveal: `${item.ko} = ${item.pl}${item.rom ? ` (${item.rom})` : ''}`,
      explain: '',
      tts: item.tts || item.ko,
    };
  }
  // litery: pokazujemy znak, prosimy o dźwięk (reading_pl) — bez nazwy literki na pytaniu
  const correct = String(item.reading_pl || '').trim();
  const { options, answer } = makeOptions(correct, uniqLabels(others, (x) => x.reading_pl, correct), rng) || {};
  if (!options) return null;
  return {
    kind: 'choice',
    mod: deck,
    item: item.id,
    type: 'choice',
    prompt: 'Jak brzmi ta litera?',
    display: item.char,
    sub: '',
    options,
    answer,
    reveal: `${item.char} → ${item.reading_pl}${item.ipa ? ` · ${item.ipa}` : ''}`,
    explain: item.note || '',
    tts: item.tts,
  };
}

// pytania do rozdziału; batchim — prosto z ćwiczeń (te same typy: sound/read/same)
function chapterQuestions(chapter, { count, rng = Math.random } = {}) {
  const scope = chapter.scope || {};
  const out = [];
  if (scope.module === 'batchim') {
    const B = require('./batchim');
    const keys = batchimKeysForTier(scope.tier);
    const { tasks } = B.buildExercises({ focus: keys, count, maxTier: scope.tier, rng });
    for (const t of tasks) out.push({ ...t, mod: 'batchim', skills: t.skills || [] });
    return out;
  }
  const pool = C.loadDeck(scope.deck).filter((it) => {
    if (scope.kind && it.kind !== scope.kind) return false;
    if (scope.topic === undefined) return true;
    return (it.topic || null) === (scope.topic || null);
  });
  const picked = M.shuffle(pool, rng).slice(0, Math.max(count * 2, count + 6));
  for (const it of picked) {
    if (out.length >= count) break;
    const q = deckQuestion(scope.deck, it, pool, rng);
    if (q) out.push(q);
  }
  return out;
}

// klucze umiejętności batchimu z danego poziomu (finalsy + reguły)
function batchimKeysForTier(tier) {
  const b = C.loadBatchim();
  const keys = [];
  for (const [key, f] of Object.entries(b.finals)) if (f.tier === tier) keys.push(key);
  for (const [key, r] of Object.entries(b.rules)) if (r.tier === tier) keys.push(key);
  return keys;
}

module.exports = { deckQuestion, chapterQuestions, batchimKeysForTier, makeOptions };

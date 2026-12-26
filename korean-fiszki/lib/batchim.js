// Generator ćwiczeń z batchimu. Wszystko liczone lokalnie z zasad wymowy —
// bez scrapingu, a poprawna odpowiedź zawsze wynika z reguł, nie z „pamięci” modelu.

const H = require('./hangul');
const M = require('./model');
const C = require('./content');
const tuning = require('./tuning');

const SOUNDS = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅇ'];
const GEN_CHO = ['ㄱ', 'ㄴ', 'ㄷ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅈ', 'ㅎ', 'ㅇ'];
const GEN_JUNG = ['ㅏ', 'ㅓ', 'ㅗ', 'ㅜ', 'ㅡ', 'ㅣ'];
// w tych słowach batchim nie brzmi „po swojemu” (przeskakuje, znika, zmienia się) —
// nie nadają się do pytania „jak brzmi końcówka”
const NOT_SOUND_SAFE = new Set(['rule:h', 'rule:aspir', 'rule:nasal', 'rule:palatal', 'rule:liquid', 'rule:yeoneum']);

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];
const data = () => C.loadBatchim();
const soundRom = (j) => (data().sounds.find((s) => s.jamo === j) || {}).rom || '';
const ruleSkills = (w) => w.skills.filter((s) => s.startsWith('rule:'));

function soundSources(final) {
  const out = [];
  for (const w of data().words) {
    if (w.exception || !w.skills.includes(final)) continue;
    if (w.skills.some((s) => NOT_SOUND_SAFE.has(s))) continue;
    const chars = [...w.ko];
    chars.forEach((ch, i) => {
      const d = H.decompose(ch);
      if (!d || d.jong !== final) return;
      const next = chars[i + 1] ? H.decompose(chars[i + 1]) : null;
      if (next && next.cho === 'ㅇ') return;
      out.push({ word: w, index: i, syllable: ch });
    });
  }
  return out;
}

function exSound(final, rng) {
  const f = data().finals[final];
  if (!f) return null;
  const sources = soundSources(final);
  const useReal = sources.length && (f.type === 'double' || rng() < 0.6);
  let display;
  let highlight;
  let syllable;
  let word = null;
  let tts;
  if (useReal) {
    const s = pick(sources, rng);
    word = s.word;
    display = word.ko;
    highlight = s.index;
    syllable = s.syllable;
    tts = word.ko;
  } else {
    if (f.type === 'double') return null;
    const cho = pick(GEN_CHO, rng);
    const jung = pick(GEN_JUNG, rng);
    syllable = H.compose(cho, jung, final);
    display = syllable;
    highlight = 0;
    tts = H.compose(cho, jung, f.sound); // czytamy wymowę, nie zapis
  }
  const d = H.decompose(syllable);
  const heard = H.compose(d.cho, d.jung, f.sound);
  return {
    kind: 'choice',
    type: 'sound',
    skill: final,
    skills: [final],
    item: word ? word.id : syllable,
    prompt: 'Jak brzmi batchim (końcówka) w zaznaczonej sylabie?',
    display,
    highlight,
    sub: word ? word.pl : 'sylaba ćwiczebna',
    options: SOUNDS.map((j) => ({ id: j, label: soundRom(j) })), // bez litery — inaczej wystarczy dopasować kształt
    answer: f.sound,
    reveal: `${syllable} → [${heard}] · ${f.sound} = [${soundRom(f.sound)}]`,
    explain: f.note,
    tts,
  };
}

function exSame(final, rng, allowedFinal = () => true) {
  const finals = data().finals;
  const f = finals[final];
  if (!f || f.type !== 'single') return null;
  const singles = Object.entries(finals).filter(([k, v]) => v.type === 'single' && k !== final && allowedFinal(k));
  const same = singles.filter(([, v]) => v.sound === f.sound).map(([k]) => k);
  const diff = singles.filter(([, v]) => v.sound !== f.sound).map(([k]) => k);
  // bez „bliźniaka” o tym samym dźwięku odpowiedź zawsze brzmiałaby „inaczej” — takie pytanie nic nie uczy
  if (!same.length || !diff.length) return null;
  const other = same.length && rng() < 0.5 ? pick(same, rng) : pick(diff, rng);
  const o = finals[other];
  const cho = pick(GEN_CHO, rng);
  const jung = pick(GEN_JUNG, rng);
  let pair = [
    { fin: final, syl: H.compose(cho, jung, final), heard: H.compose(cho, jung, f.sound) },
    { fin: other, syl: H.compose(cho, jung, other), heard: H.compose(cho, jung, o.sound) },
  ];
  if (rng() < 0.5) pair = pair.reverse();
  const isSame = f.sound === o.sound;
  return {
    kind: 'choice',
    type: 'same',
    skill: final,
    skills: [final, other],
    item: `${pair[0].syl}|${pair[1].syl}`,
    prompt: 'Czy te dwie sylaby brzmią tak samo?',
    display: `${pair[0].syl}  ·  ${pair[1].syl}`,
    sub: 'ten sam początek, inny batchim',
    options: [
      { id: 'same', label: 'Tak samo', sub: '=' },
      { id: 'diff', label: 'Inaczej', sub: '≠' },
    ],
    answer: isSame ? 'same' : 'diff',
    reveal: `${pair[0].syl} → [${pair[0].heard}] · ${pair[1].syl} → [${pair[1].heard}]`,
    explain: isSame
      ? `${final} i ${other} na końcu sylaby brzmią identycznie: ${f.sound} [${soundRom(f.sound)}]. Różnicę widać w piśmie, nie słychać.`
      : `${final} → [${soundRom(f.sound)}], a ${other} → [${soundRom(o.sound)}] — to dwa różne dźwięki.`,
    tts: `${pair[0].heard}. ${pair[1].heard}.`,
  };
}

function jongSwaps(pron, rng) {
  const chars = [...pron];
  const out = [];
  chars.forEach((ch, i) => {
    const d = H.decompose(ch);
    if (!d || !SOUNDS.includes(d.jong)) return;
    for (const s of SOUNDS) {
      if (s === d.jong) continue;
      const copy = [...chars];
      copy[i] = H.compose(d.cho, d.jung, s);
      out.push(copy.join(''));
    }
  });
  return M.shuffle(out, rng);
}

function exRead(word, rng) {
  if (!word) return null;
  const correct = word.pron;
  // opcje pokazujemy łacinką (jak to brzmi) — zapis Hangulem byłby tym samym obrazkiem co słowo na górze
  const seen = new Set([H.romanizePron(correct)]);
  const distractors = [];
  const add = (p) => {
    if (!p || distractors.length >= 3) return;
    const label = H.romanizePron(p);
    if (seen.has(label) || /[ㄱ-ㅎ가-힣]/.test(label)) return;
    seen.add(label);
    distractors.push(p);
  };
  M.shuffle(word.wrong || [], rng).slice(0, 2).forEach(add);
  add(word.ko); // „czytam tak, jak jest napisane”
  (word.wrong || []).forEach(add);
  jongSwaps(correct, rng).forEach(add);
  const main = word.skills.find((s) => !s.startsWith('rule:'));
  return {
    kind: 'choice',
    type: 'read',
    skill: word.skills.find((s) => s.startsWith('rule:')) || main,
    skills: [...word.skills],
    item: word.id,
    prompt: 'Jak to brzmi na głos?',
    display: word.ko,
    sub: word.pl,
    options: M.shuffle([correct, ...distractors], rng).map((p) => ({ id: p, label: H.romanizePron(p) })),
    answer: correct,
    reveal: `${word.ko} → [${correct}] · ${H.romanizePron(correct)}`,
    explain: word.why || (data().finals[main] || {}).note || '',
    tts: word.ko,
  };
}

// słowa ćwiczące daną umiejętność, ale bez zasad i batchimów z dużo wyższych poziomów
function wordsFor(skill, allowedRule, allowedFinal = () => true) {
  return data().words.filter(
    (w) => w.skills.includes(skill) && ruleSkills(w).every(allowedRule) && w.skills.filter((s) => !s.startsWith('rule:')).every(allowedFinal)
  );
}

function makeExercise(skill, { allowedRule, allowedFinal, rng }) {
  const info = C.skillInfo(skill);
  if (!info) return null;
  if (info.kind === 'rule') {
    let words = wordsFor(skill, allowedRule, allowedFinal);
    if (!words.length) words = wordsFor(skill, allowedRule);
    if (!words.length) words = data().words.filter((w) => w.skills.includes(skill));
    return exRead(pick(words, rng), rng);
  }
  const readWords = wordsFor(skill, allowedRule, (f) => f === skill || allowedFinal(f));
  // proporcje typów ćwiczeń stroi MiMo (lib/tuning.js: mix_sound / mix_read / mix_same)
  const w = tuning.values();
  const types = [];
  for (let i = 0; i < w.mix_sound; i++) types.push('sound');
  if (info.type === 'single') for (let i = 0; i < w.mix_same; i++) types.push('same');
  if (readWords.length) for (let i = 0; i < w.mix_read; i++) types.push('read');
  if (!types.length) types.push(readWords.length ? 'read' : 'sound');
  const t = pick(types, rng);
  if (t === 'same') return exSame(skill, rng, allowedFinal) || exSound(skill, rng);
  if (t === 'read') return exRead(pick(readWords, rng), rng);
  return exSound(skill, rng) || exRead(pick(readWords, rng), rng);
}

// rozkłada zadania tak, żeby ta sama umiejętność nie leciała dwa razy pod rząd
function spreadOut(tasks) {
  const rest = [...tasks];
  const out = [];
  while (rest.length) {
    const prev = out[out.length - 1];
    let idx = rest.findIndex((t) => !prev || t.skill !== prev.skill);
    if (idx < 0) idx = 0;
    out.push(rest.splice(idx, 1)[0]);
  }
  return out;
}

// focus: lista kluczy umiejętności (np. ['ㅅ','rule:yeoneum']) — z planu MiMo; pusta = tryb adaptacyjny
// maxTier: ćwiczenia do lekcji — bez zasad i batchimów z poziomów, których lekcja jeszcze nie omawia
function buildExercises({ focus = [], count = 20, maxTier = null, rng = Math.random, now = Date.now() } = {}) {
  const states = C.batchimStates();
  const tier = C.batchimUnlockedTier(states);
  const all = C.batchimSkillKeys();
  const focusValid = [...new Set(focus.filter((k) => all.includes(k)))];
  const pool = focusValid.length ? focusValid : all.filter((k) => C.skillInfo(k).tier <= tier);
  const tierOf = (k) => (C.skillInfo(k) || { tier: 9 }).tier;
  const allowedRule = (r) => focusValid.includes(r) || tierOf(r) <= (maxTier ?? tier);
  const allowedFinal = (f) => focusValid.includes(f) || tierOf(f) <= (maxTier ?? tier + 1);
  const weight = (k) => M.priority(states.get(k), now) + (focusValid.includes(k) ? 0.5 : 0);

  const chosen = focusValid.length ? focusValid : M.weightedPick(pool, weight, Math.min(pool.length, 6), rng);
  const tasks = [];
  const used = new Set();
  let guard = 0;
  while (tasks.length < count && guard < count * 8) {
    guard += 1;
    // pierwszy obieg: każda wybrana umiejętność raz; potem częściej te słabsze
    const skill = tasks.length < chosen.length ? chosen[tasks.length] : M.weightedPick(chosen, weight, 1, rng)[0];
    const ex = makeExercise(skill, { allowedRule, allowedFinal, rng });
    if (!ex) continue;
    const sig = `${ex.type}:${ex.display}`;
    if (used.has(sig) && guard < count * 6) continue;
    used.add(sig);
    tasks.push(ex);
  }
  // poziom zadania = najwyższy poziom użytych zasad (do linku „zasada w Wiedzy”)
  return { tasks: spreadOut(tasks).map((t) => ({ ...t, tier: Math.max(...t.skills.map((k) => (C.skillInfo(k) || { tier: 0 }).tier)) })), tier, chosen };
}

function skillsOverview(now = Date.now()) {
  const states = C.batchimStates();
  const tier = C.batchimUnlockedTier(states);
  return {
    tier,
    skills: C.batchimSkillKeys().map((key) => ({
      ...C.skillInfo(key),
      ...M.summarize(states.get(key), now),
      unlocked: C.skillInfo(key).tier <= tier,
    })),
  };
}

module.exports = { buildExercises, skillsOverview, exSound, exSame, exRead, SOUNDS };

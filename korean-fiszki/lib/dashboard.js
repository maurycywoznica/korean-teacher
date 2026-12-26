// Diagnoza na pierwszym ekranie: co powinieneś znać, co Ci idzie źle i co aplikacja
// zaprojektowała do przećwiczenia. Bez AI — liczone z Twojej historii odpowiedzi.

const C = require('./content');
const B = require('./batchim');
const chapters = require('./chapters');
const coach = require('./coach');
const store = require('./store');
const M = require('./model');

function weakSpots(limit = 8) {
  const now = Date.now();
  const out = [];
  for (const deck of C.FLASH_DECKS) {
    const { items, states } = C.deckStates(deck, now);
    for (const it of items) {
      const st = states.get(it.id);
      if (!st || st.n < 2 || st.ewma >= 0.6) continue;
      const sum = M.summarize(st, now);
      out.push({
        kind: 'card',
        mod: deck,
        id: it.id,
        label: it.ko || it.char || it.id,
        sub: it.pl || it.name_pl || it.name_en || '',
        mastery: sum.mastery,
        acc: sum.acc,
        n: sum.n,
      });
    }
  }
  for (const [key, st] of C.batchimStates()) {
    if (st.n < 2 || st.ewma >= 0.6) continue;
    const info = C.skillInfo(key);
    const sum = M.summarize(st, now);
    out.push({
      kind: 'skill',
      mod: 'batchim',
      id: key,
      label: info ? info.short : key,
      sub: info ? info.label : '',
      mastery: sum.mastery,
      acc: sum.acc,
      n: sum.n,
    });
  }
  out.sort((a, b) => a.mastery - b.mastery);
  return out.slice(0, limit);
}

function overview() {
  const now = Date.now();
  const seen = { total: 0, weak: 0, due: 0 };
  for (const deck of C.FLASH_DECKS) {
    const { items, states } = C.deckStates(deck, now);
    for (const it of items) {
      const st = states.get(it.id);
      if (!st || st.n === 0) continue;
      const sum = M.summarize(st, now);
      seen.total += 1;
      if (sum.weak) seen.weak += 1;
      if (sum.due_in_h !== null && sum.due_in_h <= 0) seen.due += 1;
    }
  }
  const bo = B.skillsOverview(now);
  const seenSkills = bo.skills.filter((s) => s.seen);
  return {
    cards: seen,
    batchim: { seen: seenSkills.length, total: bo.skills.length, tier: bo.tier, weak: seenSkills.filter((s) => s.weak).length },
  };
}

function examsSummary() {
  const h = store.loadHistory();
  const exams = (h.exams || []).slice(-5).reverse();
  return exams.map((e) => ({ ts: e.ts, chapter: e.chapter, score: e.score, passed: e.passed }));
}

function build() {
  const tracks = chapters.statusList();
  const flat = tracks.flatMap((t) => t.chapters);
  const current = flat.filter((c) => c.status === 'current');
  const sug = coach.current();
  return {
    tracks,
    current: current.map((c) => ({ id: c.id, title: c.title, icon: c.icon, status: c.status })),
    next_up: current[0] || flat.find((c) => c.status === 'open') || null,
    weak: weakSpots(),
    overview: overview(),
    recent_exams: examsSummary(),
    suggestion: sug
      ? {
          headline: sug.headline,
          source: sug.source,
          ts: sug.ts,
          blocks: (sug.blocks || []).map((b) => ({ module: b.module, label: b.label, count: b.count, why: b.why, new: Boolean(b.new) })),
        }
      : null,
  };
}

module.exports = { build, weakSpots, overview };

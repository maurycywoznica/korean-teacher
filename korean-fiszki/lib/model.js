// Prosty model pamięci: pudełka Leitnera + średnia ważona ostatnich odpowiedzi.
// Używany do: wyboru, co podsunąć w sesji, i do skrótu danych dla MiMo.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// odstęp do kolejnej powtórki zależnie od pudełka (0 = nowe)
const BOX_INTERVALS = [0, 10 * MIN, 1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY];
const ALPHA = 0.35;

function emptyState(prior = 0.5) {
  return { n: 0, correct: 0, ewma: prior, box: 0, last_ts: null, last_ok: null, ms_sum: 0, ms_n: 0, wrong_streak: 0 };
}

// legacy: liczniki z progress.json (zapamiętane / nie wiem) bez historii w czasie
function stateFromLegacy(entry) {
  const st = emptyState();
  if (!entry) return st;
  const rem = entry.remembered || 0;
  const forg = entry.forgotten || 0;
  if (!rem && !forg) return st;
  st.n = rem + forg;
  st.correct = rem;
  st.ewma = (rem + 1) / (rem + forg + 2);
  st.box = entry.needs_review ? 1 : Math.min(3, 1 + Math.floor(rem / 3));
  st.last_ts = entry.last_action_at || null;
  st.last_ok = !entry.needs_review;
  st.legacy = true;
  return st;
}

function applyAttempt(st, ok, ts, ms) {
  st.n += 1;
  if (ok) st.correct += 1;
  st.ewma += ALPHA * ((ok ? 1 : 0) - st.ewma);
  if (ok) {
    // pudełko rośnie tylko, gdy od ostatniej odpowiedzi minęła choć połowa odstępu —
    // dziesięć dobrych odpowiedzi w jednej sesji nie udaje tygodniowej pamięci
    const since = st.last_ts ? ts - st.last_ts : Infinity;
    const need = BOX_INTERVALS[Math.min(st.box, BOX_INTERVALS.length - 1)] * 0.5;
    if (st.box <= 1 || since >= need) st.box = Math.min(st.box + 1, BOX_INTERVALS.length - 1);
    st.wrong_streak = 0;
  } else {
    st.box = 1;
    st.wrong_streak += 1;
  }
  if (ms && ms > 0 && ms < 120000) {
    st.ms_sum += ms;
    st.ms_n += 1;
  }
  st.last_ts = ts;
  st.last_ok = ok;
  return st;
}

function dueTs(st) {
  if (!st.last_ts) return null;
  return st.last_ts + BOX_INTERVALS[Math.min(st.box, BOX_INTERVALS.length - 1)];
}

function summarize(st, now = Date.now()) {
  const due = dueTs(st);
  return {
    n: st.n,
    acc: st.n ? Math.round((st.correct / st.n) * 100) : null,
    mastery: Math.round(st.ewma * 100),
    box: st.box,
    last_h: st.last_ts ? Math.round(((now - st.last_ts) / HOUR) * 10) / 10 : null,
    due_in_h: due ? Math.round(((due - now) / HOUR) * 10) / 10 : null,
    avg_ms: st.ms_n ? Math.round(st.ms_sum / st.ms_n) : null,
    seen: st.n > 0,
    mastered: st.box >= 3 && st.ewma >= 0.8,
    weak: st.n >= 2 && st.ewma < 0.6,
  };
}

// im wyżej, tym pilniej podsunąć
function priority(st, now = Date.now()) {
  if (!st.n) return 1.0; // nowe
  let p = (1 - st.ewma) * 2;
  const due = dueTs(st);
  if (due && due <= now) p += 1 + Math.min((now - due) / (3 * DAY), 1);
  if (st.last_ok === false) p += 0.6;
  if (st.wrong_streak >= 2) p += 0.4;
  // świeżo przerobione i dobrze znane — odpuść
  if (due && due > now && st.ewma > 0.75) p -= 0.8;
  return p;
}

// losowanie ważone bez powtórzeń
function weightedPick(items, weightFn, k, rng = Math.random) {
  const pool = items.map((it) => ({ it, w: Math.max(0.05, weightFn(it)) }));
  const out = [];
  while (out.length < k && pool.length) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let r = rng() * total;
    let idx = 0;
    for (; idx < pool.length; idx++) {
      r -= pool[idx].w;
      if (r <= 0) break;
    }
    idx = Math.min(idx, pool.length - 1);
    out.push(pool[idx].it);
    pool.splice(idx, 1);
  }
  return out;
}

function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

module.exports = {
  MIN, HOUR, DAY, BOX_INTERVALS,
  emptyState, stateFromLegacy, applyAttempt, dueTs, summarize, priority, weightedPick, shuffle,
};

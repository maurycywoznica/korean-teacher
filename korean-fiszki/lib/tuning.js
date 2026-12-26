// Ustawienia nauki, które MiMo może stroić (każda zmiana trafia do dziennika i da się ją cofnąć).
// Wartości leżą w db/settings.json (przetrwają reset postępów), dziennik w history.json.

const store = require('./store');

const PARAMS = {
  now_session_size: { label: 'Długość sesji „Na teraz”', unit: 'zadań', min: 5, max: 50, step: 1, default: 30, needs_ok: true },
  new_per_session: { label: 'Ile nowych rzeczy na sesję', unit: 'szt.', min: 0, max: 10, step: 1, default: 4 },
  // zdania mają własny limit: przy new_per_session = 1 prawie by nie wchodziły
  new_sentences: { label: 'Ile nowych zdań na sesję', unit: 'zdań', min: 0, max: 20, step: 1, default: 5, needs_ok: true },
  auto_advance_ms: { label: 'Tempo: przejście dalej po dobrej odpowiedzi', unit: 'ms (0 = czekaj na Enter)', min: 0, max: 3000, step: 100, default: 1100 },
  flash_session_size: { label: 'Długość sesji fiszek', unit: 'kart', min: 3, max: 40, step: 1, default: 40, needs_ok: true },
  batchim_session_size: { label: 'Długość sesji batchimu', unit: 'ćwiczeń', min: 4, max: 30, step: 1, default: 20, needs_ok: true },
  // „Orzech do zgryzienia”: najpierw kilka słów z problemowymi głoskami do
  // osłuchania, dopiero potem odpytywanie z tych samych rzeczy. 0 = bez orzecha.
  orzech_size: { label: '„Orzech do zgryzienia”: ile słów na rozbieg', unit: 'słów (0 = wyłączony)', min: 0, max: 15, step: 1, default: 5, needs_ok: true },
  mix_sound: { label: 'Waga ćwiczeń „Jak brzmi końcówka?”', unit: '', min: 0, max: 3, step: 1, default: 2 },
  mix_read: { label: 'Waga ćwiczeń „Jak to brzmi na głos?”', unit: '', min: 0, max: 3, step: 1, default: 2 },
  mix_same: { label: 'Waga ćwiczeń „Brzmią tak samo?”', unit: '', min: 0, max: 3, step: 1, default: 1 },
  unlock_threshold: { label: 'Próg odblokowania kolejnego poziomu batchimu', unit: '(0–1)', min: 0.6, max: 0.9, step: 0.05, default: 0.7 },
  // zasada siedmiu to decyzja ucznia — MiMo może ją tylko zaproponować, zmiana czeka na zgodę
  hide_after: { label: 'Ile razy „zapamiętane”, zanim karta zniknie na 24 h', unit: 'razy', min: 3, max: 10, step: 1, default: 7, needs_ok: true },
  // „Sprawdzian pamięci” na starcie sesji (bez podpowiedzi, z tego, co było)
  recall_size: { label: 'Sprawdzian pamięci na starcie sesji', unit: 'pytań (0 = wyłączony)', min: 0, max: 15, step: 1, default: 5, needs_ok: true },
};

function values() {
  const saved = (store.loadSettings().tuning || {});
  const out = {};
  for (const [k, p] of Object.entries(PARAMS)) out[k] = saved[k] ?? p.default;
  return out;
}

function get(key) {
  return values()[key];
}

function clamp(key, value) {
  const p = PARAMS[key];
  let v = Number(value);
  if (!Number.isFinite(v)) return null;
  v = Math.min(p.max, Math.max(p.min, v));
  v = Math.round(v / p.step) * p.step;
  return Math.round(v * 100) / 100;
}

function writeValue(key, value) {
  const s = store.loadSettings();
  s.tuning = { ...(s.tuning || {}), [key]: value };
  store.saveSettings(s);
}

// changes: [{param, value, why}] · source: 'mimo' | 'ty'
function propose(changes, { source = 'mimo', review_id = null, autoApply = true } = {}) {
  const h = store.loadHistory();
  h.tuning_log = h.tuning_log || [];
  const cur = values();
  const out = [];
  for (const c of changes || []) {
    if (!PARAMS[c.param]) continue;
    const to = clamp(c.param, c.value);
    if (to === null || to === cur[c.param]) continue;
    const apply = source !== 'mimo' || (autoApply && !PARAMS[c.param].needs_ok);
    const entry = {
      id: store.newId('t'),
      ts: Date.now(),
      param: c.param,
      from: cur[c.param],
      to,
      why: String(c.why || '').slice(0, 300),
      source,
      review_id,
      status: apply ? 'wprowadzona' : 'czeka na zgodę',
    };
    if (apply) {
      writeValue(c.param, to);
      cur[c.param] = to;
    }
    h.tuning_log.push(entry);
    out.push(entry);
  }
  if (h.tuning_log.length > 200) h.tuning_log = h.tuning_log.slice(-200);
  store.saveHistory(h);
  return out;
}

function decide(logId, action) {
  const h = store.loadHistory();
  const e = (h.tuning_log || []).find((x) => x.id === logId);
  if (!e) throw Object.assign(new Error('Nie ma takiej zmiany'), { status: 404 });
  if (action === 'zatwierdz' && e.status === 'czeka na zgodę') {
    writeValue(e.param, e.to);
    e.status = 'wprowadzona';
    e.decided_at = Date.now();
  } else if (action === 'odrzuc' && e.status === 'czeka na zgodę') {
    e.status = 'odrzucona';
    e.decided_at = Date.now();
  } else if (action === 'cofnij' && e.status === 'wprowadzona') {
    writeValue(e.param, e.from);
    e.status = 'cofnięta';
    e.decided_at = Date.now();
  } else {
    throw Object.assign(new Error(`Nie można „${action}” zmiany o statusie „${e.status}”`), { status: 400 });
  }
  store.saveHistory(h);
  return e;
}

function describe() {
  const v = values();
  return Object.entries(PARAMS).map(([key, p]) => ({ key, ...p, value: v[key] }));
}

module.exports = { PARAMS, values, get, propose, decide, describe };

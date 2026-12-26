// Klient „mózgu” (API zgodne z OpenAI Chat Completions). Dwóch dostawców:
//  deepseek (domyślny) — https://api-docs.deepseek.com, model deepseek-flash
//  mimo — Xiaomi MiMo, https://platform.xiaomimimo.com/docs
// Klucz: Ustawienia aplikacji (db/settings.json, chmod 600) albo zmienna DEEPSEEK_API_KEY / MIMO_API_KEY.

const store = require('./store');

const PROVIDERS = {
  deepseek: {
    label: 'DeepSeek',
    env: 'DEEPSEEK_API_KEY',
    key_url: 'https://platform.deepseek.com/api_keys',
    base_urls: [{ id: 'https://api.deepseek.com', label: 'DeepSeek API' }],
    // ponytail: tylko Flash; deepseek-v4-pro jest kilka razy droższy — wpisz ręcznie w „Inny model…”, gdy naprawdę trzeba
    models: [{ id: 'deepseek-flash', label: 'DeepSeek Flash — szybki i tani (polecany)' }],
    thinking: false, // skrypt robi ciężką robotę, model tylko nazywa wzorce — myślenie to zbędne tokeny
    max_field: 'max_tokens',
  },
  mimo: {
    label: 'Xiaomi MiMo',
    env: 'MIMO_API_KEY',
    key_url: 'https://platform.xiaomimimo.com/#/console/api-keys',
    base_urls: [
      { id: 'https://api.xiaomimimo.com/v1', label: 'Pay-as-you-go (klucz sk-…)' },
      { id: 'https://token-plan-sgp.xiaomimimo.com/v1', label: 'Token Plan — Singapur (klucz tp-…)' },
      { id: 'https://token-plan-ams.xiaomimimo.com/v1', label: 'Token Plan — Amsterdam (klucz tp-…)' },
      { id: 'https://token-plan-cn.xiaomimimo.com/v1', label: 'Token Plan — Chiny (klucz tp-…)' },
    ],
    models: [
      { id: 'mimo-v2.6-flash', label: 'MiMo V2.6 Flash — szybki i tani (polecany)' },
      { id: 'mimo-v2.6-pro', label: 'MiMo V2.6 Pro — najmocniejszy, wolniejszy' },
      { id: 'mimo-v2.6-pro-ultraspeed', label: 'MiMo V2.6 Pro Ultraspeed' },
    ],
    thinking: true,
    max_field: 'max_completion_tokens',
    key_header: true, // MiMo chce klucz także w nagłówku api-key
  },
};
const DEFAULT_PROVIDER = 'deepseek';

function providerName() {
  const p = store.loadSettings().brain_provider;
  return PROVIDERS[p] ? p : DEFAULT_PROVIDER;
}

function getConfig() {
  const name = providerName();
  const P = PROVIDERS[name];
  const s = store.loadSettings()[name] || {};
  const key = s.api_key || process.env[P.env] || '';
  const blocked = name === 'mimo' && (/^(?:t?tp)-/.test(key) || /token-plan/.test(s.base_url || ''));
  return {
    base_url: P.base_urls[0].id,
    model: P.models[0].id,
    thinking: P.thinking,
    auto_analysis: true,
    ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== null && v !== '')),
    provider: name,
    label: P.label,
    api_key: blocked ? '' : key,
    blocked_reason: blocked ? 'Klucz MiMo Token Plan służy tylko do kodowania, nie do backendu aplikacji. Lekcje i ćwiczenia działają bez niego. Do analiz podłącz klucz sk- z saldem albo przełącz mózg na DeepSeek.' : null,
    key_source: s.api_key ? 'settings' : process.env[P.env] ? 'env' : null,
  };
}

function publicConfig() {
  const c = getConfig();
  const P = PROVIDERS[c.provider];
  const k = c.api_key;
  return {
    provider: c.provider,
    label: c.label,
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label })),
    key_url: P.key_url,
    key_env: P.env,
    has_key: Boolean(k),
    blocked_reason: c.blocked_reason,
    key_hint: k ? `${k.slice(0, 3)}…${k.slice(-4)}` : null,
    key_source: c.key_source,
    base_url: c.base_url,
    model: c.model,
    thinking: Boolean(c.thinking),
    auto_analysis: Boolean(c.auto_analysis),
    presets: { base_urls: P.base_urls, models: P.models },
  };
}

function validBaseUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch {
    return false;
  }
}

// patch.provider przełącza dostawcę; reszta pól trafia do ustawień wybranego dostawcy
function updateConfig(patch) {
  const all = store.loadSettings();
  if (patch.provider !== undefined) {
    if (!PROVIDERS[patch.provider]) throw Object.assign(new Error('Nieznany dostawca mózgu'), { status: 400 });
    all.brain_provider = patch.provider;
  }
  const name = PROVIDERS[all.brain_provider] ? all.brain_provider : DEFAULT_PROVIDER;
  const next = { ...(all[name] || {}) };
  if (patch.clear_key) delete next.api_key;
  if (typeof patch.api_key === 'string' && patch.api_key.trim()) next.api_key = patch.api_key.trim();
  if (typeof patch.base_url === 'string' && patch.base_url.trim()) {
    const u = patch.base_url.trim().replace(/\/+$/, '');
    if (!validBaseUrl(u)) throw Object.assign(new Error('Adres API musi zaczynać się od https://'), { status: 400 });
    next.base_url = u;
  }
  if (typeof patch.model === 'string' && patch.model.trim()) {
    const m = patch.model.trim();
    if (!/^[\w.\-/:]{2,80}$/.test(m)) throw Object.assign(new Error('Dziwna nazwa modelu'), { status: 400 });
    next.model = m;
  }
  if (typeof patch.thinking === 'boolean') next.thinking = patch.thinking;
  if (typeof patch.auto_analysis === 'boolean') next.auto_analysis = patch.auto_analysis;
  store.saveSettings({ ...all, [name]: next });
  return publicConfig();
}

function friendlyError(cfg, status, body) {
  const who = cfg.label;
  const short = String(body || '').slice(0, 300);
  if (status === 401 || status === 403) return `${who} odrzucił klucz (${status}). Sprawdź klucz${cfg.provider === 'mimo' ? ' i czy pasuje do wybranego adresu API (sk- → Pay-as-you-go, tp- → Token Plan)' : ''}.`;
  if (status === 402) return `${who}: brak środków na koncie (402).`;
  if (status === 429) return `${who}: limit zapytań (429) — spróbuj za chwilę.`;
  if (status === 404) return `${who}: nie znaleziono (404) — sprawdź adres API i nazwę modelu. ${short}`;
  if (status === 400) return `${who}: błędne zapytanie (400). ${short}`;
  return `${who} HTTP ${status}: ${short}`;
}

async function chat({ messages, json = true, maxTokens = 8192, timeoutMs = 150000, thinking, temperature } = {}) {
  const cfg = getConfig();
  const P = PROVIDERS[cfg.provider];
  if (!cfg.api_key) throw Object.assign(new Error(cfg.blocked_reason || `Brak klucza ${cfg.label} — wklej go w Ustawieniach.`), { status: 400, code: cfg.blocked_reason ? 'TOKEN_PLAN_NOT_ALLOWED' : 'NO_KEY' });
  const url = `${cfg.base_url.replace(/\/+$/, '')}/chat/completions`;
  const think = Boolean(thinking ?? cfg.thinking);
  const body = {
    model: cfg.model,
    messages,
    [P.max_field]: maxTokens,
    stream: false,
    thinking: { type: think ? 'enabled' : 'disabled' },
  };
  if (json) body.response_format = { type: 'json_object' };
  if (typeof temperature === 'number') body.temperature = temperature;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.api_key}`,
        ...(P.key_header ? { 'api-key': cfg.api_key } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const msg = err.name === 'AbortError' ? `${cfg.label} nie odpowiedział w ${Math.round(timeoutMs / 1000)} s.` : `Brak połączenia z ${cfg.label}: ${err.message}`;
    throw Object.assign(new Error(msg), { status: 502 });
  }
  const text = await res.text();
  clearTimeout(timer);
  if (!res.ok) throw Object.assign(new Error(friendlyError(cfg, res.status, text)), { status: 502, upstream: res.status });
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error(`${cfg.label} zwrócił coś, co nie jest JSON-em.`), { status: 502 });
  }
  const choice = (data.choices || [])[0] || {};
  return {
    content: (choice.message && choice.message.content) || '',
    reasoning: (choice.message && choice.message.reasoning_content) || '',
    finish_reason: choice.finish_reason,
    usage: data.usage || null,
    model: data.model || cfg.model,
    ms: Date.now() - t0,
  };
}

// model czasem owija JSON w ```json … ``` — zdejmujemy opakowanie
function parseJsonLoose(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error('Nie da się odczytać JSON z odpowiedzi modelu.');
  }
}

// suma zużycia z kilku zapytań (próba + poprawka) — inaczej w historii zostaje koszt samej poprawki
function addUsage(a, b) {
  if (!a || !b) return a || b || null;
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (typeof (a[k] ?? b[k]) === 'number') out[k] = (a[k] || 0) + (b[k] || 0);
  return out;
}

async function chatJson(opts) {
  const first = await chat(opts);
  try {
    return { ...first, json: parseJsonLoose(first.content) };
  } catch {
    // jedna poprawka: dosyłamy odpowiedź i prosimy o czysty JSON
    const retry = await chat({
      ...opts,
      messages: [
        ...opts.messages,
        { role: 'assistant', content: first.content.slice(0, 6000) },
        { role: 'user', content: 'To nie był poprawny JSON. Zwróć wyłącznie poprawny obiekt JSON zgodny ze schematem, bez komentarzy i bez ```.' },
      ],
    });
    return { ...retry, usage: addUsage(first.usage, retry.usage), json: parseJsonLoose(retry.content), retried: true };
  }
}

async function testConnection() {
  const r = await chat({
    messages: [
      { role: 'system', content: 'Zwróć wyłącznie JSON.' },
      { role: 'user', content: 'Test połączenia. Odpowiedz {"ok": true, "hello": "<krótkie powitanie po koreańsku>"}' },
    ],
    maxTokens: 512,
    thinking: false,
    timeoutMs: 45000,
  });
  let parsed = null;
  try {
    parsed = parseJsonLoose(r.content);
  } catch {
    /* sam fakt odpowiedzi wystarczy */
  }
  return { ok: true, model: r.model, ms: r.ms, reply: parsed || r.content.slice(0, 200), usage: r.usage };
}

module.exports = { getConfig, publicConfig, updateConfig, chat, chatJson, addUsage, parseJsonLoose, testConnection, PROVIDERS };

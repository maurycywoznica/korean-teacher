const express = require('express');
const fs = require('fs');
const path = require('path');

const store = require('./lib/store');
const C = require('./lib/content');
const T = require('./lib/training');
const B = require('./lib/batchim');
const brain = require('./lib/brain');
const llm = require('./lib/llm');
const review = require('./lib/review');
const coach = require('./lib/coach');
const tuning = require('./lib/tuning');
const chapters = require('./lib/chapters');
const dashboard = require('./lib/dashboard');

const app = express();
const PORT = Number(process.env.PORT) || 17321;
// tylko ten komputer — w ustawieniach leży klucz API
const HOST = process.env.HOST || '127.0.0.1';
const AUDIO_DIR = path.join(__dirname, 'public', 'audio');

// ---------- ElevenLabs (wymowa) ----------
function loadEnvFile(file) {
  if (!file || !fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*"?([^"\n#]*)"?\s*$/);
    if (!m) continue;
    const [, key, value] = m;
    if (!process.env[key] && value) process.env[key] = value.trim();
    // .env.local może tylko wskazywać właściwy plik z kluczami
    if (key === 'ELEVENLABS_ENV' && value && value.trim() !== file) loadEnvFile(value.trim());
  }
}
// klucz mózgu DeepSeek może leżeć poza repo, jak inne klucze (wartości nigdy nie idą do logów)
loadEnvFile(path.join(process.env.HOME || '', '.config', 'deepseek', '.env'));
for (const f of [process.env.ELEVENLABS_ENV, path.join(__dirname, '.env'), path.join(__dirname, '.env.local'), path.join(process.env.HOME || '', '.config', 'elevenlabs', '.env')]) {
  if (process.env.ELEVENLABS_API_KEY) break;
  loadEnvFile(f);
}

const ELEVENLABS_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_v4';
const ELEVENLABS_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'Xb7hH8MSUJpSbSDYk0k2'; // Alice

async function synthesize(text, voiceId = ELEVENLABS_VOICE_ID, voiceSettings = { stability: 0.5, similarity_boost: 0.75 }) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw Object.assign(new Error('ELEVENLABS_API_KEY not set'), { status: 500 });
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL, voice_settings: voiceSettings }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw Object.assign(new Error(`ElevenLabs ${res.status}: ${body.slice(0, 200)}`), { status: 502 });
  }
  return Buffer.from(await res.arrayBuffer());
}

async function sendAudio(res, file, text, voiceId, voiceSettings) {
  const headers = () => res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=31536000, immutable' });
  if (fs.existsSync(file)) return headers().sendFile(file);
  const audio = await synthesize(text, voiceId, voiceSettings);
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  fs.writeFileSync(file, audio);
  return headers().send(audio);
}

// ---------- ochrona: API tylko z tej samej strony na localhost ----------
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
app.use('/api', (req, res, next) => {
  if (!ALLOWED_HOSTS.has(String(req.headers.host))) return res.status(403).json({ error: 'host not allowed' });
  const origin = req.headers.origin;
  if (origin && !['http://localhost', 'http://127.0.0.1'].some((o) => origin === `${o}:${PORT}`)) {
    return res.status(403).json({ error: 'origin not allowed' });
  }
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const wrap = (fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    if (!err.status || err.status >= 500) console.error(`[api] ${req.method} ${req.path}:`, err.message);
    res.status(err.status || 500).json({ error: err.message, code: err.code });
  }
};

// ---------- talie ----------
app.get('/api/decks', wrap(() => {
  const db = store.loadProgress();
  const now = Date.now();
  const decks = C.FLASH_DECKS.map((name) => {
    const items = C.loadDeck(name);
    const available = items.filter((it) => !T.isHidden(db.items[`${name}:${it.id}`], now));
    return {
      name,
      total: items.length,
      available: available.length,
      needs_review: available.filter((it) => db.items[`${name}:${it.id}`]?.needs_review).length,
    };
  });
  const bo = B.skillsOverview(now);
  const seen = bo.skills.filter((s) => s.seen);
  decks.push({
    name: 'batchim',
    total: bo.skills.length,
    seen: seen.length,
    tier: bo.tier,
    weak: seen.filter((s) => s.weak).length,
    due: seen.filter((s) => s.due_in_h !== null && s.due_in_h <= 0).length,
  });
  return { session_size: T.flashSize(), decks };
}));

app.get('/api/deck/:name', wrap((req) => {
  const { name } = req.params;
  if (!C.DECKS[name]) throw Object.assign(new Error('unknown deck'), { status: 400 });
  const db = store.loadProgress();
  const now = Date.now();
  return {
    name,
    items: C.loadDeck(name).map((it) => {
      const e = db.items[`${name}:${it.id}`];
      return { ...it, progress: T.publicEntry(`${name}:${it.id}`, e), hidden: T.isHidden(e, now) };
    }),
  };
}));

// Lekcje z zajęć: teoria, ćwiczenia i powtórka wyłącznie z wybranej lekcji.
const courses = require('./lib/courses');
app.get('/api/courses', wrap(() => courses.catalog()));
app.post('/api/courses/start', wrap((req) => courses.start(req.body || {})));
app.get('/api/courses/session/:id', wrap((req) => courses.session(req.params.id)));
app.post('/api/courses/answer', wrap((req) => courses.answer(req.body || {})));
app.post('/api/courses/next', wrap((req) => courses.next(String((req.body || {}).session_id || ''))));
app.post('/api/courses/mark', wrap((req) => courses.mark(req.body || {})));

app.get('/api/knowledge', wrap(() => C.loadKnowledge()));
app.post('/api/knowledge/read', wrap((req) => {
  const { topic, lesson, read = true } = req.body || {};
  return C.markLessonRead(String(topic || ''), String(lesson || ''), Boolean(read));
}));

// ---------- ścieżka rozdziałów + egzaminy + diagnoza ----------
app.get('/api/chapters', wrap(() => ({ tracks: chapters.statusList() })));
app.post('/api/chapters/exam/start', wrap((req) => chapters.examStart(String((req.body || {}).chapter || ''))));
app.post('/api/chapters/exam/answer', wrap((req) => {
  const b = req.body || {};
  return chapters.examAnswer(String(b.exam_id || ''), String(b.qid || ''), String(b.choice || ''));
}));
app.post('/api/chapters/exam/finish', wrap((req) => chapters.examFinish(String((req.body || {}).exam_id || ''))));
app.get('/api/dashboard', wrap(() => dashboard.build()));

app.get('/api/batchim', wrap(() => {
  const data = C.loadBatchim();
  return { ...B.skillsOverview(), sounds: data.sounds, words: data.words.length };
}));

// ---------- trening (jedna ścieżka dla fiszek, batchimu i rundy „Na teraz”) ----------
app.post('/api/train/start', wrap((req) => T.startSession(req.body || {})));
app.post('/api/train/answer', wrap((req) => T.recordAnswer(req.body || {})));
app.post('/api/train/finish', wrap((req) => {
  const r = T.finishSession(String((req.body || {}).session_id || ''));
  // mózg od razu myśli nad następną rundą (żeby kolejne wejście było gotowe); przegląd — gdy przyjdzie pora
  r.brain_started = coach.kick('koniec sesji') || review.maybeAutoReview('koniec sesji');
  return r;
}));

// stare endpointy (zgodność wstecz)
app.get('/api/session/:name', wrap((req) => {
  if (!C.FLASH_DECKS.includes(req.params.name)) throw Object.assign(new Error('unknown deck'), { status: 400 });
  return T.legacySession(req.params.name);
}));
app.post('/api/session/:name/:action(remember|forget)', wrap((req) => {
  return T.recordAnswer({ mod: req.params.name, item: (req.body || {}).item_id, ok: req.params.action === 'remember', type: 'flash' });
}));

// ---------- statystyki ----------
app.get('/api/stats', wrap(() => {
  const db = store.loadProgress();
  const now = Date.now();
  const items = Object.entries(db.items).map(([key, e]) => ({ ...T.publicEntry(key, e), hidden: T.isHidden(e, now) }));
  const digest = brain.buildDigest(now);
  return {
    items,
    batchim: B.skillsOverview(now),
    modules: Object.fromEntries(C.FLASH_DECKS.map((d) => [d, { ...digest.modules[d] }])),
    rhythm: digest.rhythm,
    attempts: store.loadAttempts().length,
  };
}));

app.post('/api/reset', wrap(() => ({ ok: true, backup: path.relative(__dirname, store.resetAll()) })));

// ---------- mózg (DeepSeek / MiMo) ----------
app.get('/api/settings', wrap(() => ({
  brain: llm.publicConfig(),
  elevenlabs: {
    has_key: Boolean(process.env.ELEVENLABS_API_KEY),
    voice: ELEVENLABS_VOICE_ID,
    model: ELEVENLABS_MODEL,
    lector: Boolean(process.env.ELEVENLABS_LECTOR_VOICE_ID),
  },
  tuning: tuning.describe(),
})));
app.post('/api/settings', wrap((req) => {
  const body = req.body || {};
  const changes = Object.entries(body.tuning || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([param, value]) => ({ param, value, why: 'ustawione ręcznie w Ustawieniach' }));
  if (changes.length) tuning.propose(changes, { source: 'ty' });
  return { brain: llm.updateConfig(body.brain || {}), tuning: tuning.describe() };
}));
app.post('/api/brain/test', wrap(() => llm.testConnection()));
app.get('/api/brain', wrap(() => brain.status()));
app.get('/api/brain/digest', wrap(() => brain.buildDigest()));

// ---------- „Na teraz”: co warto przećwiczyć w tej chwili ----------
app.get('/api/now', wrap(() => coach.status()));
app.post('/api/now/refresh', wrap(async () => {
  await coach.think('na żądanie');
  return coach.status();
}));
app.get('/api/now/input', wrap(() => coach.coachInput()));

// ---------- przegląd mózgu: obserwacje, strojenie aplikacji, propozycje rozwoju ----------
app.get('/api/brain/review', wrap(() => review.status()));
app.get('/api/brain/review/input', wrap(() => review.reviewInput()));
app.post('/api/brain/review', wrap(async () => {
  await review.runReview('ręcznie');
  return review.status(); // po zakończeniu (reviewing = false)
}));
app.post('/api/brain/proposals/:id', wrap((req) => {
  const { status, note } = req.body || {};
  return { proposal: review.setProposalStatus(req.params.id, String(status || ''), note) };
}));
app.post('/api/brain/tuning/:id', wrap((req) => ({ change: review.decideTuning(req.params.id, String((req.body || {}).action || '')) })));

// ---------- wymowa ----------
app.get('/api/tts/say', async (req, res) => {
  const text = String(req.query.q || '').trim();
  if (!text) return res.status(400).json({ error: 'q required' });
  if (text.length > 40) return res.status(400).json({ error: 'q too long' });
  const file = path.join(AUDIO_DIR, `say__${Buffer.from(text, 'utf8').toString('hex')}.mp3`);
  try {
    await sendAudio(res, file, text);
  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/tts/:deck/:id', async (req, res) => {
  const { deck, id } = req.params;
  const item = C.loadDeck(deck).find((it) => it.id === id);
  if (!item) return res.status(404).json({ error: 'unknown item' });
  if (!item.tts) return res.status(422).json({ error: 'item has no tts text' });
  try {
    await sendAudio(res, path.join(AUDIO_DIR, `${deck}__${id}.mp3`), item.tts);
  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/tts/warm', wrap(async (req) => {
  const { deck } = req.body || {};
  const decks = deck && C.DECKS[deck] ? [deck] : Object.keys(C.DECKS);
  const results = { generated: 0, cached: 0, failed: [] };
  for (const name of decks) {
    for (const item of C.loadDeck(name)) {
      if (!item.tts) continue;
      const file = path.join(AUDIO_DIR, `${name}__${item.id}.mp3`);
      if (fs.existsSync(file)) {
        results.cached += 1;
        continue;
      }
      try {
        fs.mkdirSync(AUDIO_DIR, { recursive: true });
        fs.writeFileSync(file, await synthesize(item.tts));
        results.generated += 1;
      } catch (err) {
        results.failed.push({ deck: name, id: item.id, error: err.message });
      }
    }
  }
  return { ok: true, ...results };
}));

app.get('/api/letters/browse', wrap((req) => {
  if (req.query.kind !== 'vowel') throw Object.assign(new Error('unknown kind'), { status: 400 });
  const L = require('./lib/letters');
  return { items: L.browseVowelCompounds(), lector: Boolean(process.env.ELEVENLABS_LECTOR_VOICE_ID) };
}));
app.get('/api/letters/read', wrap((req) => {
  const L = require('./lib/letters');
  const script = L.readScript(String(req.query.kind || ''), String(req.query.id || ''));
  if (!script) throw Object.assign(new Error('nie ma takiej lekcji'), { status: 404 });
  return { parts: script.parts.length, lector: Boolean(process.env.ELEVENLABS_LECTOR_VOICE_ID) };
}));

app.get('/api/tts/read', async (req, res) => {
  const kind = String(req.query.kind || '');
  const id = String(req.query.id || '').replace(/[^a-z0-9/_-]/gi, '');
  const part = Number(req.query.part || 0);
  const L = require('./lib/letters');
  const crypto = require('crypto');
  const script = L.readScript(kind, id);
  if (!script) return res.status(404).json({ error: 'nie ma takiej lekcji' });
  if (!process.env.ELEVENLABS_LECTOR_VOICE_ID) return res.status(422).json({ error: 'brak głosu lektora' });
  if (!Number.isInteger(part) || part < 0 || part >= script.parts.length) return res.status(400).json({ error: 'zły kawałek' });
  const hash = crypto.createHash('sha1').update(script.parts[part]).digest('hex').slice(0, 12);
  const safeId = id.replace(/\//g, '_');
  const file = path.join(AUDIO_DIR, `read__${kind}__${safeId}__${part}__${hash}.mp3`);
  try {
    await sendAudio(res, file, script.parts[part], process.env.ELEVENLABS_LECTOR_VOICE_ID, { stability: 0.65, similarity_boost: 0.8 });
  } catch (err) {
    console.error('TTS read:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ---------- start ----------
store.loadHistory(); // migracja przy pierwszym starcie (odtworzenie dawnych sesji)
app.listen(PORT, HOST, () => {
  console.log(`Korean Teacher → http://localhost:${PORT}`);
  console.log(`ElevenLabs TTS: ${process.env.ELEVENLABS_API_KEY ? `OK (voice ${ELEVENLABS_VOICE_ID}, model ${ELEVENLABS_MODEL})` : 'BRAK KLUCZA — audio nie zadziała'}`);
  const m = llm.publicConfig();
  console.log(`Mózg ${m.label}: ${m.has_key ? `OK (${m.model} @ ${m.base_url})` : `brak klucza — wklej w Ustawieniach (http://localhost:${PORT}/#settings) albo ustaw ${m.key_env}`}`);
  // przegląd mózgu „co jakiś czas” (sam pilnuje, czy jest o czym pisać); podpowiedź „Na teraz” liczy się przy wejściu
  setTimeout(() => review.maybeAutoReview('start serwera'), 60 * 1000).unref();
  setInterval(() => review.maybeAutoReview('co godzinę'), 60 * 60 * 1000).unref();
});

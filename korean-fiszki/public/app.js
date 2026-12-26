// Korean Teacher — frontend (vanilla JS, UI na Bulmie 1.0)
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// pojedyncze litery (jamo, np. ㄱ ㅅ) w polskim tekście renderują się malutko — dajemy im koreański font i rozmiar
const hl = (html) => html.replace(/[\u3131-\u318E]+(?:[ ,·]+[\u3131-\u318E]+)*/g, (m) => `<span class="jamo">${m}</span>`);
const escK = (s) => hl(esc(s));
const NOTE_CLS = { info: 'is-info', error: 'is-danger', ok: 'is-success', warn: 'is-warning' };
const note = (kind, html) => `<div class="notification ${NOTE_CLS[kind] || ''} is-light">${html}</div>`;
const tag = (text, cls = '') => `<span class="tag ${cls}">${text}</span>`;
function cardHtml({ title, right = '', body, cls = '' }) {
  return `<div class="card mb-4 ${cls}">
    <header class="card-header"><p class="card-header-title">${title}${right ? `<span>${right}</span>` : ''}</p></header>
    <div class="card-content">${body}</div>
  </div>`;
}

// domyślnie jasny; ciemny tylko z wyboru w Ustawieniach (za systemem ciemny wychodził zawsze, a apka ma być jasna)
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
}

// tekst karty w języku nauki: zdania mają `text`, słówka i zwroty `ko`, litery `char`
const textOf = (item) => item.text || item.ko || item.char;

const state = {
  autoplay: localStorage.getItem('kt-autoplay') !== '0',
  view: null,
  session: null,
  audio: null,
  grammar: null,
  builder: { initial: null, medial: null, final: null },
  drag: null,
  decks: {},
  planTimer: null,
};

const MODULE_LABELS = {
  samogloski: 'Samogłoski',
  spolgloski: 'Spółgłoski',
  polaczenia: 'Połączenia',
  slowa: 'Słówka',
  frazy: 'Zwroty',
  zdania: 'Zdania ze słuchu',
  gramatyka: 'Gramatyka',
  batchim: 'Batchim',
  powtorka: 'Sprawdzian pamięci',
  naprawa: 'Nadrabiam słabości',
};
const TYPE_LABELS = { sound: 'Dźwięk batchimu', read: 'Czytanie', same: 'Tak samo?', choice: 'Pytanie', exam: 'Egzamin', compose: 'Skład', hear: 'Słuch' };
const WEEKDAYS = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];

// ---------- API ----------
async function api(path, options) {
  try {
    const res = await fetch(path, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error || `HTTP ${res.status}`, code: data.code, status: res.status };
    return data;
  } catch (err) {
    return { error: `Serwer nie odpowiada (${err.message})` };
  }
}
const post = (path, body) =>
  api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

async function deckData(name) {
  if (!state.decks[name]) {
    const d = await api(`/api/deck/${name}`);
    state.decks[name] = d.items || [];
  }
  return state.decks[name];
}

// ---------- drobne pomocnicze ----------
function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), ms);
}

const pad = (n) => String(n).padStart(2, '0');
function fmtDate(ts) {
  const d = new Date(ts);
  return `${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function rel(ts, now = Date.now()) {
  const diff = ts - now;
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60000);
  let txt;
  if (min < 2) return 'teraz';
  if (min < 60) txt = `${min} min`;
  else if (min < 48 * 60) txt = `${Math.round(min / 60)} h`;
  else txt = `${Math.round(min / 1440)} dni`;
  return diff > 0 ? `za ${txt}` : `${txt} temu`;
}
function fmtGap(h) {
  if (h === null || h === undefined) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round((h / 24) * 10) / 10} dni`;
}

function showView(name) {
  $$('#app .view').forEach((v) => (v.hidden = v.id !== `view-${name}`));
  state.view = name;
  document.documentElement.classList.toggle('is-immersive', name === 'session' || name === 'exam');
  if (name !== 'home') clearTimeout(state.nowTimer);
  $$('.navbar [data-nav]').forEach((a) => a.classList.toggle('is-active', a.dataset.nav === name));
  $('#nav-menu').classList.remove('is-active');
  $('#burger').classList.remove('is-active');
  window.scrollTo({ top: 0 });
}

function go(route) {
  if (location.hash === `#${route}`) handleRoute();
  else location.hash = route;
}

// ---------- audio ----------
function stopAudio() {
  if (state.audio) {
    state.audio.pause();
    state.audio = null;
  }
}
function playUrl(src, onError) {
  stopAudio();
  state.readQueue = null;
  const audio = new Audio(src);
  state.audio = audio;
  const done = () => {
    if (state.audio === audio) state.audio = null;
  };
  audio.addEventListener('ended', done);
  audio.addEventListener('error', () => {
    if (onError && state.audio === audio) onError();
    done();
  });
  audio.play().catch(() => audio.error || done());
}
const playSay = (text, onError) => playUrl(`/api/tts/say?q=${encodeURIComponent(text)}`, onError);

function playQueue(urls) {
  stopAudio();
  state.readQueue = urls.slice();
  state.reading = true;
  const next = () => {
    const src = state.readQueue && state.readQueue.shift();
    if (!src) {
      state.reading = false;
      state.readKey = null;
      return;
    }
    const audio = new Audio(src);
    state.audio = audio;
    audio.addEventListener('ended', next);
    audio.addEventListener('error', () => {
      state.reading = false;
      toast('Nie udało się odtworzyć lektora');
    });
    audio.play().catch(() => {
      state.reading = false;
      toast('Nie udało się odtworzyć lektora');
    });
  };
  next();
}

async function playRead(kind, id) {
  const key = `${kind}:${id}`;
  if (state.reading && state.readKey === key) {
    stopAudio();
    state.reading = false;
    state.readKey = null;
    return;
  }
  const meta = await api(`/api/letters/read?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`);
  if (meta.error) {
    toast(meta.error);
    return;
  }
  if (!meta.lector) {
    toast('Brak głosu lektora — przycisk włączy się, gdy ustawisz głos i odsłuchasz próbkę.');
    return;
  }
  state.readKey = key;
  const urls = [];
  for (let i = 0; i < meta.parts; i++) urls.push(`/api/tts/read?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}&part=${i}`);
  playQueue(urls);
}

// ============================================================
//  HOME
// ============================================================
async function showHome() {
  showView('home');
  loadDiag();
  loadNow();
  loadObsTeaser();
  renderToday();
  const [decks, kb] = await Promise.all([api('/api/decks'), ensureKb(true)]);
  const bd = (decks.decks || []).find((d) => d.name === 'batchim');
  const intro = kb.topics.find((t) => t.id === 'batchim')?.lessons.find((l) => l.id === 'l0');
  const nudge = Boolean(bd && intro && !intro.read_at && bd.seen === 0);
  $('#batchim-hint').hidden = !nudge;
  $('#batchim-rules-link').classList.toggle('has-text-weight-bold', nudge);
  for (const deck of decks.decks || []) {
    const el = $(`#count-${deck.name}`);
    if (!el) continue;
    if (deck.name === 'batchim') {
      const bits = [`${deck.seen}/${deck.total} poznanych`, `poziom ${deck.tier}/5`];
      if (deck.due) bits.push(`${deck.due} do powtórki`);
      el.textContent = bits.join(' · ');
    } else {
      const review = deck.needs_review > 0 ? ` · ${deck.needs_review} do powtórki` : '';
      el.textContent = `${deck.available} dostępnych${review}`;
    }
  }
}

// ---------- „Na teraz” ----------
async function loadNow() {
  clearTimeout(state.nowTimer);
  const n = await api('/api/now');
  if (n.error) {
    $('#now-body').innerHTML = note('error', esc(n.error));
    return;
  }
  state.now = n;
  if (state.view === 'home') renderNow(n);
  // mózg liczy w tle — podmieniamy podpowiedź, gdy skończy (o ile jeszcze nie wystartowałeś)
  if (n.thinking) state.nowTimer = setTimeout(() => state.view === 'home' && loadNow(), 3000);
}

// wzorce błędów nazwane przez mózg (na stronie głównej i w Obserwacjach)
function patternsHtml(ps) {
  return ps
    .map(
      (p) => `<div class="obs-item">
        <p class="has-text-weight-bold">${escK(p.pattern)}</p>
        ${p.practice?.why ? `<p>→ ${escK(p.practice.why)}</p>` : ''}
        ${p.evidence ? `<p class="is-size-7 muted">📊 ${escK(p.evidence)}</p>` : ''}
      </div>`
    )
    .join('');
}

function nowBlock(b) {
  const items = b.focus_items || [];
  const chips = items
    .slice(0, 8)
    .map((f) => `<span class="tag is-rounded ko ${b.new ? 'is-warning is-light' : ''}" title="${esc(f.title)}">${esc(f.label)}</span>`)
    .join('');
  return `<div class="now-block ${b.new ? 'is-new' : ''}">
    <div class="now-block-head"><strong>${esc(b.label)}</strong>${b.new ? tag('nowe', 'is-warning is-light') : ''}${b.pattern ? tag('wzorzec', 'is-info is-light') : ''}<span class="muted is-size-7 ml-auto">${b.count} zadań</span></div>
    ${chips ? `<div class="tags">${chips}${items.length > 8 ? '<span class="tag is-rounded">…</span>' : ''}</div>` : b.module === 'zdania' ? '' : '<p class="muted is-size-7">dobierane z Twoich wyników</p>'}
    ${b.why ? `<p class="now-block-why">${escK(b.why)}</p>` : ''}
  </div>`;
}

function renderNow(n) {
  const s = n.suggestion;
  const ai = s.source !== 'local'; // 'ai' albo dawne 'mimo'
  const src = $('#now-source');
  if (n.thinking && !ai) {
    src.className = 'tag is-info is-light';
    src.innerHTML = '<span class="spinner"></span>Mózg myśli…';
  } else if (ai) {
    src.className = 'tag is-success is-light';
    src.textContent = `${s.by || 'MiMo'} · ${s.model || ''}`;
  } else {
    src.className = 'tag is-light';
    src.textContent = n.has_key ? 'na szybko, bez AI' : 'bez AI';
  }
  const total = s.blocks.reduce((a, b) => a + b.count, 0);
  const li = s.lesson_info;
  const lesson = li && !li.read ? note('warn', `📖 Zanim zaczniesz, przeczytaj: <a href="#wiedza/batchim/${esc(li.id)}"><strong>${esc(li.title)}</strong></a> (~${li.minutes} min) — potem wróć tu i jedziemy.`) : '';
  $('#now-body').innerHTML = `
    <p class="now-headline">${escK(s.headline)}</p>
    ${s.notes?.length ? `<ul class="now-notes">${s.notes.map((x) => `<li>${escK(x)}</li>`).join('')}</ul>` : ''}
    ${s.patterns?.length ? patternsHtml(s.patterns) : ''}
    <div class="now-blocks">${s.blocks.map(nowBlock).join('')}</div>
    ${lesson}`;
  const go = $('#btn-now');
  go.disabled = false;
  go.innerHTML = `Zaczynamy · ${total} zadań <kbd>Enter</kbd>`;
  const rf = $('#btn-now-refresh');
  rf.hidden = !n.has_key;
  rf.disabled = n.thinking;
  const meta = [];
  meta.push(ai ? `przygotowane ${esc(rel(s.ts))} przez ${esc(s.by || 'MiMo')}${s.patterns ? ' z wzorców Twoich błędów' : ' z całej Twojej historii'}` : `policzone ${esc(rel(s.ts))} z Twojej historii`);
  if (n.thinking) meta.push(`Mózg szykuje trafniejszą podpowiedź${n.thinking_for_s ? ` (${n.thinking_for_s} s)` : ''} — możesz już zaczynać`);
  else if (n.last_error) meta.push(`Mózg: ${esc(n.last_error.message)}`);
  if (!n.has_key) meta.push(`<a href="#settings">dodaj klucz ${esc(n.by)}</a>, żeby podpowiadało AI`);
  $('#now-meta').innerHTML = meta.join(' · ');
}

function startNow() {
  if ($('#btn-now').disabled) return;
  startTraining({ source: 'now', suggestion_id: state.now?.suggestion?.id });
}

async function refreshNow() {
  const btn = $('#btn-now-refresh');
  btn.classList.add('is-loading');
  $('#now-source').className = 'tag is-info is-light';
  $('#now-source').innerHTML = '<span class="spinner"></span>Mózg myśli…';
  const r = await post('/api/now/refresh');
  btn.classList.remove('is-loading');
  if (r.error) {
    if (!/już myśli/.test(r.error)) toast(r.error, 5000);
    return loadNow();
  }
  state.now = r;
  if (state.view === 'home') renderNow(r);
}

// ---------- obserwacje mózgu (zapowiedź na stronie głównej + licznik w menu) ----------
function updateMimoBadge(r) {
  const n = (r.pending_tuning || 0) + (r.proposals || []).filter((p) => p.status === 'nowa').length;
  const b = $('#nav-mimo-badge');
  b.hidden = !n;
  b.textContent = n;
}

async function loadObsTeaser() {
  const r = await api('/api/brain/review');
  const el = $('#obs-teaser');
  if (r.error) return;
  updateMimoBadge(r);
  if (!r.review) {
    el.hidden = true;
    return;
  }
  const bits = [];
  if (r.open_proposals) bits.push(`${r.open_proposals} propozycji rozwoju`);
  if (r.pending_tuning) bits.push(`${r.pending_tuning} zmian czeka na Twoją zgodę`);
  el.innerHTML = `<span class="obs-kicker">🔭 Obserwacje · ${esc(rel(r.review.ts))}</span>
    <span class="obs-headline">${escK(r.review.headline)}</span>
    <span class="muted is-size-7">${bits.length ? `${bits.join(' · ')} · ` : ''}zobacz →</span>`;
  el.hidden = false;
}

// ============================================================
//  DIAGNOZA (pierwszy ekran) + ŚCIEŻKA ROZDZIAŁÓW + EGZAMINY
// ============================================================
async function loadDiag() {
  const d = await api('/api/dashboard');
  if (d.error) {
    $('#diag-body').innerHTML = note('error', esc(d.error));
    return;
  }
  state.diag = d;
  if (state.view === 'home') renderDiag(d);
}

function renderDiag(d) {
  const flat = (d.tracks || []).flatMap((t) => t.chapters);
  const passed = flat.filter((c) => c.status === 'passed').length;
  $('#diag-scope').textContent = `${passed}/${flat.length} rozdziałów zaliczonych`;
  const next = d.next_up;
  const vowelNext = next && next.id === 'alfabet-3';
  const nextHtml = next
    ? `<div class="diag-next">
        <p class="diag-label">Następny krok</p>
        <p class="diag-next-title">${esc(next.icon || '')} <strong>${esc(next.title)}</strong></p>
        <div class="buttons mt-1">
          ${vowelNext
            ? `<a class="button is-primary is-small" href="#litery/zlozone">Ucz się</a>
               <button class="button is-small" data-letter-test="vowel">Sprawdź</button>`
            : `<button class="button is-primary is-small" data-start-chapter="${esc(next.id)}">Ćwicz materiał</button>`}
          <button class="button is-small" data-exam="${esc(next.id)}">Egzamin →</button>
        </div>
      </div>`
    : note('ok', 'Wszystkie rozdziały zaliczone — zostały powtórki. Świetna robota!');
  const weakHtml = d.weak?.length
    ? `<div class="diag-weak"><p class="diag-label">Co Ci idzie źle</p>
        <div class="tags">${d.weak
          .map((w) => `<span class="tag is-danger is-light" title="${esc(w.sub)} · ${w.n} odpowiedzi">${escK(w.label)} · ${w.acc}%</span>`)
          .join('')}</div></div>`
    : '<p class="muted is-size-7">Na razie brak słabych punktów — za mało danych, żebym coś wywnioskował.</p>';
  const ov = d.overview || {};
  const examsHtml = d.recent_exams?.length
    ? `<p class="is-size-7 muted mt-3">Ostatnie egzaminy: ${d.recent_exams
        .map((e) => `${esc(e.chapter)} ${e.score}%${e.passed ? ' ✓' : ''}`)
        .join(' · ')}</p>`
    : '';
  $('#diag-body').innerHTML = `
    ${nextHtml}
    ${weakHtml}
    <p class="is-size-7 muted mt-3">Poznane karty: <strong>${ov.cards?.total ?? 0}</strong> · słabe: <strong>${ov.cards?.weak ?? 0}</strong> · do powtórki: <strong>${ov.cards?.due ?? 0}</strong> · batchim: <strong>${ov.batchim?.seen ?? 0}/${ov.batchim?.total ?? 0}</strong> (poziom ${ov.batchim?.tier ?? 1}/5)</p>
    ${examsHtml}`;
}

// ---------- ścieżka ----------
const CH_STATUS = {
  passed: ['zaliczony ✓', 'is-success is-light'],
  current: ['następny', 'is-primary'],
  open: ['otwarty', 'is-info is-light'],
  locked: ['zablokowany', 'is-light'],
};

async function showSciezka() {
  showView('sciezka');
  const body = $('#sciezka-body');
  const d = await api('/api/chapters');
  if (d.error) {
    body.innerHTML = note('error', esc(d.error));
    return;
  }
  state.chapters = d.tracks;
  const all = (d.tracks || []).flatMap((t) => t.chapters);
  body.innerHTML = (d.tracks || [])
    .map(
      (track) => `<h2 class="title is-5 mt-5">${esc(track.title)}</h2>
      <p class="subtitle is-6 muted">${esc(track.desc || '')}</p>
      ${track.chapters
        .map((ch) => {
          const [stLabel, stCls] = CH_STATUS[ch.status] || CH_STATUS.locked;
          const reqNames = (ch.requires || [])
            .map((r) => (all.find((c) => c.id === r) || {}).title || r)
            .map(esc)
            .join(', ');
          const canDo = ch.status !== 'locked';
          const kn = ch.knowledge ? ch.knowledge.split('/') : null;
          return `<div class="card chapter-card mb-3 ${ch.status === 'locked' ? 'is-locked' : ''} ${ch.status === 'current' ? 'is-current' : ''}">
            <div class="card-content">
              <div class="chapter-head">
                <span class="chapter-icon">${esc(ch.icon || '📘')}</span>
                <div class="chapter-titles">
                  <p class="title is-5 mb-1">${esc(ch.title)} <span class="tag ${stCls}">${stLabel}</span>${ch.always_open ? ' <span class="tag is-info is-light">od pierwszego dnia</span>' : ''}</p>
                  <p class="muted is-size-7">${esc(ch.desc || '')}</p>
                </div>
                <div class="chapter-meta">
                  ${ch.status === 'passed' ? tag(`egzamin ${ch.score}%`, 'is-success is-light') : ''}
                  ${ch.attempts && ch.status !== 'passed' ? tag(`ostatni wynik ${ch.last_score}%`, 'is-warning is-light') : ''}
                  ${tag(`${ch.items} ${ch.scope?.module === 'batchim' ? 'umiejętności' : 'kart'}`, 'is-light')}
                </div>
              </div>
              ${ch.status === 'locked' && reqNames ? `<p class="is-size-7 muted">Wymaga: ${reqNames}</p>` : ''}
              <div class="buttons mt-3">
                ${canDo && ch.id === 'alfabet-3' ? `<a class="button is-primary is-small" href="#litery/zlozone">Ucz się</a>` : ''}
                ${canDo && ch.id === 'alfabet-3' ? `<button class="button is-small" data-letter-test="vowel">Sprawdź</button>` : ''}
                ${canDo && ch.id !== 'alfabet-3' ? `<button class="button is-primary is-small" data-start-chapter="${esc(ch.id)}">Ćwicz materiał</button>` : ''}
                ${canDo ? `<button class="button is-small" data-exam="${esc(ch.id)}">Egzamin · ${ch.exam.size} pytań, ≥${Math.round(ch.exam.pass * 100)}%</button>` : ''}
                ${kn ? `<a class="button is-small is-text" href="#wiedza/${esc(kn[0])}/${esc(kn[1])}">Zasady</a>` : ''}
              </div>
            </div>
          </div>`;
        })
        .join('')}`
    )
    .join('');
}

// ---------- egzamin ----------
async function startExam(chapterId) {
  stopAudio();
  const data = await post('/api/chapters/exam/start', { chapter: chapterId });
  if (data.error) {
    toast(data.error, 5000);
    return;
  }
  state.exam = { ...data, index: 0, ok: 0, bad: 0, answered: false, finished: false };
  if (location.hash !== '#egzamin') location.hash = 'egzamin';
  else showView('exam');
  $('#exam-done').hidden = true;
  $('#exam-zone').hidden = false;
  renderExam();
}

function renderExam() {
  const x = state.exam;
  const q = x.questions[x.index];
  $('#exam-title').textContent = `Egzamin · ${x.chapter.title}`;
  $('#exam-sub').textContent = `Bez podpowiedzi · zaliczenie od ${Math.round(x.chapter.pass * 100)}%`;
  $('#exam-progress').max = x.questions.length;
  $('#exam-progress').value = x.index;
  $('#exam-progress-text').textContent = `${x.index + 1} / ${x.questions.length}`;
  $('#exam-prompt').textContent = q.prompt;
  $('#exam-word').innerHTML = escK(q.display || '');
  $('#exam-exsub').textContent = q.sub || '';
  $('#exam-options').classList.toggle('is-long', q.options.some((o) => o.label.length > 12));
  $('#exam-options').innerHTML = q.options
    .map(
      (o, i) => `<button type="button" class="opt" data-exam-opt="${esc(o.id)}"><kbd>${i + 1}</kbd>
        <span class="opt-label ${/[ㄱ-ㅎ가-힣]/.test(o.label) ? 'ko' : 'is-latin'}">${esc(o.label)}</span></button>`
    )
    .join('');
  $('#exam-feedback').hidden = true;
  x.answered = false;
  $('#exam-meta').textContent = `Dobrze: ${x.ok} · Źle: ${x.bad}`;
}

async function examChoose(optId) {
  const x = state.exam;
  if (!x || x.answered || x.finished) return;
  const q = x.questions[x.index];
  x.answered = true;
  const r = await post('/api/chapters/exam/answer', { exam_id: x.exam_id, qid: q.qid, choice: optId });
  if (r.error) {
    toast(r.error);
    x.answered = false;
    return;
  }
  if (r.ok) x.ok += 1;
  else x.bad += 1;
  $$('#exam-options .opt').forEach((b) => {
    b.disabled = true;
    if (b.dataset.examOpt === r.correct) b.classList.add('is-correct');
    else if (b.dataset.examOpt === optId) b.classList.add('is-wrong');
  });
  $('#exam-verdict').className = `ex-verdict ${r.ok ? 'ok' : 'bad'}`;
  $('#exam-verdict').textContent = r.ok ? 'Dobrze!' : 'Nie tym razem';
  $('#exam-reveal').textContent = r.reveal || '';
  $('#exam-explain').innerHTML = escK(r.explain || '');
  $('#btn-exam-audio').hidden = !q.tts;
  $('#exam-feedback').hidden = false;
  $('#exam-meta').textContent = `Dobrze: ${x.ok} · Źle: ${x.bad}`;
  $('#btn-exam-next').focus();
}

async function examNext() {
  const x = state.exam;
  if (!x || !x.answered || x.finished) return;
  x.index += 1;
  if (x.index < x.questions.length) {
    renderExam();
    return;
  }
  x.finished = true;
  const r = await post('/api/chapters/exam/finish', { exam_id: x.exam_id });
  if (r.error) {
    toast(r.error, 5000);
    return;
  }
  $('#exam-zone').hidden = true;
  $('#exam-progress').value = $('#exam-progress').max;
  $('#exam-progress-text').textContent = `${x.questions.length} / ${x.questions.length}`;
  const dz = $('#exam-done');
  dz.hidden = false;
  const pct = r.score;
  dz.innerHTML = doneHtml({
    title: r.passed ? 'Rozdział zaliczony!' : 'Jeszcze nie tym razem',
    score: `${pct}%`,
    scoreLabel: `poprawnie ${r.correct} z ${r.total} · próg zaliczenia ${Math.round(x.chapter.pass * 100)}%`,
    tone: pct >= 80 ? 'ok' : pct >= 50 ? 'mid' : 'low',
    extra: `${r.newly_unlocked?.length ? note('ok', `🔓 Odblokowane: ${r.newly_unlocked.map((c) => `<strong>${esc(c.icon || '')} ${esc(c.title)}</strong>`).join(', ')}`) : ''}
      ${r.passed ? note('info', 'Karty z tego rozdziału zostają już tylko jako powtórki.') : note('warn', 'Wróć do materiału, poćwicz i spróbuj jeszcze raz — próg jest po to, żebyś nie szedł dalej z dziurami.')}`,
    actions: `${r.passed ? '<button class="button is-primary is-medium" data-go="sciezka">Dalej na ścieżce →</button>' : `<button class="button is-primary is-medium" data-start-chapter="${esc(x.chapter.id)}">Poćwicz materiał jeszcze raz</button>`}
        <button class="button" data-exam="${esc(x.chapter.id)}">Powtórz egzamin</button>
        <button class="button" data-go="home">Na Start</button>`,
  });
  if (r.passed) celebrate(dz);
}

// ============================================================
//  OBSERWACJE mózgu (przegląd, strojenie, propozycje rozwoju)
// ============================================================
async function showObservations() {
  showView('mimo');
  await loadObservations();
  api('/api/now/input').then((d) => {
    $('#digest-pre').textContent = JSON.stringify(d, null, 2);
  });
}

async function loadObservations() {
  clearTimeout(state.reviewTimer);
  const r = await api('/api/brain/review');
  if (r.error) {
    $('#mimo-body').innerHTML = note('error', esc(r.error));
    return;
  }
  state.review = r;
  renderObservations(r);
  if (r.reviewing) state.reviewTimer = setTimeout(() => state.view === 'mimo' && loadObservations(), 3000);
}

const TUNE_CLS = { wprowadzona: 'is-success is-light', 'czeka na zgodę': 'is-warning', cofnięta: 'is-light', odrzucona: 'is-light' };
function tuningRow(e) {
  const p = (state.review?.settings || []).find((x) => x.key === e.param);
  const btn = (act, label, cls = '') => `<button class="button is-small ${cls}" data-tune="${esc(e.id)}" data-act="${act}">${label}</button>`;
  const actions = e.status === 'wprowadzona' ? btn('cofnij', '↶ Cofnij') : e.status === 'czeka na zgodę' ? btn('zatwierdz', '✓ Zgoda', 'is-success') + btn('odrzuc', 'Nie') : '';
  return `<div class="tune-row">
    <div class="tune-main">
      <p><strong>${esc(p?.label || e.param)}</strong>: ${esc(String(e.from))} → <strong>${esc(String(e.to))}</strong> ${tag(esc(e.status), TUNE_CLS[e.status] || '')}</p>
      ${e.why ? `<p class="is-size-7">${escK(e.why)}</p>` : ''}
      <p class="is-size-7 muted">${esc(fmtDate(e.ts))} · ${e.source === 'mimo' ? 'zmiana od mózgu' : 'Twoja zmiana'}</p>
    </div>
    <div class="buttons">${actions}</div>
  </div>`;
}

const PROP_CLS = { nowa: 'is-info is-light', 'do zrobienia': 'is-success', wdrożona: 'is-success is-light', odrzucona: 'is-light' };
function proposalCard(p) {
  const btn = (st, label, cls = '') => `<button class="button is-small ${cls}" data-prop="${esc(p.id)}" data-status="${st}">${label}</button>`;
  const actions =
    p.status === 'nowa'
      ? btn('do zrobienia', '👍 Zbudujmy to', 'is-success') + btn('odrzucona', 'Nie teraz')
      : p.status === 'do zrobienia'
        ? btn('nowa', '↶ Jednak nie teraz')
        : p.status === 'odrzucona'
          ? btn('nowa', 'Przywróć')
          : '';
  const open = p.status === 'nowa' || p.status === 'do zrobienia';
  return `<div class="proposal ${open ? '' : 'is-closed'}">
    <div class="proposal-head">
      <p class="has-text-weight-bold">${escK(p.title)}</p>
      <div class="tags">${tag(esc(p.status), PROP_CLS[p.status] || '')}${tag(esc(p.kind), 'is-light')}${p.priority === 'wysoki' ? tag('ważne', 'is-danger is-light') : ''}</div>
    </div>
    ${
      open
        ? `<dl class="proposal-body">
      ${p.problem ? `<dt>Co widzę</dt><dd>${escK(p.problem)}</dd>` : ''}
      <dt>Pomysł</dt><dd>${escK(p.idea)}</dd>
      ${p.measure ? `<dt>Po czym poznamy, że działa</dt><dd>${escK(p.measure)}</dd>` : ''}
    </dl>
    ${p.content ? `<details class="mt-2"><summary class="is-size-7">Gotowa treść od mózgu (sprawdzimy ją przed użyciem)</summary><pre class="proposal-content">${esc(p.content)}</pre></details>` : ''}`
        : p.note
          ? `<p class="is-size-7 muted">${escK(p.note)}</p>`
          : ''
    }
    <div class="buttons mt-2">${actions}</div>
  </div>`;
}

function renderObservations(r) {
  updateMimoBadge(r);
  $('#btn-review').disabled = r.reviewing || !r.has_key;
  $('#btn-review').classList.toggle('is-loading', r.reviewing);
  $('#review-status').innerHTML = r.reviewing
    ? note('info', '<span class="spinner"></span>Mózg robi przegląd Twojej nauki… zwykle 20–90 s.')
    : !r.has_key
      ? note('warn', `Brak klucza ${esc(r.brain)} — <a href="#settings">wklej go w Ustawieniach</a>.`)
      : r.last_error
        ? note('error', `Ostatni przegląd nie wyszedł: ${esc(r.last_error.message)}`)
        : '';
  let html = '';
  if (r.patterns) {
    html += cardHtml({
      title: 'Wzorce, których sam nie widzisz',
      right: tag(esc(rel(r.patterns.ts)), 'is-light'),
      body: `${patternsHtml(r.patterns.patterns)}
        <p class="is-size-7 muted">Skrypt liczy wzorce z całej historii odpowiedzi, ${esc(r.patterns.by || 'mózg')} (${esc(r.patterns.model || '')}) wybiera i nazywa najważniejsze. Ćwiczenie do nich trafia na początek „Na teraz”.</p>`,
    });
  }
  if (r.review) {
    const v = r.review;
    html += cardHtml({
      title: 'Co widzę',
      right: tag(esc(rel(v.ts)), 'is-light'),
      body: `<p class="now-headline">${escK(v.headline)}</p>
        ${v.observations
          .map(
            (o) => `<div class="obs-item">
              <p class="has-text-weight-bold">${escK(o.title)}</p>
              ${o.detail ? `<p>${escK(o.detail)}</p>` : ''}
              ${o.evidence ? `<p class="is-size-7 muted">📊 ${escK(o.evidence)}</p>` : ''}
            </div>`
          )
          .join('')}
        ${v.previous_effects ? note('info', `<strong>Czy wcześniejsze zmiany pomogły:</strong> ${escK(v.previous_effects)}`) : ''}
        <p class="is-size-7 muted">${v.reason?.startsWith('auto') ? 'przegląd automatyczny' : 'przegląd na żądanie'} · ${esc(fmtDate(v.ts))} · przejrzane ${v.answers_seen} odpowiedzi${v.duration_ms ? ` · ${Math.round(v.duration_ms / 1000)} s` : ''}</p>`,
    });
  } else {
    html += `<div class="box empty-state mb-4">Mózg nie zrobił jeszcze przeglądu. Zrobi go sam po kilku sesjach — albo kliknij „Zrób przegląd teraz”.</div>`;
  }
  html += cardHtml({
    title: 'Co mózg zmienił w aplikacji',
    body: `${r.tuning_log.length ? r.tuning_log.map(tuningRow).join('') : '<p class="muted">Jeszcze nic — mózg zmienia ustawienia dopiero, gdy dane to uzasadniają.</p>'}
      <details class="mt-3"><summary class="is-size-7">Ustawienia nauki, które mózg może stroić</summary>
        <div class="table-container"><table class="table is-fullwidth is-narrow mt-2"><tbody>${r.settings
          .map(
            (p) => `<tr><td>${esc(p.label)}</td><td class="has-text-right"><strong>${p.value}</strong> <span class="muted is-size-7">${esc(p.unit)} · ${p.min}–${p.max}</span>${p.needs_ok ? ` ${tag('za Twoją zgodą', 'is-light')}` : ''}</td></tr>`
          )
          .join('')}</tbody></table></div>
      </details>`,
  });
  const order = ['do zrobienia', 'nowa', 'wdrożona', 'odrzucona'];
  const props = [...r.proposals].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  html += cardHtml({
    title: 'Co zbudować w aplikacji',
    right: tag(`${r.open_proposals} otwartych`, 'is-light'),
    body: `<p class="is-size-7 muted mb-3">Zasada projektu: każdą rozbudowę aplikacji zaczynamy od tej listy. „Zbudujmy to” = idzie do roboty jako pierwsze.</p>
      ${props.length ? props.map(proposalCard).join('') : '<p class="muted">Jeszcze brak propozycji.</p>'}`,
  });
  $('#mimo-body').innerHTML = html;
}

async function runReview() {
  $('#btn-review').classList.add('is-loading');
  $('#review-status').innerHTML = note('info', '<span class="spinner"></span>Mózg robi przegląd Twojej nauki… zwykle 20–90 s.');
  const r = await post('/api/brain/review');
  $('#btn-review').classList.remove('is-loading');
  if (r.error) {
    $('#review-status').innerHTML = note('error', esc(r.error));
    return;
  }
  state.review = r;
  renderObservations(r);
  toast('Przegląd gotowy ✓');
}

// ---------- historia sesji (Postępy) ----------
function sittingsHtml(b) {
  const r = b.rhythm || {};
  const sits = [...(b.sittings || [])].reverse().slice(0, 14);
  if (!sits.length) return `<p class="muted">Brak sesji — zacznij od „Na teraz”.</p>`;
  const chips = [
    `dni z nauką: <strong>${r.days_active ?? 0}</strong>`,
    `seria: <strong>${r.streak_days ?? 0}</strong> dni`,
    r.hours_since_last !== null && r.hours_since_last !== undefined ? `od ostatniej: <strong>${fmtGap(r.hours_since_last)}</strong>` : null,
  ].filter(Boolean);
  return `
    <div class="tags">${chips.map((c) => `<span class="tag is-medium is-light">${c}</span>`).join('')}</div>
    <div class="table-container">
    <table class="table is-fullwidth is-hoverable is-narrow">
      <thead><tr><th>Kiedy</th><th>Czas</th><th>Odpowiedzi</th><th>Skuteczność</th><th>Przerwa</th><th>Moduły</th></tr></thead>
      <tbody>
        ${sits
          .map(
            (s) => `<tr>
          <td>${esc(fmtDate(s.start))}${s.reconstructed ? ` ${tag('odtworzona', 'is-light')}` : ''}</td>
          <td>${s.minutes} min</td>
          <td>${s.answers}${s.reconstructed ? '+' : ''}</td>
          <td>${s.accuracy === null ? '—' : `${s.accuracy}%`}</td>
          <td>${fmtGap(s.gap_h)}</td>
          <td class="is-size-7">${Object.entries(s.modules).map(([m, n]) => `${esc(MODULE_LABELS[m] || m)} ${n}`).join(', ')}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table></div>
    ${sits.some((s) => s.reconstructed) ? '<p class="is-size-7 muted">„odtworzona” = sprzed zapisywania sesji (liczby to dolne oszacowanie).</p>' : ''}`;
}

// ============================================================
//  TRENING (fiszki + ćwiczenia + runda „Na teraz”) — tryb skupienia
// ============================================================
async function startTraining(params) {
  stopAudio();
  ensureKb();
  const data = await post('/api/train/start', params);
  if (data.error) {
    toast(data.error);
    return;
  }
  state.session = { ...data, params, index: 0, ok: 0, bad: 0, streak: 0, best: 0, finished: false, answered: false, busy: false, flipped: false, startedAt: Date.now() };
  updateCombo();
  updateAutoplayBtn();
  $('#session-title').textContent = data.title;
  if (location.hash !== '#trening') location.hash = 'trening';
  showView('session');
  if (!data.tasks.length) {
    $('#flash-zone').hidden = true;
    $('#choice-zone').hidden = true;
    const dz = $('#done-zone');
    dz.hidden = false;
    dz.innerHTML = `<div class="done-card"><p class="done-title">Brak kart</p><p class="muted">Wszystko odpoczywa (zapamiętane wiele razy). Wróć później albo wybierz inny moduł.</p>
      <button class="button mt-3" data-go="home">Wróć</button></div>`;
    updateProgress();
    return;
  }
  renderTask();
}

function currentTask() {
  const s = state.session;
  return s ? s.tasks[s.index] : null;
}

function updateProgress() {
  const s = state.session;
  const total = s.tasks.length;
  const done = Math.min(s.index, total);
  const bar = $('#progress');
  bar.max = Math.max(total, 1);
  bar.value = total ? done : 1;
  $('#progress-text').textContent = `${Math.min(done + 1, total)} / ${total}`;
  const t = currentTask();
  const blocks = s.blocks || [];
  const hasOrzech = (s.tasks || []).some((x) => x.phase === 'orzech');
  if (t && t.phase === 'powtorka') {
    $('#block-info').textContent = '🧠 Sprawdzian pamięci — bez podpowiedzi. Najpierw spróbuj sobie przypomnieć, potem sprawdź.';
  } else if (t && t.phase === 'naprawa') {
    $('#block-info').textContent = '🎯 Nadrabiam słabości — same Twoje błędy z poprzednich sesji.';
  } else if (t && t.phase === 'orzech') {
    $('#block-info').textContent = '🥜 Orzech do zgryzienia — słowa z głoskami, które sprawiają problem. Posłuchaj (klawisz S), obejrzyj budowę, potem „znam / nie znam”.';
  } else if (t && s.params.source === 'now' && t.block !== undefined) {
    const b = blocks[t.block];
    $('#block-info').textContent = `${hasOrzech ? '📝 Odpytywanie · ' : ''}${t.warmup ? '🔥 rozgrzewka (najsłabsze) · ' : b.new ? '✨ nowe · ' : ''}${b.label}${b.why ? ` — ${b.why}` : ''}`;
  } else if (t && blocks.length > 1 && t.block !== undefined) {
    const b = blocks[t.block];
    $('#block-info').textContent = `Blok ${t.block + 1}/${blocks.length}: ${b.label}${b.why ? ` — ${b.why}` : ''}`;
  } else if (blocks.length === 1 && blocks[0].module === 'batchim') {
    $('#block-info').textContent = blocks[0].why || '';
  } else {
    $('#block-info').textContent = '';
  }
}

function renderTask() {
  const s = state.session;
  const t = currentTask();
  updateProgress();
  $('#done-zone').hidden = true;
  if (!t) {
    finishTraining();
    return;
  }
  s.answered = false;
  s.shownAt = performance.now();
  // zdejmij fokus z klikniętego przycisku — inaczej spacja/enter „klika” go drugi raz
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (t.kind === 'flash') {
    $('#choice-zone').hidden = true;
    $('#flash-zone').hidden = false;
    renderCard(t);
  } else {
    $('#flash-zone').hidden = true;
    $('#choice-zone').hidden = false;
    renderChoice(t);
  }
}

// ---------- fiszka ----------
function detailRow(label, value) {
  return `<div class="detail-row"><span class="detail-label">${esc(label)}</span><span class="detail-value">${esc(value)}</span></div>`;
}

function structureBlock(syl) {
  if (!syl) return '';
  const cho = syl.cho || '—';
  const jung = syl.jung || '—';
  const jong = syl.jong || '∅'; // nie „—”, bo w koreańskim foncie wygląda jak ㅡ
  return `<div class="syl-struct">
      <div class="syl-struct-label">struktura sylaby</div>
      <div class="syl-struct-body">
        <div class="syl-part"><span class="syl-part-tag">초성</span><span class="syl-part-char">${esc(cho)}</span></div>
        <div class="syl-part"><span class="syl-part-tag">중성</span><span class="syl-part-char">${esc(jung)}</span></div>
        <div class="syl-part syl-part-jong"><span class="syl-part-tag">종성</span><span class="syl-part-char">${esc(jong)}</span></div>
      </div>
      <div class="syl-struct-eq ko">${esc(syl.char)} <span class="dim">= ${esc(cho)} + ${esc(jung)}${syl.jong ? ` + ${esc(jong)}` : ''} → ${esc(syl.rom || '')}</span></div>
    </div>`;
}

function syllableButtons(item) {
  return (item.syllables || [])
    .map(
      (s) => `<button type="button" class="syllable-btn" data-say="${esc(s.char)}" title="kliknij, aby usłyszeć sylabę">
        <span class="syllable-char">${esc(s.char)}</span><span class="syllable-rom">${esc(s.rom || '')}</span></button>`
    )
    .join('');
}

function setCardSides(flipped) {
  const front = $('#flashcard .flashcard-front');
  const back = $('#flashcard .flashcard-back');
  front.toggleAttribute('aria-hidden', flipped);
  front.toggleAttribute('inert', flipped);
  back.toggleAttribute('aria-hidden', !flipped);
  back.toggleAttribute('inert', !flipped);
}

function flip() {
  const s = state.session;
  if (!s || currentTask()?.kind !== 'flash') return;
  s.flipped = !s.flipped;
  if (s.flipped && !s.revealed) {
    s.revealed = true;
    if (isSentence(currentTask())) revealSentence(currentTask().card);
  }
  $('#flashcard-inner').classList.toggle('flipped', s.flipped);
  setCardSides(s.flipped);
  if (!s.flipped) stopAudio();
  else if (state.autoplay) playCurrentAudio();
}

// ---------- zdanie ze słuchu: przód to sam dźwięk; tył wypełniamy dopiero przy odwróceniu ----------
const isSentence = (t) => t?.mod === 'zdania';

function lockGrade(locked) {
  $('#btn-forget').disabled = locked;
  $('#btn-remember').disabled = locked;
}

function revealSentence(item) {
  $('#back-char').textContent = item.text;
  $('#back-syllables').innerHTML = item.words
    .map(([w, pl]) => `<button type="button" class="syllable-btn" data-say="${esc(w)}" title="kliknij, aby usłyszeć słowo">
      <span class="syllable-char">${esc(w)}</span><span class="syllable-rom">${esc(pl)}</span></button>`)
    .join('');
  $('#back-details').innerHTML = `<p class="sentence-pl">${esc(item.pl)}</p>${item.note ? `<div class="detail-note">${esc(item.note)}</div>` : ''}`;
  lockGrade(false);
}

function renderCard(t) {
  stopAudio();
  const s = state.session;
  const item = t.card;
  const sentence = isSentence(t);
  s.flipped = false;
  s.revealed = false;
  $('#flashcard').classList.toggle('is-sentence', sentence);
  $('#btn-front-hear').hidden = !sentence;
  $('#front-hint').textContent = sentence ? 'Posłuchaj. Co to znaczy?' : 'kliknij, aby odwrócić';
  $('#btn-forget').innerHTML = `${sentence ? 'Nie rozumiem' : 'Nie wiem'} <kbd>1</kbd>`;
  $('#btn-remember').innerHTML = `${sentence ? 'Rozumiem' : 'Zapamiętane'} <kbd>2</kbd>`;
  lockGrade(sentence);
  $('#flash-actions').hidden = false;
  $('#flash-next-actions').hidden = true;
  $('#flashcard-inner').classList.remove('flipped');
  setCardSides(false);

  const isWord = t.mod === 'slowa' || t.mod === 'frazy';
  const display = sentence ? '' : textOf(item);
  $('#front-char').textContent = display;
  $('#back-char').textContent = display;
  const syl = isWord && item.syllables?.length ? syllableButtons(item) : '';
  $('#front-syllables').innerHTML = syl;
  $('#back-syllables').innerHTML = syl;

  const rows = [];
  if (sentence) {
    // tył wypełni revealSentence()
  } else if (isWord) {
    rows.push(detailRow('Polski', item.pl));
    rows.push(detailRow('Czytanie', item.rom));
    if (t.mod === 'slowa' && item.level) rows.push(detailRow('Poziom', String(item.level)));
    if (item.topic) rows.push(detailRow('Temat', item.topic));
  } else {
    if (item.components) rows.push(detailRow('Z czego', item.components));
    if (item.kind) rows.push(detailRow('Rodzaj', item.kind));
    rows.push(detailRow('Wymowa (PL)', item.reading_pl));
    rows.push(detailRow('Nazwa (EN)', item.name_en));
    if (item.name_pl) rows.push(detailRow('Nazwa (PL)', item.name_pl));
    rows.push(detailRow('IPA', item.ipa));
  }
  let extra = item.note && !sentence ? `<div class="detail-note">${esc(item.note)}</div>` : '';
  if (isWord && item.syllables?.length) extra += item.syllables.map(structureBlock).join('');
  $('#back-details').innerHTML = rows.join('') + extra;

  const p = item.progress || { remembered: 0, forgotten: 0 };
  $('#front-badge').hidden = p.remembered + p.forgotten > 0;
  const bits = sentence ? [`Rozumiem: ${p.remembered}`, `Nie rozumiem: ${p.forgotten}`] : [`Zapamiętane: ${p.remembered}`, `Nie umiem: ${p.forgotten}`];
  if (item.is_review) bits.push('→ powtórka z poprzedniej sesji');
  $('#session-meta').textContent = bits.join(' · ');
  // immersja: zwroty same się odzywają, żeby od razu się osłuchiwać
  if (sentence) playCurrentAudio(); // bez dźwięku nie ma pytania, więc gra też przy wyłączonym „auto”
  if (t.mod === 'frazy' && state.autoplay) playUrl(`/api/tts/${t.mod}/${encodeURIComponent(t.item)}`);
}

function playCurrentAudio() {
  const s = state.session;
  const t = currentTask();
  if (!t) return;
  if (isSentence(t)) {
    playSay(t.card.text, () => {
      const msg = 'Nie udało się odtworzyć nagrania (brak internetu albo klucza głosu).';
      $('#front-hint').textContent = `${msg} Odwróć kartę i przeczytaj zdanie.`;
      if (s.flipped) toast(msg);
    });
  } else if (t.kind === 'flash') {
    if (!s.flipped) return;
    playUrl(`/api/tts/${t.mod}/${encodeURIComponent(t.item)}`);
  } else if (t.tts) {
    playSay(t.tts);
  }
}

async function answerFlash(ok) {
  const s = state.session;
  const t = currentTask();
  if (!t || t.kind !== 'flash' || s.busy || s.answered || (isSentence(t) && !s.revealed)) return;
  s.busy = true;
  const r = await post('/api/train/answer', {
    session_id: s.session_id,
    mod: t.mod,
    item: t.item,
    type: 'flash',
    ok,
    ms: Math.round(performance.now() - s.shownAt),
  });
  s.busy = false;
  if (r.error) {
    toast(r.error);
    return;
  }
  if (ok) s.ok += 1;
  else s.bad += 1;
  bumpStreak(ok);
  // zostań na karcie, żeby móc odsłuchać — dalej dopiero po „Dalej”
  s.answered = true;
  $('#flash-actions').hidden = true;
  $('#flash-next-actions').hidden = false;
  $('#btn-flash-next').focus();
}

// ---------- ćwiczenie z wyborem ----------
function renderChoice(t) {
  stopAudio();
  $('#ex-type').textContent = TYPE_LABELS[t.type] || 'Ćwiczenie';
  $('#ex-type').className = `tag ${t.type === 'read' ? 'is-link' : t.type === 'same' ? 'is-warning' : 'is-primary'}`;
  $('#ex-prompt').textContent = t.prompt;
  const chars = [...t.display];
  $('#ex-word').innerHTML =
    t.highlight === undefined || t.highlight === null || chars.length < 2 ? esc(t.display) : chars.map((ch, i) => (i === t.highlight ? `<mark>${esc(ch)}</mark>` : esc(ch))).join('');
  $('#ex-sub').textContent = t.sub || '';
  const hearBtn = $('#btn-ex-hear');
  if (hearBtn) hearBtn.hidden = !t.hear;
  const opts = $('#ex-options');
  opts.classList.toggle('two-up', t.options.length === 2);
  opts.classList.toggle('is-long', t.options.some((o) => o.label.length > 12));
  opts.innerHTML = t.options
    .map(
      (o, i) => `<button type="button" class="opt" data-opt="${esc(o.id)}"><kbd>${i + 1}</kbd>
        <span class="opt-label ${/[ㄱ-ㅎ가-힣]/.test(o.label) ? 'ko' : 'is-latin'}">${esc(o.label)}</span>${o.sub ? `<span class="opt-sub">${esc(o.sub)}</span>` : ''}</button>`
    )
    .join('');
  $('#ex-feedback').hidden = true;
  const st = state.session;
  $('#session-meta').textContent = `Dobrze: ${st.ok} · Źle: ${st.bad}`;
  if (t.hear && t.tts) playSay(t.tts);
}

async function chooseOption(id) {
  const s = state.session;
  const t = currentTask();
  if (!t || t.kind !== 'choice' || s.answered) return;
  s.answered = true;
  const ok = id === t.answer;
  const ms = Math.round(performance.now() - s.shownAt);
  $$('#ex-options .opt').forEach((b) => {
    b.disabled = true;
    if (b.dataset.opt === t.answer) b.classList.add('is-correct');
    else if (b.dataset.opt === id) b.classList.add('is-wrong');
  });
  if (ok) s.ok += 1;
  else s.bad += 1;
  bumpStreak(ok);
  const verdict = $('#ex-verdict');
  verdict.className = `ex-verdict ${ok ? 'ok' : 'bad'}`;
  verdict.textContent = ok ? 'Dobrze!' : 'Nie tym razem';
  $('#ex-reveal').textContent = t.reveal || '';
  $('#ex-explain').innerHTML = escK(t.explain || '');
  $('#btn-ex-audio').hidden = !t.tts;
  const lesson = t.tier ? lessonForTier(t.tier) : null;
  $('#btn-ex-lesson').hidden = !lesson;
  if (lesson) $('#btn-ex-lesson').textContent = `Zasada: ${lesson.title.split(' — ')[0]}`;
  const fb = $('#ex-feedback');
  fb.hidden = false;
  fb.classList.toggle('is-ok', ok);
  $('#btn-ex-next').focus();
  $('#session-meta').textContent = `Dobrze: ${s.ok} · Źle: ${s.bad}`;
  if (t.tts && state.autoplay) playSay(t.tts);
  // dobra odpowiedź: bez dźwięku lecimy dalej sami (tempo stroi mózg);
  // z dźwiękiem czekamy na „Dalej”, żeby dało się odsłuchać; zła → zawsze czekamy
  const wait = s.pace?.auto_advance_ms ?? 1100;
  fb.classList.remove('auto');
  if (ok && wait > 0 && !t.tts) {
    fb.style.setProperty('--auto-ms', `${wait}ms`);
    void fb.offsetWidth;
    fb.classList.add('auto');
    s.autoTimer = setTimeout(() => {
      if (state.session === s && s.answered && currentTask() === t) nextTask();
    }, wait);
  }

  const r = await post('/api/train/answer', {
    session_id: s.session_id,
    mod: t.mod || 'batchim',
    item: t.item,
    skills: t.skills || [],
    type: t.type,
    ok,
    ms,
    chosen: id,
    answer: t.answer,
  });
  if (r.error) toast(`Nie zapisano odpowiedzi: ${r.error}`);
}

function cancelAutoAdvance() {
  const s = state.session;
  if (!s) return;
  clearTimeout(s.autoTimer);
  $('#ex-feedback').classList.remove('auto');
}

function bumpStreak(ok) {
  const s = state.session;
  s.streak = ok ? s.streak + 1 : 0;
  s.best = Math.max(s.best, s.streak);
  updateCombo();
}

function updateCombo() {
  const s = state.session;
  const el = $('#combo');
  const n = s ? s.streak : 0;
  el.hidden = n < 3;
  if (n >= 3) {
    el.textContent = `🔥 ${n}`;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }
}

function updateAutoplayBtn() {
  const b = $('#btn-autoplay');
  b.innerHTML = state.autoplay ? `${ico('sound')} auto` : ico('mute');
  b.setAttribute('aria-pressed', String(state.autoplay));
  b.classList.toggle('is-success', state.autoplay);
  b.classList.toggle('is-light', state.autoplay);
}

function toggleAutoplay() {
  state.autoplay = !state.autoplay;
  localStorage.setItem('kt-autoplay', state.autoplay ? '1' : '0');
  updateAutoplayBtn();
  if (!state.autoplay) stopAudio();
}

function nextTask() {
  const s = state.session;
  if (!s || !s.answered) return;
  cancelAutoAdvance();
  s.index += 1;
  renderTask();
}

// ---------- koniec sesji ----------
async function finishTraining() {
  const s = state.session;
  if (!s || s.finished) return;
  s.finished = true;
  stopAudio();
  $('#flash-zone').hidden = true;
  $('#choice-zone').hidden = true;
  $('#session-meta').textContent = '';
  $('#progress').value = $('#progress').max;
  $('#progress-text').textContent = `${s.tasks.length} / ${s.tasks.length}`;
  const dz = $('#done-zone');
  dz.hidden = false;
  dz.innerHTML = `<div class="done-card"><p><span class="spinner"></span>Zapisuję…</p></div>`;
  const r = await post('/api/train/finish', { session_id: s.session_id });
  const total = s.ok + s.bad;
  const pct = total ? Math.round((s.ok / total) * 100) : 0;
  const isNow = s.params.source === 'now';
  const isFlash = s.tasks.some((t) => t.kind === 'flash') && !isNow;
  const onlySentences = !isNow && s.tasks.every(isSentence);
  const minutes = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  const extra = r.brain_started ? note('info', '🧠 Mózg już układa następną rundę z dzisiejszych wyników.') : '';
  dz.innerHTML = doneHtml({
    title: isNow ? 'Runda zaliczona!' : 'Koniec sesji',
    score: `${pct}%`,
    scoreLabel: onlySentences ? 'zrozumianych' : isFlash ? 'zapamiętanych' : 'poprawnych odpowiedzi',
    tone: pct >= 80 ? 'ok' : pct >= 50 ? 'mid' : 'low',
    stats: [[onlySentences ? 'rozumiem' : isFlash ? 'zapamiętane' : 'dobrze', s.ok, 'green'], [onlySentences ? 'nie rozumiem' : isFlash ? 'nie umiem' : 'źle', s.bad, 'red'], ['najdłuższa seria', `🔥 ${s.best}`, 'gold'], ['czas', `${minutes} min`, 'blue']],
    extra,
    actions: `<button class="button is-primary is-medium" id="btn-restart">${isNow ? 'Jeszcze runda →' : 'Nowa sesja'} <kbd>Enter</kbd></button>
      ${s.params.lesson ? `<a class="button" href="#wiedza/batchim/${esc(s.params.lesson)}">Wróć do lekcji</a>` : ''}
      <a class="button" href="#home">Na dziś wystarczy</a>`,
    foot: 'To, co nie wyszło, wróci szybciej: aplikacja to zapamiętała.',
  });
  celebrate(dz);
  // „Jeszcze runda” = świeża podpowiedź (mózg albo lokalna, policzona już z tej rundy)
  $('#btn-restart').addEventListener('click', () => startTraining(isNow ? { source: 'now' } : s.params));
  $('#btn-restart').focus();
}

function abandonSessionQuietly() {
  const s = state.session;
  if (s) clearTimeout(s.autoTimer);
  if (s && !s.finished && s.index > 0) post('/api/train/finish', { session_id: s.session_id });
  if (s) s.finished = true;
  state.session = null;
  stopAudio();
}

// ============================================================
//  POSTĘPY
// ============================================================
function masteryColor(m, n) {
  if (!n) return '#d5dae1';
  const hue = Math.round((Math.max(0, Math.min(100, m)) / 100) * 120);
  return `hsl(${hue}, 70%, 45%)`;
}

async function showStats() {
  showView('stats');
  const body = $('#stats-body');
  const st = await api('/api/stats');
  if (st.error) {
    body.innerHTML = note('error', esc(st.error));
    return;
  }
  const r = st.rhythm || {};
  const kpi = (v, l) => `<div class="column is-half-mobile is-one-quarter-tablet"><div class="box kpi"><p class="kpi-value">${v}</p><p class="kpi-label">${l}</p></div></div>`;
  const modRows = Object.entries(st.modules)
    .map(([m, d]) => `<tr><td><strong>${esc(MODULE_LABELS[m])}</strong></td><td>${d.seen}/${d.total}</td><td>${d.mastered}</td><td>${d.weak_count}</td><td>${d.due_count}</td></tr>`)
    .join('');
  const tierNames = { 1: 'Poziom 1 — 7 dźwięków wprost', 2: 'Poziom 2 — litery, które brzmią jak inne', 3: 'Poziom 3 — przeniesienie (연음)', 4: 'Poziom 4 — podwójne batchimy i ㅎ', 5: 'Poziom 5 — zmiany na styku sylab' };
  const skillsHtml = [1, 2, 3, 4, 5]
    .map((tier) => {
      const list = st.batchim.skills.filter((s) => s.tier === tier);
      if (!list.length) return '';
      return `<p class="tier-title">${tierNames[tier]} ${tier <= st.batchim.tier ? '' : tag('zablokowany', 'is-light')}</p>
        <div class="skill-grid">${list
          .map((s) => {
            const due = s.seen && s.due_in_h !== null && s.due_in_h <= 0;
            return `<div class="skill-tile ${s.kind === 'rule' ? 'rule' : ''} ${s.unlocked ? '' : 'locked'} ${due ? 'due' : ''}" title="${esc(s.note)}">
              <div class="skill-key">${esc(s.kind === 'rule' ? s.short : s.key)}</div>
              <div class="skill-bar"><span style="width:${s.seen ? s.mastery : 0}%;background:${masteryColor(s.mastery, s.n)}"></span></div>
              <div class="skill-sub">${s.n ? `${s.acc}% · ${s.n}×` : 'nowe'}</div>
            </div>`;
          })
          .join('')}</div>`;
    })
    .join('');

  const idMap = {};
  for (const mode of ['samogloski', 'spolgloski', 'polaczenia', 'slowa', 'frazy', 'zdania']) {
    for (const it of await deckData(mode)) idMap[`${mode}:${it.id}`] = it;
  }
  const items = [...st.items].sort((a, b) => b.forgotten - b.remembered - (a.forgotten - a.remembered));
  const itemsHtml = items.length
    ? items
        .map((it) => {
          const item = idMap[it.key] || {};
          const label = textOf(item) || it.key.split(':')[1] || '?';
          const sub = item.pl || item.name_pl || item.name_en || it.key;
          return `<div class="stats-item">
            <div class="char">${esc(label)}</div>
            <div class="info"><div>${esc(sub)}</div><div>${esc(MODULE_LABELS[it.key.split(':')[0]] || '')}</div></div>
            <div class="tags">
              ${tag(`✓ ${it.remembered}`, 'is-success is-light')}${tag(`✗ ${it.forgotten}`, 'is-danger is-light')}
              ${it.needs_review ? tag('do powtórki', 'is-warning is-light') : ''}${it.hidden ? tag('ukryte', 'is-light') : ''}
            </div></div>`;
        })
        .join('')
    : '<div class="empty-state">Brak zapisanych postępów fiszek.</div>';

  body.innerHTML = `
    <div class="columns is-multiline is-mobile">
      ${kpi(st.attempts, 'odpowiedzi w ćwiczeniach')}
      ${kpi(r.days_active ?? 0, 'dni z nauką')}
      ${kpi(`${r.streak_days ?? 0} dni`, 'seria')}
      ${kpi(fmtGap(r.avg_gap_h), 'średnia przerwa')}
    </div>
    ${cardHtml({
      title: 'Batchim',
      right: tag(`odblokowany poziom ${st.batchim.tier}/5`, 'is-link is-light'),
      body: `<p class="muted is-size-7">Kolor = opanowanie (czerwony → zielony), ↻ = czas na powtórkę. Kolejny poziom odblokowuje się, gdy poprzedni idzie Ci w ~70%.</p>${skillsHtml}`,
    })}
    ${cardHtml({
      title: 'Fiszki',
      body: `<div class="table-container"><table class="table is-fullwidth is-hoverable is-striped"><thead><tr><th>Moduł</th><th>Poznane</th><th>Opanowane</th><th>Słabe</th><th>Do powtórki</th></tr></thead><tbody>${modRows}</tbody></table></div>`,
    })}
    ${cardHtml({ title: 'Historia sesji', body: sittingsHtml(await api('/api/brain')) })}
    ${cardHtml({ title: 'Karty — liczniki', body: itemsHtml })}`;
}

// ============================================================
//  USTAWIENIA
// ============================================================
async function showSettings() {
  showView('settings');
  const s = await api('/api/settings');
  if (s.error) {
    $('#settings-msg').innerHTML = note('error', esc(s.error));
    return;
  }
  fillSettings(s);
}

function fillSettings(s) {
  const m = s.brain;
  state.brainLabel = m.label;
  const prov = $('#brain-provider');
  prov.innerHTML = m.providers.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
  prov.value = m.provider;
  $('#brain-key-url').href = m.key_url;
  $('#brain-key-url').textContent = `${new URL(m.key_url).host} → API Keys`;
  $('#brain-key-env').textContent = m.key_env;
  const base = $('#mimo-base');
  const presetsB = m.presets.base_urls;
  base.innerHTML =
    presetsB.map((p) => `<option value="${esc(p.id)}">${esc(p.label)} — ${esc(p.id.replace('https://', ''))}</option>`).join('') + `<option value="__custom">Inny adres…</option>`;
  const isPresetBase = presetsB.some((p) => p.id === m.base_url);
  base.value = isPresetBase ? m.base_url : '__custom';
  $('#mimo-base-custom').value = isPresetBase ? '' : m.base_url;
  $('#mimo-base-custom-wrap').hidden = isPresetBase;

  const model = $('#mimo-model');
  const presetsM = m.presets.models;
  model.innerHTML = presetsM.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('') + `<option value="__custom">Inny model…</option>`;
  const isPresetModel = presetsM.some((p) => p.id === m.model);
  model.value = isPresetModel ? m.model : '__custom';
  $('#mimo-model-custom').value = isPresetModel ? '' : m.model;
  $('#mimo-model-custom-wrap').hidden = isPresetModel;

  $('#mimo-thinking').checked = m.thinking;
  $('#mimo-auto').checked = m.auto_analysis;
  const keyInput = $('#mimo-key');
  keyInput.value = '';
  keyInput.classList.remove('is-warning');
  keyInput.placeholder = m.has_key ? 'klucz zapisany — wklej nowy, żeby podmienić' : `wklej klucz ${m.label} (sk-…)`;
  const hint = $('#mimo-key-state');
  hint.className = `help ${m.has_key ? 'is-success' : ''}`;
  hint.textContent = m.has_key
    ? `Zapisany klucz: ${m.key_hint}${m.key_source === 'env' ? ` (ze zmiennej ${m.key_env})` : ''}`
    : m.blocked_reason || 'Brak klucza — analizy AI są wyłączone; lekcje działają.';
  $('#btn-clear-key').hidden = !(m.has_key && m.key_source === 'settings');
  $('#theme-select').value = localStorage.getItem('kt-theme') === 'dark' ? 'dark' : 'light';

  const e = s.elevenlabs;
  $('#eleven-info').innerHTML = e.has_key
    ? `Działa ✓ — głos <code>${esc(e.voice)}</code>, model <code>${esc(e.model)}</code>. Nagrania zapisują się w <code>public/audio</code>. ${e.lector ? 'Lektor lekcji włączony.' : 'Lektor lekcji czeka na głos (ELEVENLABS_LECTOR_VOICE_ID) — przycisk „Przeczytaj” pojawi się po ustawieniu.'}`
    : 'Brak klucza ElevenLabs — przyciski dźwięku nie zadziałają (klucz w <code>.env.local</code> → ELEVENLABS_ENV).';

  // wielkości porcji („Nauka — ile ćwiczysz”) — ustawiane ręcznie, mózg tylko proponuje
  const TUNE_FIELDS = ['now_session_size', 'orzech_size', 'flash_session_size', 'batchim_session_size', 'new_per_session', 'new_sentences', 'hide_after'];
  const tuneWrap = $('#tuning-fields');
  tuneWrap.innerHTML = (s.tuning || [])
    .filter((p) => TUNE_FIELDS.includes(p.key))
    .map(
      (p) => `<div class="field">
        <label class="label" for="tune-${p.key}">${esc(p.label)}</label>
        <div class="control"><input class="input" type="number" id="tune-${p.key}" data-tune="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${p.value}" /></div>
        <p class="help">${esc(p.unit || '')}</p>
      </div>`
    )
    .join('');
}

function checkKeyHint() {
  const input = $('#mimo-key');
  const key = input.value.trim();
  const base = $('#mimo-base').value;
  const hint = $('#mimo-key-state');
  if (!key) return;
  const mismatch =
    $('#brain-provider').value === 'mimo' &&
    ((/^t?tp-/.test(key) && 'Token Plan jest tylko do narzędzi kodujących, nie do tej aplikacji. Użyj klucza sk- z saldem lub OpenRouter.') ||
      (/^sk-/.test(key) && base.includes('token-plan') && 'To wygląda na klucz Pay-as-you-go (sk-…) — wybierz adres api.xiaomimimo.com.'));
  input.classList.toggle('is-warning', Boolean(mismatch));
  hint.className = `help ${mismatch ? 'is-warning' : 'is-info'}`;
  hint.textContent = mismatch || 'Nowy klucz — kliknij „Zapisz”.';
}

function settingsPayload() {
  const base = $('#mimo-base').value === '__custom' ? $('#mimo-base-custom').value.trim() : $('#mimo-base').value;
  const model = $('#mimo-model').value === '__custom' ? $('#mimo-model-custom').value.trim() : $('#mimo-model').value;
  const payload = { base_url: base, model, thinking: $('#mimo-thinking').checked, auto_analysis: $('#mimo-auto').checked };
  const key = $('#mimo-key').value.trim();
  if (key) payload.api_key = key;
  return payload;
}

function tuningPayload() {
  const out = {};
  $$('#tuning-fields input[data-tune]').forEach((inp) => {
    const v = Number(inp.value);
    if (Number.isFinite(v)) out[inp.dataset.tune] = v;
  });
  return out;
}

async function saveSettings(quiet = false) {
  const btn = $('#btn-save-settings');
  btn.classList.add('is-loading');
  const r = await post('/api/settings', { brain: settingsPayload(), tuning: tuningPayload() });
  btn.classList.remove('is-loading');
  if (r.error) {
    $('#settings-msg').innerHTML = note('error', esc(r.error));
    return false;
  }
  fillSettings(await api('/api/settings'));
  if (!quiet) $('#settings-msg').innerHTML = note('ok', 'Zapisano ✓');
  return true;
}

async function testMimo() {
  if (!(await saveSettings(true))) return;
  const btn = $('#btn-test-mimo');
  btn.classList.add('is-loading');
  $('#settings-msg').innerHTML = note('info', `<span class="spinner"></span>Pytam ${esc(state.brainLabel || 'mózg')}…`);
  const r = await post('/api/brain/test');
  btn.classList.remove('is-loading');
  if (r.error) {
    $('#settings-msg').innerHTML = note('error', `<strong>Nie działa.</strong> ${esc(r.error)}`);
    return;
  }
  const reply = typeof r.reply === 'object' ? r.reply.hello || JSON.stringify(r.reply) : r.reply;
  $('#settings-msg').innerHTML = note('ok', `<strong>Działa ✓</strong> — ${esc(r.model)} odpowiedział w ${(r.ms / 1000).toFixed(1)} s: <span class="ko">${esc(reply)}</span>`);
}

async function clearKey() {
  if (!confirm(`Usunąć zapisany klucz ${state.brainLabel || ''}?`)) return;
  await post('/api/settings', { brain: { clear_key: true } });
  fillSettings(await api('/api/settings'));
  $('#settings-msg').innerHTML = note('ok', 'Klucz usunięty.');
}

// ============================================================
//  TABLICA
// ============================================================
const CHART_VOWELS = ['ㅏ', 'ㅑ', 'ㅓ', 'ㅕ', 'ㅗ', 'ㅛ', 'ㅜ', 'ㅠ', 'ㅡ', 'ㅣ'];
const CHART_CONSONANTS = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const CHART_DIGRAPHS = ['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ', 'ㅐ', 'ㅒ', 'ㅔ', 'ㅖ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅢ', 'ㄳ', 'ㄵ', 'ㄶ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅄ'];
const INITIALS_ALL = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const VOWELS_ALL = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const FINALS_ALL = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

function hangulSyllable(cho, jung, jong = '') {
  const i = INITIALS_ALL.indexOf(cho);
  const j = VOWELS_ALL.indexOf(jung);
  const t = FINALS_ALL.indexOf(jong || '');
  if (i < 0 || j < 0 || t < 0) return (cho || '') + (jung || '') + (jong || '');
  return String.fromCharCode(0xac00 + (i * 21 + j) * 28 + t);
}

function speakableForJamo(char) {
  const map = {
    'ㅏ': '아', 'ㅑ': '야', 'ㅓ': '어', 'ㅕ': '여', 'ㅗ': '오', 'ㅛ': '요', 'ㅜ': '우', 'ㅠ': '유', 'ㅡ': '으', 'ㅣ': '이',
    'ㄱ': '기역', 'ㄴ': '니은', 'ㄷ': '디귿', 'ㄹ': '리을', 'ㅁ': '미음', 'ㅂ': '비읍', 'ㅅ': '시옷', 'ㅇ': '이응',
    'ㅈ': '지읒', 'ㅊ': '치읓', 'ㅋ': '키읔', 'ㅌ': '티읕', 'ㅍ': '피읖', 'ㅎ': '히읗',
    'ㄲ': '쌍기역', 'ㄸ': '쌍디귿', 'ㅃ': '쌍비읍', 'ㅆ': '쌍시옷', 'ㅉ': '쌍지읒',
    'ㅐ': '애', 'ㅒ': '얘', 'ㅔ': '에', 'ㅖ': '예', 'ㅘ': '와', 'ㅙ': '왜', 'ㅚ': '외', 'ㅝ': '워', 'ㅞ': '웨', 'ㅟ': '위', 'ㅢ': '의',
    // przykładowe słowo z danym podwójnym batchimem
    'ㄳ': '몫', 'ㄵ': '앉다', 'ㄶ': '많다', 'ㄺ': '닭', 'ㄻ': '삶', 'ㄼ': '여덟', 'ㄽ': '곬', 'ㄾ': '핥다', 'ㄿ': '읊다', 'ㅀ': '잃다', 'ㅄ': '없다',
  };
  return map[char] || char;
}

function flashPlaying(el) {
  $$('.playing').forEach((t) => t.classList.remove('playing'));
  el.classList.add('playing');
  setTimeout(() => el.classList.remove('playing'), 600);
}

function chartTile(char) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chart-tile';
  btn.innerHTML = `<span class="chart-char">${esc(char)}</span>`;
  btn.addEventListener('click', () => {
    flashPlaying(btn);
    playSay(speakableForJamo(char));
  });
  return btn;
}

function showChart() {
  showView('chart');
  const vowels = $('#chart-vowels');
  if (vowels.dataset.built) return;
  for (const ch of CHART_VOWELS) vowels.appendChild(chartTile(ch));
  for (const ch of CHART_CONSONANTS) $('#chart-consonants').appendChild(chartTile(ch));
  for (const ch of CHART_DIGRAPHS) {
    const isBatchim = 'ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ'.includes(ch);
    (isBatchim ? $('#chart-batchim') : $('#chart-digraphs')).appendChild(chartTile(ch));
  }
  const table = document.createElement('div');
  table.className = 'matrix-table';
  const head = (txt) => {
    const d = document.createElement('div');
    d.className = 'matrix-cell matrix-head';
    d.textContent = txt;
    return d;
  };
  table.appendChild(head(''));
  CHART_VOWELS.forEach((v) => table.appendChild(head(v)));
  for (const c of CHART_CONSONANTS) {
    table.appendChild(head(c));
    for (const v of CHART_VOWELS) {
      const syl = hangulSyllable(c, v);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'matrix-cell matrix-syl';
      cell.textContent = syl;
      cell.title = `${c} + ${v}`;
      cell.addEventListener('click', () => {
        flashPlaying(cell);
        playSay(syl);
      });
      table.appendChild(cell);
    }
  }
  $('#chart-matrix').appendChild(table);
  vowels.dataset.built = '1';
}

// ============================================================
//  GRAMATYKA
// ============================================================
function bindSay(root) {
  $$('[data-say]', root).forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      playSay(btn.dataset.say);
    });
  });
}

async function ensureLector() {
  if (state.lector != null) return state.lector;
  const s = await api('/api/settings');
  state.lector = Boolean(s.elevenlabs && s.elevenlabs.lector);
  return state.lector;
}

function renderLetter() {
  const items = state.letters || [];
  const i = Math.max(0, Math.min(items.length - 1, state.letterIndex || 0));
  state.letterIndex = i;
  const it = items[i];
  const body = $('#litery-body');
  if (!it) {
    body.innerHTML = note('error', 'Brak dwuznaków.');
    return;
  }
  const bricks = (it.bricks || [])
    .map((b) => `<button type="button" class="button" data-say="${esc(b.char)}"><span class="ko">${esc(b.char)}</span> <span class="is-size-7">${esc(b.latin || b.reading_pl)}</span></button>`)
    .join(' ');
  const examples = (it.examples || [])
    .map((ex) => `<button type="button" class="button" data-say="${esc(ex.ko)}"><span class="ko">${esc(ex.ko)}</span> <span>${esc(ex.pl)}</span></button>`)
    .join('');
  const readBtn = state.lector ? `<button type="button" class="button" data-read="letter:${esc(it.id)}">Przeczytaj</button>` : '';
  body.innerHTML = `<nav class="breadcrumb" aria-label="breadcrumbs"><ul>
      <li><a href="#home">Start</a></li><li class="is-active"><a href="#litery/zlozone" aria-current="page">Dwuznaki</a></li>
    </ul></nav>
    <p class="is-size-7 muted mb-3">${i + 1} / ${items.length} · bez oceniania, tylko posłuchaj</p>
    <div class="card letter-card">
      <div class="card-content has-text-centered">
        <div class="letter-hero ko">${esc(it.char)}</div>
        <p class="mt-2">${esc(it.reading_pl)}${it.ipa ? ` · ${esc(it.ipa)}` : ''}</p>
        <p class="is-size-7 muted">${escK(it.note || '')}</p>
        <p class="mt-4 mb-2">Z czego</p>
        <div class="buttons is-centered">${bricks}</div>
        <p class="mt-4 mb-2">Przykłady</p>
        <div class="buttons is-centered">${examples}</div>
        <div class="buttons is-centered mt-5">
          <button type="button" class="button" data-letter-nav="prev" ${i === 0 ? 'disabled' : ''}>← Poprzedni</button>
          ${readBtn}
          <button type="button" class="button is-primary" data-letter-test="vowel">Sprawdź</button>
          <button type="button" class="button" data-letter-nav="next" ${i === items.length - 1 ? 'disabled' : ''}>Następny →</button>
        </div>
      </div>
    </div>`;
  bindSay(body);
}

async function showLetters() {
  showView('litery');
  const body = $('#litery-body');
  body.innerHTML = '<p class="muted">Ładuję dwuznaki…</p>';
  const data = await api('/api/letters/browse?kind=vowel');
  if (data.error) {
    body.innerHTML = note('error', esc(data.error));
    return;
  }
  state.letters = data.items || [];
  if (data.lector) state.lector = true;
  if (state.letterIndex == null) state.letterIndex = 0;
  renderLetter();
}

async function showGrammar(openId) {
  showView('grammar');
  await ensureLector();
  const list = $('#grammar-list');
  if (!state.grammar) state.grammar = await deckData('gramatyka');
  if (list.dataset.built) return openGrammar(openId);
  list.innerHTML = state.grammar
    .map((g) => {
      const examples = (g.examples || [])
        .map(
          (ex) => `<div class="gram-example">
            <button type="button" class="gram-ex-ko" data-say="${esc(ex.ko)}"><span>${esc(ex.ko)}</span><span class="gram-ex-audio">${ico('sound')}</span></button>
            <div>${esc(ex.pl)}</div>
            ${ex.note ? `<div class="gram-ex-note">${esc(ex.note)}</div>` : ''}
          </div>`
        )
        .join('');
      return `<div class="card gram-card" id="gram-${esc(g.id)}">
        <button type="button" class="gram-head"><span>${esc(g.title)}</span><span class="gram-toggle">▾</span></button>
        <div class="gram-body" hidden>
          <div class="gram-label">Zasada</div>
          <div>${esc(g.rule).replace(/\n/g, '<br>')}</div>
          <div class="gram-why"><div class="gram-label">Dlaczego tak?</div><div>${esc(g.why)}</div></div>
          <div class="gram-label">Przykłady</div>
          <div class="gram-examples">${examples}</div>
          ${state.lector ? `<button type="button" class="button mt-3" data-read="grammar:${esc(g.id)}">Przeczytaj</button>` : ''}
        </div>
      </div>`;
    })
    .join('');
  $$('.gram-head', list).forEach((head) => {
    head.addEventListener('click', () => {
      const body = head.parentElement.querySelector('.gram-body');
      body.hidden = !body.hidden;
      head.querySelector('.gram-toggle').textContent = body.hidden ? '▾' : '▴';
    });
  });
  bindSay(list);
  list.dataset.built = '1';
  openGrammar(openId);
}
// #grammar/<id> (np. z lekcji kursu): rozwija i pokazuje wskazany temat
function openGrammar(id) {
  const card = id && document.getElementById(`gram-${id}`);
  if (!card) return;
  if (card.querySelector('.gram-body').hidden) card.querySelector('.gram-head').click();
  card.scrollIntoView({ block: 'start' });
}

// ============================================================
//  BUDOWNICZY SYLAB
// ============================================================
const BUILDER_FINALS = FINALS_ALL.filter(Boolean);

function renderBuilderPalette() {
  const make = (chars, slot) =>
    chars
      .map((ch) => `<button type="button" class="palette-item" draggable="true" data-jamo="${ch}" data-target="${slot}" data-speak-as="${esc(speakableForJamo(ch))}">${ch}</button>`)
      .join('');
  $('#palette-initial').innerHTML = make(INITIALS_ALL, 'initial');
  $('#palette-medial').innerHTML = make(VOWELS_ALL, 'medial');
  $('#palette-final').innerHTML = make(BUILDER_FINALS, 'final');

  $$('#view-builder .palette-item').forEach((btn) => {
    btn.addEventListener('click', () => placeJamo(btn.dataset.target, btn.dataset.jamo, btn.dataset.speakAs));
    btn.addEventListener('dragstart', (e) => {
      const payload = { jamo: btn.dataset.jamo, target: btn.dataset.target, say: btn.dataset.speakAs };
      state.drag = payload; // w dragover przeglądarka nie daje czytać danych
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      btn.classList.add('dragging');
    });
    btn.addEventListener('dragend', () => {
      state.drag = null;
      btn.classList.remove('dragging');
      clearDropHover();
    });
  });

  ['initial', 'medial', 'final'].forEach((slot) => {
    const el = $(`#slot-${slot}`);
    el.title = 'kliknij, aby usunąć';
    el.addEventListener('click', () => {
      if (!state.builder[slot]) return;
      state.builder[slot] = null;
      updateBuilder();
    });
  });

  // cały kwadrat jest strefą zrzutu — litera i tak trafia do swojego slotu
  const frame = $('#syl-frame');
  const readDrag = (e) => {
    if (state.drag) return state.drag;
    try {
      return JSON.parse(e.dataTransfer.getData('text/plain'));
    } catch {
      return null;
    }
  };
  frame.addEventListener('dragover', (e) => {
    const data = readDrag(e);
    if (!data) return;
    e.preventDefault();
    clearDropHover();
    $(`#slot-${data.target}`)?.classList.add('drop-hover');
  });
  frame.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && frame.contains(e.relatedTarget)) return;
    clearDropHover();
  });
  frame.addEventListener('drop', (e) => {
    const data = readDrag(e);
    if (!data) return;
    e.preventDefault();
    clearDropHover();
    if (state.builder[data.target] === data.jamo) return;
    placeJamo(data.target, data.jamo, data.say);
  });

  $('#btn-builder-clear').addEventListener('click', () => {
    state.builder = { initial: null, medial: null, final: null };
    updateBuilder();
  });
  $('#btn-builder-speak').addEventListener('click', () => {
    const ch = $('#syl-result').textContent;
    if (ch && ch !== '?') playSay(ch);
  });
  $('#btn-builder-random').addEventListener('click', () => {
    const r = (a) => a[Math.floor(Math.random() * a.length)];
    state.builder = { initial: r(INITIALS_ALL), medial: r(VOWELS_ALL), final: Math.random() > 0.55 ? r(BUILDER_FINALS) : null };
    updateBuilder();
  });
}

function clearDropHover() {
  $$('.syl-slot.drop-hover').forEach((el) => el.classList.remove('drop-hover'));
}

function placeJamo(slot, jamo, say) {
  state.builder[slot] = jamo;
  if (say) playSay(say);
  updateBuilder();
}

function updateBuilder() {
  const { initial, medial, final } = state.builder;
  $('#slot-initial-char').textContent = initial || '?';
  $('#slot-medial-char').textContent = medial || '?';
  $('#slot-final-char').textContent = final || '+';
  ['initial', 'medial', 'final'].forEach((slot) => $(`#slot-${slot}`).classList.toggle('filled', Boolean(state.builder[slot])));

  const complete = Boolean(initial && medial);
  const result = complete ? hangulSyllable(initial, medial, final || '') : '?';
  $('#syl-result').textContent = result;
  $('#syl-result').classList.toggle('is-empty', !complete);
  $('#syl-frame').classList.toggle('complete', complete);
  const preview = $('#syl-preview');
  preview.textContent = result;
  preview.classList.toggle('is-ready', complete);
  if (complete) {
    preview.classList.remove('pop');
    void preview.offsetWidth;
    preview.classList.add('pop');
  }

  const parts = [];
  if (initial) parts.push(`초성 ${initial}`);
  if (medial) parts.push(`중성 ${medial}`);
  if (final) parts.push(`종성 ${final}`);
  if (complete) {
    $('#builder-formula').innerHTML = `<strong class="ko">${esc(result)}</strong> = ${esc(parts.join(' + '))}`;
    let why = `Kwadrat na górze (초성) to spółgłoska ${initial}. „L-ka” (중성) to samogłoska ${medial}. `;
    why += final
      ? `Na dole (종성 / batchim) siedzi ${final} — spółgłoska zamykająca sylabę. Bez batchimu sylaba jest otwarta (jak 가), z batchimem zamknięta (jak 간).`
      : 'Brak batchimu (종성) — sylaba jest otwarta, jak 가.';
    $('#builder-why').textContent = why;
    $('#btn-builder-speak').disabled = false;
  } else {
    $('#builder-formula').textContent = 'Wybierz 초성 (spółgłoskę) i 중성 (samogłoskę)';
    $('#builder-why').textContent =
      'Blok sylaby Hangul to zawsze te 2–3 elementy: kwadrat na górze (초성), „L-ka” w środku (중성) i opcjonalna końcówka na dole (종성 = batchim).';
    $('#btn-builder-speak').disabled = true;
  }
}

function openBuilder() {
  showView('builder');
  if (!$('#palette-initial').children.length) renderBuilderPalette();
  updateBuilder();
}

// ============================================================
//  WIEDZA (baza wiedzy: lekcje → ćwiczenia do lekcji)
// ============================================================
async function ensureKb(force = false) {
  if (!state.kb || force) {
    const kb = await api('/api/knowledge');
    if (!kb.error) state.kb = kb;
  }
  return state.kb || { topics: [] };
}

const md = (text) => hl(esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));

function lessonForTier(tier) {
  const topic = state.kb?.topics.find((t) => t.id === 'batchim');
  return topic ? topic.lessons.find((l) => l.tier === tier) : null;
}

function renderBlocks(blocks) {
  return blocks
    .map((b) => {
      if (b.t === 'p') return `<p>${md(b.text)}</p>`;
      if (b.t === 'h') return `<h4 class="title is-6 mt-5 mb-2">${md(b.text)}</h4>`;
      if (b.t === 'tip') return note('info', `💡 ${md(b.text)}`);
      if (b.t === 'warn') return note('warn', `⚠️ ${md(b.text)}`);
      if (b.t === 'table') {
        return `<div class="table-container"><table class="table is-fullwidth is-narrow is-hoverable kb-table">
          <thead><tr>${b.head.map((h) => `<th>${md(h)}</th>`).join('')}</tr></thead>
          <tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>`;
      }
      if (b.t === 'examples') {
        return `<div class="kb-examples">${b.items
          .map(
            ([ko, pron, pl, rom]) => `<button type="button" class="kb-ex" data-say="${esc(ko)}" title="kliknij, aby usłyszeć">
              <span class="kb-ex-ko ko">${esc(ko)}</span>
              <span class="kb-ex-pron"><span class="ko">[${esc(pron)}]</span>${rom ? ` <span class="kb-ex-rom">${esc(rom)}</span>` : ''}</span>
              <span class="kb-ex-pl">${escK(pl)}</span>
            </button>`
          )
          .join('')}</div>`;
      }
      return '';
    })
    .join('');
}

function knowledgeHub(kb) {
  const topicCards = kb.topics
    .map((t) => {
      const read = t.lessons.filter((l) => l.read_at).length;
      const minutes = t.lessons.reduce((s, l) => s + (l.minutes || 0), 0);
      return `<div class="column is-half-tablet is-one-third-desktop">
        <a class="card mode-card kb-topic" href="#wiedza/${esc(t.id)}">
          <div class="card-content">
            <div class="mode-head"><div class="mode-icon is-warning">${esc(t.icon || '📖')}</div><p class="title is-5">${esc(t.title)}</p></div>
            <p class="mode-desc">${esc(t.subtitle || '')}</p>
            <div class="tags">${tag(`${t.lessons.length} lekcji · ~${minutes} min`)}${tag(`przeczytane ${read}/${t.lessons.length}`, read === t.lessons.length ? 'is-success is-light' : 'is-light')}</div>
            <progress class="progress is-success is-small mt-2" value="${read}" max="${t.lessons.length}"></progress>
          </div>
        </a>
      </div>`;
    })
    .join('');
  const extra = [
    { href: '#grammar', icon: '은', title: 'Gramatyka', desc: 'Szyk zdania, partykuły, końcówki — zasady i przykłady z audio.', tag: '13 tematów' },
    { href: '#chart', icon: 'ㅏ', title: 'Tablica alfabetu', desc: 'Wszystkie litery i macierz sylab — kliknij, żeby usłyszeć.', tag: 'ściąga' },
  ]
    .map(
      (x) => `<div class="column is-half-tablet is-one-third-desktop">
        <a class="card mode-card" href="${x.href}"><div class="card-content">
          <div class="mode-head"><div class="mode-icon is-link">${x.icon}</div><p class="title is-5">${x.title}</p></div>
          <p class="mode-desc">${x.desc}</p><span class="tag is-rounded mode-count">${x.tag}</span>
        </div></a>
      </div>`
    )
    .join('');
  return `<h1 class="title is-4">Wiedza</h1>
    <p class="subtitle is-6 muted">Najpierw przeczytaj zasady, potem ćwicz. Każda lekcja kończy się przyciskiem „Ćwicz ten poziom”.</p>
    <div class="columns is-multiline">${topicCards}${extra}</div>`;
}

function lessonCard(topic, l) {
  const practiceBtn = l.practice.length
    ? `<a class="card-footer-item has-text-weight-bold" href="#" data-practice-lesson="${esc(l.id)}">Ćwicz ten poziom →</a>`
    : `<a class="card-footer-item has-text-weight-bold" href="#" data-start-deck="batchim">Ćwicz wszystko (dobierane do Ciebie) →</a>`;
  return `<article class="card lesson mb-5" id="lesson-${esc(l.id)}">
    <header class="card-header">
      <p class="card-header-title">${esc(l.title)}</p>
      <span class="card-header-icon">${l.read_at ? tag('przeczytane ✓', 'is-success is-light') : tag(`~${l.minutes} min`)}</span>
    </header>
    <div class="card-content content kb-lesson">${renderBlocks(l.blocks)}</div>
    <footer class="card-footer">
      <a class="card-footer-item" href="#" data-mark-read="${esc(l.id)}" data-read="${l.read_at ? '1' : ''}">${l.read_at ? '↺ Oznacz jako nieprzeczytane' : '✓ Przeczytane'}</a>
      ${state.lector ? `<a class="card-footer-item" href="#" data-read="knowledge:${esc(state.kbTopic || 'batchim')}/${esc(l.id)}">Przeczytaj</a>` : ''}
      ${practiceBtn}
    </footer>
  </article>`;
}

async function showKnowledge(topicId, lessonId) {
  showView('wiedza');
  await ensureLector();
  const body = $('#wiedza-body');
  const kb = await ensureKb(true);
  if (!topicId) {
    body.innerHTML = knowledgeHub(kb);
    return;
  }
  const topic = kb.topics.find((t) => t.id === topicId);
  if (!topic) {
    body.innerHTML = note('error', 'Nie ma takiego tematu.') + '<a class="button" href="#wiedza">← Wiedza</a>';
    return;
  }
  const read = topic.lessons.filter((l) => l.read_at).length;
  body.innerHTML = `
    <nav class="breadcrumb" aria-label="breadcrumbs"><ul>
      <li><a href="#wiedza">Wiedza</a></li><li class="is-active"><a href="#wiedza/${esc(topic.id)}" aria-current="page">${esc(topic.title)}</a></li>
    </ul></nav>
    <div class="columns">
      <div class="column is-3">
        <aside class="menu kb-menu">
          <p class="menu-label">Lekcje · ${read}/${topic.lessons.length}</p>
          <ul class="menu-list">${topic.lessons
            .map((l) => `<li><a href="#wiedza/${esc(topic.id)}/${esc(l.id)}" data-lesson-link="${esc(l.id)}">${l.read_at ? '✓ ' : ''}${esc(l.title)}</a></li>`)
            .join('')}</ul>
          <button class="button is-success is-fullwidth mt-4" data-start-deck="batchim">Ćwicz (dobierane do Ciebie)</button>
        </aside>
      </div>
      <div class="column">
        <h1 class="title is-4">${esc(topic.title)}</h1>
        <p class="subtitle is-6 muted">${esc(topic.subtitle || '')}</p>
        ${topic.lessons.map((l) => lessonCard(topic, l)).join('')}
      </div>
    </div>`;
  state.kbTopic = topic.id;
  if (lessonId) {
    $$('.kb-menu [data-lesson-link]').forEach((a) => a.classList.toggle('is-active', a.dataset.lessonLink === lessonId));
    requestAnimationFrame(() => document.getElementById(`lesson-${lessonId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}

async function markLesson(lessonId, read = true) {
  const topic = state.kbTopic || 'batchim';
  const r = await post('/api/knowledge/read', { topic, lesson: lessonId, read });
  if (r.error) {
    toast(r.error);
    return false;
  }
  await ensureKb(true);
  return true;
}

async function practiceLesson(lessonId) {
  const kb = await ensureKb();
  const topic = kb.topics.find((t) => t.id === (state.kbTopic || 'batchim'));
  const lesson = topic && topic.lessons.find((l) => l.id === lessonId);
  if (!lesson) return;
  if (!lesson.read_at) await markLesson(lesson.id, true);
  startTraining({ source: 'deck', deck: 'batchim', focus: lesson.practice, label: lesson.title, max_tier: lesson.tier >= 1 ? lesson.tier : 1, lesson: lesson.id });
}

// okienko z lekcją w trakcie ćwiczeń
async function openLessonModal(tier) {
  await ensureKb();
  const l = lessonForTier(tier);
  if (!l) return;
  $('#lesson-modal-title').textContent = l.title;
  $('#lesson-modal-body').innerHTML = `<div class="content">${renderBlocks(l.blocks)}</div>`;
  $('#lesson-modal-full').href = `#wiedza/batchim/${l.id}`;
  $('#lesson-modal').classList.add('is-active');
  document.documentElement.classList.add('is-clipped');
}

function closeLessonModal() {
  $('#lesson-modal').classList.remove('is-active');
  document.documentElement.classList.remove('is-clipped');
}

// ============================================================
//  ROUTER + ZDARZENIA
// ============================================================
const ROUTES = {
  home: showHome,
  plan: () => go('home'), // dawny plan z godzinami — zastąpiony przez „Na teraz”
  sciezka: showSciezka,
  egzamin: () => (state.exam ? showView('exam') : go('sciezka')),
  mimo: showObservations,
  stats: showStats,
  chart: showChart,
  grammar: showGrammar,
  builder: openBuilder,
  settings: showSettings,
  trening: () => (state.session ? showView('session') : go('home')),
};

function handleRoute() {
  const [route, ...rest] = (location.hash.replace('#', '') || 'home').split('/');
  if (route !== 'trening' && state.session) abandonSessionQuietly();
  if (route !== 'egzamin' && state.exam) state.exam = null;
  closeLessonModal();
  if (route === 'zajecia') return showCourses(rest[0], rest[1], rest[2]);
  if (route === 'wiedza') return showKnowledge(rest[0], rest[1]);
  if (route === 'grammar') return showGrammar(rest[0]);
  if (route === 'litery') return showLetters();
  (ROUTES[route] || ROUTES.home)();
}

function bindGlobal() {
  window.addEventListener('hashchange', handleRoute);

  // navbar Bulmy: burger na telefonie
  $('#burger').addEventListener('click', () => {
    const open = !$('#nav-menu').classList.contains('is-active');
    $('#nav-menu').classList.toggle('is-active', open);
    $('#burger').classList.toggle('is-active', open);
    $('#burger').setAttribute('aria-expanded', String(open));
  });
  $('#theme-select').addEventListener('change', (e) => {
    const v = e.target.value;
    localStorage.setItem('kt-theme', v);
    applyTheme(v);
  });

  // moduły na stronie głównej
  $$('.mode-card[data-mode], .mode-card[data-go]').forEach((card) => {
    const act = () => (card.dataset.mode ? startTraining({ source: 'deck', deck: card.dataset.mode }) : go(card.dataset.go));
    card.addEventListener('click', act);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        act();
      }
    });
  });

  // delegacja: przyciski generowane dynamicznie
  document.addEventListener('click', (e) => {
    const tune = e.target.closest('[data-tune]');
    if (tune) {
      return post(`/api/brain/tuning/${tune.dataset.tune}`, { action: tune.dataset.act }).then((r) => {
        if (r.error) toast(r.error);
        loadObservations();
      });
    }
    const prop = e.target.closest('[data-prop]');
    if (prop) {
      return post(`/api/brain/proposals/${prop.dataset.prop}`, { status: prop.dataset.status }).then((r) => {
        if (r.error) toast(r.error);
        else if (prop.dataset.status === 'do zrobienia') toast('Dopisane do roboty — od tego zaczniemy następną rozbudowę ✓', 4000);
        loadObservations();
      });
    }
    const opt = e.target.closest('#ex-options .opt');
    if (opt) return chooseOption(opt.dataset.opt);
    const examOpt = e.target.closest('#exam-options .opt');
    if (examOpt) return examChoose(examOpt.dataset.examOpt);
    const examBtn = e.target.closest('[data-exam]');
    if (examBtn) {
      e.preventDefault();
      return startExam(examBtn.dataset.exam);
    }
    const startChapter = e.target.closest('[data-start-chapter]');
    if (startChapter) {
      e.preventDefault();
      return startTraining({ source: 'deck', chapter: startChapter.dataset.startChapter });
    }
    const startDeck = e.target.closest('[data-start-deck]');
    if (startDeck) {
      e.preventDefault();
      return startTraining({ source: 'deck', deck: startDeck.dataset.startDeck });
    }
    const letterTest = e.target.closest('[data-letter-test]');
    if (letterTest) {
      e.preventDefault();
      return startTraining({ source: 'letter-test', kind: letterTest.dataset.letterTest || 'vowel' });
    }
    const readBtn = e.target.closest('[data-read]');
    if (readBtn) {
      e.preventDefault();
      const [kind, ...restId] = readBtn.dataset.read.split(':');
      return playRead(kind, restId.join(':'));
    }
    const letterNav = e.target.closest('[data-letter-nav]');
    if (letterNav && state.letters) {
      e.preventDefault();
      state.letterIndex = (state.letterIndex || 0) + (letterNav.dataset.letterNav === 'next' ? 1 : -1);
      return renderLetter();
    }
    const practice = e.target.closest('[data-practice-lesson]');
    if (practice) {
      e.preventDefault();
      return practiceLesson(practice.dataset.practiceLesson);
    }
    const markBtn = e.target.closest('[data-mark-read]');
    if (markBtn) {
      e.preventDefault();
      const id = markBtn.dataset.markRead;
      return markLesson(id, !markBtn.dataset.read).then((ok) => ok && showKnowledge(state.kbTopic, id));
    }
    if (e.target.closest('[data-close-modal]')) return closeLessonModal();
    const kbEx = e.target.closest('.kb-ex[data-say]');
    if (kbEx) {
      flashPlaying(kbEx);
      return playSay(kbEx.dataset.say);
    }
    const syl = e.target.closest('.syllable-btn[data-say]');
    if (syl) {
      e.stopPropagation();
      return playSay(syl.dataset.say);
    }
    const goBtn = e.target.closest('button[data-go]');
    if (goBtn) return go(goBtn.dataset.go);
  });

  $('#btn-now').addEventListener('click', startNow);
  $('#btn-now-refresh').addEventListener('click', refreshNow);
  $('#btn-naprawa').addEventListener('click', () => startTraining({ source: 'naprawa' }));
  $('#btn-sprawdzian').addEventListener('click', () => startTraining({ source: 'sprawdzian' }));
  $('#btn-review').addEventListener('click', runReview);
  $('#btn-autoplay').addEventListener('click', toggleAutoplay);

  // egzamin
  $('#btn-exam-next').addEventListener('click', examNext);
  $('#btn-exam-quit').addEventListener('click', () => go('sciezka'));
  $('#btn-exam-audio').addEventListener('click', () => {
    const x = state.exam;
    const q = x && x.questions[x.index];
    if (q && q.tts) playSay(q.tts);
  });

  // trening
  $('#btn-back').addEventListener('click', () => go('home'));
  $('#btn-shuffle').addEventListener('click', () => {
    if (!state.session) return;
    const params = state.session.params;
    abandonSessionQuietly();
    startTraining(params);
  });
  $('#flashcard').addEventListener('click', (e) => {
    if (e.target.closest('[data-speak], .syllable-btn')) return;
    flip();
  });
  $$('[data-speak]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    playCurrentAudio();
  }));
  $('#btn-flip').addEventListener('click', flip);
  $('#btn-remember').addEventListener('click', () => answerFlash(true));
  $('#btn-forget').addEventListener('click', () => answerFlash(false));
  $('#btn-flash-next').addEventListener('click', nextTask);
  $('#btn-ex-next').addEventListener('click', nextTask);
  $('#btn-ex-audio').addEventListener('click', () => {
    cancelAutoAdvance();
    playCurrentAudio();
  });
  $('#btn-ex-hear').addEventListener('click', () => {
    const t = currentTask();
    if (t && t.tts) playSay(t.tts);
  });
  $('#btn-ex-lesson').addEventListener('click', () => {
    cancelAutoAdvance();
    const t = currentTask();
    if (t?.tier) openLessonModal(t.tier);
  });

  // ustawienia
  $('#btn-save-settings').addEventListener('click', () => saveSettings(false));
  $('#btn-test-mimo').addEventListener('click', testMimo);
  $('#btn-clear-key').addEventListener('click', clearKey);
  $('#mimo-key').addEventListener('input', checkKeyHint);
  // inny dostawca = inne ustawienia i klucz — zapisujemy wybór i pokazujemy jego formularz
  $('#brain-provider').addEventListener('change', async () => {
    const r = await post('/api/settings', { brain: { provider: $('#brain-provider').value } });
    if (r.error) return toast(r.error);
    fillSettings(await api('/api/settings'));
    $('#settings-msg').innerHTML = note('ok', `Mózg: ${esc(state.brainLabel)} ✓`);
  });
  $('#mimo-base').addEventListener('change', () => {
    $('#mimo-base-custom-wrap').hidden = $('#mimo-base').value !== '__custom';
    checkKeyHint();
  });
  $('#mimo-model').addEventListener('change', () => ($('#mimo-model-custom-wrap').hidden = $('#mimo-model').value !== '__custom'));
  $('#btn-reset').addEventListener('click', async () => {
    if (!confirm('Na pewno wyczyścić wszystkie postępy i historię? (kopia zapasowa zostanie w db/)')) return;
    const r = await post('/api/reset');
    toast(r.error ? r.error : `Wyczyszczone. Kopia: ${r.backup}`, 5000);
  });

  // klawiatura w sesji
  document.addEventListener('keydown', (e) => {
    if ($('#lesson-modal').classList.contains('is-active')) {
      if (e.key === 'Escape') closeLessonModal();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-start-deck][tabindex]')) {
      e.preventDefault();
      return startTraining({ source: 'deck', deck: e.target.dataset.startDeck });
    }
    if (state.view === 'home' && e.key === 'Enter' && !e.target.closest('input, textarea, select, button, a, [tabindex]')) {
      e.preventDefault();
      return startNow();
    }
    if (state.view === 'exam' && state.exam) {
      const x = state.exam;
      if (e.key === 'Escape') return go('sciezka');
      if (x.finished) return;
      const q = x.questions[x.index];
      if (!x.answered && /^[1-4]$/.test(e.key)) {
        const o = q.options[Number(e.key) - 1];
        if (o) examChoose(o.id);
      } else if (x.answered && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        examNext();
      }
      return;
    }
    if (state.view !== 'session' || !state.session) return;
    if (e.target.matches('input, textarea, select')) return;
    if (e.key === 'Escape') return go('home');
    if (e.key === 'a' || e.key === 'A') return toggleAutoplay();
    if (state.session.finished) {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('#btn-restart')?.click();
      }
      return;
    }
    const t = currentTask();
    if (!t) return;
    if (t.kind === 'flash') {
      // strzałki jak w fiszkach z lekcji: ← źle, → dobrze, ↓ odwraca, ↑ gra
      const arrow = !e.metaKey && !e.ctrlKey && !e.altKey && { ArrowLeft: () => answerFlash(false), ArrowRight: () => answerFlash(true), ArrowDown: () => !state.session.answered && flip(), ArrowUp: playCurrentAudio }[e.key];
      if (arrow) {
        e.preventDefault();
        arrow();
      } else if (state.session.answered && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        nextTask();
      } else if (!state.session.answered && (e.code === 'Space' || e.code === 'Enter')) {
        e.preventDefault();
        flip();
      } else if (!state.session.answered && e.key === '1') answerFlash(false);
      else if (!state.session.answered && e.key === '2') answerFlash(true);
      else if (e.key === 's' || e.key === 'S') playCurrentAudio();
    } else {
      if (!state.session.answered && /^[1-9]$/.test(e.key)) {
        const o = t.options[Number(e.key) - 1];
        if (o) chooseOption(o.id);
      } else if (state.session.answered && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        nextTask();
      } else if (e.key === 's' || e.key === 'S') playCurrentAudio();
    }
  });
}

bindGlobal();
handleRoute();

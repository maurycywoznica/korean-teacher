// Zajęcia według dat — zasada → własna próba → wyjaśnienie → powtórka błędów.
let courseRun = null;
let courseLesson = null;
let courseBusy = false;
let courseShownAt = 0;
let courseEpoch = 0;
let courseFlash = null; // fiszki z lekcji, patrz startCourseFlash
const courseKey = (id) => `kt-course-run-${id}`;
const coursePath = (id, section = '') => `zajecia/${id}${section ? '/' + section : ''}`;
const courseLink = (url, text) => `<a class="button" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const hasKo = (s) => /[가-힣]/.test(s || '');
const ico = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`; // sprite w index.html
// Koniec rundy (zajęcia, fiszki, runda „Na teraz”, egzamin): wynik, kolorowe liczby, konfetti 색동.
const doneHtml = ({ title, sub = '', score, scoreLabel = '', tone = 'ok', stats = [], extra = '', actions = '', foot = '' }) => `<div class="done-card"><div class="done-burst" aria-hidden="true"></div>
  <h1 class="done-title">${title}</h1>${sub ? `<p class="done-sub">${sub}</p>` : ''}
  <p class="done-score ${tone === 'mid' ? 'is-mid' : tone === 'low' ? 'is-low' : ''}">${score}</p>${scoreLabel ? `<p class="done-score-label">${scoreLabel}</p>` : ''}
  ${stats.length ? `<div class="done-stats">${stats.map(([label, value, color]) => `<div class="done-stat is-${color}"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>` : ''}
  ${extra}<div class="buttons mt-4">${actions}</div>${foot ? `<p class="done-note">${foot}</p>` : ''}</div>`;
const doneTone = (part, total) => (!total || part / total >= 0.8 ? 'ok' : part / total >= 0.5 ? 'mid' : 'low');
function celebrate(root) {
  const box = root?.querySelector('.done-burst');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['red', 'gold', 'green', 'blue', 'pink'];
  const rnd = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
  box.innerHTML = Array.from({ length: 30 }, (_, i) => `<i style="background:var(--kt-${colors[i % 5]});--x:${rnd(-280, 280)}px;--up:${rnd(-150, -50)}px;--y:${rnd(120, 320)}px;--r:${rnd(-540, 540)}deg;--d:${rnd(0, 0.15)}s"></i>`).join('');
}
const coursePlay = (text) => `<button type="button" class="button is-rounded course-play" data-course-say="${esc(text)}" title="Posłuchaj" aria-label="Posłuchaj: ${esc(text)}">${ico('sound')}</button>`;
// Przykład do rozwinięcia: przy wymowie odsłania [wymowę], przy ćwiczeniu z wyborem — odpowiedź i wyjaśnienie.
// 🔊 stoi obok słowa, więc da się słuchać bez odsłaniania. Przy pytaniu dźwięk zdradziłby odpowiedź — tam dopiero po rozwinięciu.
function courseExample(w, s) {
  if (s.practice === 'write') { // zadanie pisemne: własna próba (zapis w przeglądarce), dopiero potem wzór
    const key = `kt-write-${courseLesson.id}-${w.ko}`;
    return `<div class="box mb-3 course-write"><p class="is-size-5 mb-2">${escK(w.q)}</p>
      <textarea class="textarea ko" rows="2" lang="ko" data-course-write="${esc(key)}" placeholder="Napisz po koreańsku…">${esc(localStorage.getItem(key) || '')}</textarea>
      <details class="mt-2"><summary>Pokaż wzór</summary><div class="mt-2">${coursePlay(w.ko)}<span class="ko is-size-4">${esc(w.ko)}</span>${w.why ? `<p class="mt-2">${escK(w.why)}</p>` : ''}</div></details></div>`;
  }
  if (s.practice !== 'choice') return `<details class="box mb-2"><summary>${coursePlay(w.ko)}<span class="ko is-size-4">${esc(w.ko)}</span><span class="muted ml-3">${esc(w.pl)}</span></summary><div class="mt-3"><span class="ko is-size-4">[${esc(w.pron)}]</span> <span class="muted">${esc(w.rom || '')}</span></div></details>`;
  const shown = hasKo(w.answer) ? w.ko : w.answer || w.pl; // gramatyka: całe poprawne zdanie; słówko: znaczenie
  return `<details class="box mb-2"><summary>${w.q ? '' : coursePlay(w.tts || w.ko)}<span class="${w.q ? 'is-size-5' : 'ko is-size-4'}">${escK(w.q || w.ko)}</span></summary><div class="mt-3"><span class="is-size-5 ${hasKo(shown) ? 'ko' : ''}">${esc(shown)}</span>${w.answer ? ` <span class="muted ml-2">${esc(w.pl)}</span>` : ''}${w.q ? `<button class="button is-small ml-3" data-course-say="${esc(w.tts || w.ko)}">${ico('sound')} Posłuchaj</button>` : ''}${w.why ? `<p class="mt-2">${escK(w.why)}</p>` : ''}</div></details>`;
}

// Mapa lekcji na resztę aplikacji: rozdział ścieżki startuje ćwiczenia (data-start-chapter obsługuje app.js), Wiedza i Gramatyka to teoria.
function courseRelated(r) {
  const btn = r.type === 'chapter' ? `<button class="button is-small is-link is-light" data-start-chapter="${esc(r.id)}">▶ Ćwicz</button>`
    : `<a class="button is-small" href="#${r.type === 'grammar' ? 'grammar' : 'wiedza'}/${esc(r.id)}">${r.type === 'grammar' ? '은 Zasada' : 'Przeczytaj'}</a>`;
  return `<li>${btn}<span><strong>${escK(r.label)}</strong> <span class="muted">— ${escK(r.why)}</span></span></li>`;
}

// Start: „Dziś z zajęć” — praca domowa z najnowszych zajęć i lekcje do przerobienia, od najstarszej.
const courseDone = (l) => l.word_count > 0 && l.progress.practiced >= l.word_count;
const courseShort = (l) => l.title.replace(/^\d\d\.\d\d — /, '');
const courseDay = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
async function renderToday() {
  const data = await api('/api/courses');
  const el = $('#today-body');
  if (!el || state.view !== 'home') return;
  if (data.error) { el.innerHTML = note('error', esc(data.error)); return; }
  const review = (data.lessons || []).find((l) => l.review && !courseDone(l)); // powtórka przed zajęciami: nad pracą domową, poza listą zajęć
  const lessons = (data.lessons || []).filter((l) => !l.review);
  const sum = (data.lessons || []).find((l) => l.summary);
  const hw = lessons[0]?.homework && !lessons[0].progress.homework_done ? lessons[0] : null;
  const todo = lessons.filter((l) => !courseDone(l)).reverse();
  const next = todo[0];
  const row = (l) => {
    const meta = courseDone(l) ? '✓ przerobione' : l.progress.practiced ? `przećwiczone ${l.progress.practiced}/${l.word_count}` : l === next ? 'zacznij tu' : '';
    const p = l.word_count ? Math.min(1, l.progress.practiced / l.word_count) : 0; // kółko wokół daty = ile przećwiczone
    return `<li class="${courseDone(l) ? 'is-done' : ''} ${l === next ? 'is-next' : ''}"><a href="#${coursePath(l.id)}"><span class="today-ring" style="--p:${p.toFixed(3)}"><span class="today-date">${courseDay(l.date)}</span></span><span class="today-name">${escK(courseShort(l))}</span><span class="today-meta">${meta}</span></a></li>`;
  };
  el.innerHTML = `<h2 class="title is-4 mb-3" id="today-title">Dziś z zajęć</h2>
    ${sum ? `<a class="today-hw" href="#${coursePath(sum.id, 'podsumowanie')}"><span class="today-hw-icon ko" aria-hidden="true">요</span><span class="today-hw-text"><span class="today-hw-label">Przed zajęciami ${courseDay(sum.date)} · zacznij od tego</span><strong>Podsumowanie ${sum.summary.lessons.length} ostatnich lekcji</strong></span><span class="button">Czytaj →</span></a>` : ''}
    ${review ? `<a class="today-hw" href="#${coursePath(review.id)}"><span class="today-hw-icon ko" aria-hidden="true">복</span><span class="today-hw-text"><span class="today-hw-label">Na następne zajęcia · ${courseDay(review.date)}${review.progress.practiced ? ` · przećwiczone ${review.progress.practiced}/${review.word_count}` : ''}</span><strong>${escK(review.title)}</strong></span><span class="button">Ucz się →</span></a>` : ''}
    ${hw ? `<a class="today-hw is-homework" href="#${coursePath(hw.id)}"><span class="today-hw-icon ko" aria-hidden="true">숙</span><span class="today-hw-text"><span class="today-hw-label">Praca domowa${hw.homework.due ? ` · termin ${courseDay(hw.homework.due)}` : ''}</span><strong>${escK(courseShort(hw))}</strong></span><span class="button">Otwórz zadanka →</span></a>` : ''}
    <p class="today-sub">${todo.length ? `Do przerobienia: ${todo.length} z ${lessons.length} zajęć. Najlepiej po kolei — każde opiera się na poprzednich.` : 'Wszystkie zajęcia przećwiczone.'}</p>
    <ol class="today-list">${[...lessons].reverse().map(row).join('')}</ol>
    ${!hw && next ? `<a class="button is-primary mt-3" href="#${coursePath(next.id)}">Zacznij: ${esc(courseDay(next.date))} — ${escK(courseShort(next))}</a>` : ''}`;
}

// Podsumowanie ostatnich zajęć przed następną lekcją — treść w polu `summary` powtórki.
function courseSummary(l) {
  const card = (title, body) => `<div class="card mb-4"><div class="card-content"><h2 class="title is-4">${title}</h2>${body}</div></div>`;
  return `<h1 class="title is-3">Ostatnie ${l.summary.lessons.length} lekcje w pigułce</h1>
    <p class="muted mb-4">Na zajęcia ${courseDay(l.date)}. Przeczytaj punkty, potem powiedz zdania na głos — ${ico('sound')} odtwarza wzór.</p>
    ${l.summary.lessons.map((x) => card(`${courseDay(x.id)} — ${escK(x.title)}`, `<div class="content"><ul>${x.points.map((p) => `<li>${escK(p)}</li>`).join('')}</ul></div>
      ${x.say.map(([ko, pl]) => `<div class="box mb-2">${coursePlay(ko)}<span class="ko is-size-5">${esc(ko)}</span><span class="muted ml-3">${esc(pl)}</span></div>`).join('')}
      <a class="button mt-3" href="#${coursePath(x.id)}">Otwórz całą lekcję →</a>`)).join('')}
    ${card('Pilnuj tych trzech błędów', `<div class="content"><ol>${l.summary.watch.map((p) => `<li>${escK(p)}</li>`).join('')}</ol></div>
      <div class="buttons"><a class="button is-primary" href="#${coursePath(l.id)}">Teraz poćwicz — powtórka →</a></div>`)}`;
}

async function showCourses(id, section, runId) {
  const epoch = ++courseEpoch;
  stopAudio();
  courseFlash = null;
  showView('zajecia');
  const el = $('#course-content');
  el.innerHTML = '<p class="muted">Otwieram materiały z zajęć…</p>';
  if (section === 'runda' && runId) {
    const r = await api(`/api/courses/session/${encodeURIComponent(runId)}`);
    if (epoch !== courseEpoch || state.view !== 'zajecia') return;
    if (r.error) { el.innerHTML = note('error', esc(r.error)) + `<a href="#${coursePath(id)}">Wróć do lekcji</a>`; return; }
    courseRun = r;
    return renderCourseRun();
  }
  courseRun = null;
  const data = await api('/api/courses');
  if (epoch !== courseEpoch || state.view !== 'zajecia') return;
  if (data.error) { el.innerHTML = note('error', esc(data.error)); return; }
  const lessons = data.lessons || [];
  const l = lessons.find((x) => x.id === id) || (!id ? lessons[0] : null);
  if (!l) { el.innerHTML = note('error', 'Nie ma takich zajęć.'); return; }
  courseLesson = l;
  if (section === 'fiszki') return startCourseFlash(l, runId);
  if (section === 'podsumowanie' && l.summary) { el.innerHTML = courseSummary(l); return; }
  const chosen = l.sections.find((s) => s.id === section) || l.sections[0];
  const read = l.progress.read[chosen.id];
  const current = localStorage.getItem(courseKey(l.id));
  const next = l.sections[l.sections.indexOf(chosen) + 1];
  const readBtn = (s) => `<button class="button is-text" data-course-read="${esc(s.id)}" data-course-isread="${read ? '1' : '0'}">${read ? '✓ Przeczytane — cofnij' : 'Oznacz jako przeczytane'}</button>`;
  const nextBtn = next ? `<a class="button is-link is-light course-next" href="#${coursePath(l.id, next.id)}" title="${esc(next.title)}">Następna część →</a>` : '';
  const actions = (s) => s.practice === 'write' ? `<div class="buttons course-actions">
    <a class="button is-primary" href="#${coursePath(l.id, 'fiszki')}/${esc(s.id)}">🃏 Fiszki z tych zdań</a>
    <button class="button" data-course-copy>📋 Kopiuj moje zdania</button>${readBtn(s)}${nextBtn}</div>` : `<div class="buttons course-actions">
    <button class="button is-primary" data-course-start="read" data-lesson="${esc(l.id)}" data-section="${esc(s.id)}">Ćwicz tę część (${s.words.length} pytań)</button>
    <a class="button" href="#${coursePath(l.id, 'fiszki')}/${esc(s.id)}">🃏 Fiszki: zgadnij znaczenie</a>
    ${s.words.length >= 2 && !s.words.some((w) => w.answer) ? `<button class="button" data-course-start="listen" data-lesson="${esc(l.id)}" data-section="${esc(s.id)}">${ico('sound')} Rozpoznaj ze słuchu</button>` : ''}
    ${readBtn(s)}${nextBtn}
  </div>`;
  el.innerHTML = `<nav class="buttons are-small course-dates" aria-label="Zajęcia">${lessons.map((x) => `<a class="button ${x.id === l.id ? 'is-primary' : ''} ${courseDone(x) ? 'is-done' : ''}" href="#${coursePath(x.id)}" title="${courseDone(x) ? 'przećwiczone' : `przećwiczone ${x.progress.practiced}/${x.word_count}`}">${courseDone(x) ? '✓ ' : ''}${x.review ? 'Powtórka' : courseDay(x.date)}</a>`).join('')}</nav>
    <div class="card mb-4"><div class="card-content">
      <h1 class="title is-3">${esc(l.title)}</h1><p class="lesson-meta">Z zajęć · ${l.sections.length} krótkich części</p>
      <div class="lesson-progress"><progress class="progress" value="${l.progress.practiced}" max="${Math.max(l.word_count, 1)}"></progress><span title="opanowane = 2 poprawne odpowiedzi z rzędu">przećwiczone ${l.progress.practiced}/${l.word_count} · opanowane ${l.progress.mastered}</span></div>
      <details class="course-about mt-3" ${section ? '' : 'open'}><summary>O tej lekcji${l.recording || l.slides || l.links?.length ? ' i materiały' : ''}</summary>
      <p class="mt-2">${esc(l.intro)}</p>
      ${l.recording || l.slides || l.links?.length ? `<div class="buttons mt-3">${l.recording ? courseLink(l.recording, '▶ Nagranie zajęć') : ''}
        ${l.slides ? courseLink(l.slides, 'Prezentacja z zajęć') : ''}
        ${(l.links || []).map((x) => courseLink(x.url, x.label)).join('')}
      </div>` : ''}
      <p class="muted is-size-7">Głos przy słowach jest syntetyczny, nie nagranie nauczycielki. Łacinka to tylko przybliżenie wymowy.</p></details>
      ${current ? `<a class="button is-link mt-3" href="#${coursePath(l.id)}/runda/${esc(current)}">Wznów rozpoczętą rundę</a>` : ''}
    </div></div>
    <nav class="course-sections mb-4" aria-label="Części lekcji">${l.sections.map((s, i) => `<a class="button is-small ${s.id === chosen.id ? 'is-link' : ''} ${l.progress.read[s.id] ? 'is-done' : ''}" ${s.id === chosen.id ? 'aria-current="step"' : ''} href="#${coursePath(l.id, s.id)}"><span class="step-dot" title="${l.progress.read[s.id] ? 'przeczytane' : `część ${i + 1}`}">${l.progress.read[s.id] ? ico('check') : i + 1}</span>${escK(s.title)}</a>`).join('')}</nav>
    <article class="card course-theory"><div class="card-content">
      <h2 class="title is-4 lesson-step-title"><span class="step-dot" title="część ${l.sections.indexOf(chosen) + 1} z ${l.sections.length}">${l.sections.indexOf(chosen) + 1}</span><span>${escK(chosen.title)}</span></h2>
      <div class="content"><p>${escK(chosen.explanation)}</p>${chosen.tip ? note('info', escK(chosen.tip)) : ''}</div>
      <p class="muted mb-3">${chosen.practice === 'write' ? 'Napisz sam — klawiaturą koreańską albo na kartce. Potem rozwiń „Pokaż wzór” i porównaj. To, co wpiszesz, zostaje w tej przeglądarce.' : chosen.practice !== 'choice' ? 'Spróbuj przeczytać słowo, potem sprawdź uchem: ' + ico('sound') + ' obok słowa. Rozwiń przykład, żeby zobaczyć zapis wymowy.' : chosen.words.some((w) => w.q) ? 'Najpierw spróbuj sam. Rozwiń przykład, żeby sprawdzić odpowiedź i posłuchać.' : 'Klikaj ' + ico('sound') + ' i zgaduj, zanim odsłonisz znaczenie. Rozwiń przykład, żeby sprawdzić.'}</p>
      ${chosen.practice !== 'write' && chosen.words.length > 3 ? '<button class="button is-small mb-2" data-course-openall>Rozwiń wszystkie</button>' : ''}
      <div class="course-examples">${chosen.words.map((w) => courseExample(w, chosen)).join('')}</div>
      ${actions(chosen)}
    </div></article>
    <div class="card mt-4"><div class="card-content"><h2 class="title is-5">Sprawdź całą lekcję</h2><p>Bez słówek z innych talii. Po rundzie możesz wrócić wyłącznie do pomyłek.</p><div class="buttons mt-3">
      <button class="button is-primary" data-course-start="read" data-lesson="${esc(l.id)}">Cała lekcja — ${l.word_count} pytań</button>
      <a class="button" href="#${coursePath(l.id, 'fiszki')}">🃏 Fiszki z całej lekcji</a>
      <button class="button" data-course-start="read" data-lesson="${esc(l.id)}" data-mistakes="1" ${l.progress.mistakes ? '' : 'disabled'}>Powtórz błędy (${l.progress.mistakes})</button></div></div></div>
    ${l.related?.length ? `<div class="card mt-4"><div class="card-content"><h2 class="title is-5">To samo w Korean Teacherze</h2><p class="muted">Ta sama zasada albo te same słowa w innych częściach aplikacji: więcej ćwiczeń i teorii.</p><ul class="course-related mt-3">${l.related.map(courseRelated).join('')}</ul></div></div>` : ''}
    ${l.homework ? `<div class="card mt-4"><div class="card-content"><h2 class="title is-5">Praca domowa · ${esc(l.homework.date)}</h2><p>${esc(l.homework.instructions)}</p><div class="buttons mt-3">${l.homework.pdf ? courseLink(l.homework.pdf, 'Otwórz strony z zadaniami') : ''}<button class="button" data-course-homework="${l.progress.homework_done ? '0' : '1'}">${l.progress.homework_done ? '✓ Zrobione — cofnij' : 'Oznacz: zrobiłem pracę domową'}</button></div><p class="muted is-size-7">To Twoje potwierdzenie wykonania, nie automatyczna ocena odpowiedzi.</p></div></div>` : ''}
    ${l.corrections?.length ? `<details class="mt-4"><summary class="muted is-size-7">Uwagi do materiałów źródłowych</summary><ul class="mt-2">${l.corrections.map((s) => `<li>${escK(s)}</li>`).join('')}</ul></details>` : ''}`;
  const nav = $('.course-sections'), cur = $('.course-sections [aria-current]'); // tylko w bok — strona nie skacze
  if (nav && cur) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2; // ten sam offsetParent: nav nie jest pozycjonowany
}

function renderCourseRun() {
  const r = courseRun;
  if (!r || state.view !== 'zajecia') return;
  stopAudio();
  const el = $('#course-content');
  if (r.finished) {
    localStorage.removeItem(courseKey(r.lesson));
    const secs = courseLesson?.id === r.lesson ? courseLesson.sections : [];
    const nextSec = r.section ? secs[secs.findIndex((s) => s.id === r.section) + 1] : null;
    const wrong = r.total - r.summary.correct;
    el.innerHTML = doneHtml({
      title: !wrong ? 'Bezbłędnie!' : doneTone(r.summary.correct, r.total) === 'ok' ? 'Runda zaliczona!' : 'Runda skończona',
      sub: escK(r.title),
      score: `${r.summary.correct}/${r.total}`,
      scoreLabel: 'poprawnych odpowiedzi',
      tone: doneTone(r.summary.correct, r.total),
      stats: [['dobrze', r.summary.correct, 'green'], ['do powtórki', wrong, wrong ? 'red' : 'green']],
      actions: `${nextSec ? `<a class="button is-primary is-medium" href="#${coursePath(r.lesson, nextSec.id)}">Następna część: ${escK(nextSec.title)} →</a>` : ''}<a class="button ${nextSec ? '' : 'is-primary is-medium'}" href="#${coursePath(r.lesson, r.section || '')}">Wracam do lekcji</a>${wrong ? `<button class="button" data-course-start="${esc(r.mode)}" data-lesson="${esc(r.lesson)}" data-section="${esc(r.section || '')}" data-mistakes="1">Powtórz tylko błędy</button>` : ''}`,
      foot: 'Wynik jest zapisany, a błędy czekają na powtórkę.',
    });
    celebrate(el);
    return;
  }
  localStorage.setItem(courseKey(r.lesson), r.session_id);
  const q = r.question;
  const f = r.feedback;
  courseShownAt = performance.now();
  const long = q.options.some((o) => o.label.length > 12); // zdania zamiast słówek: kafelki jeden pod drugim
  el.innerHTML = `<div class="session-header"><a class="button is-icon" href="#${coursePath(r.lesson, r.section || '')}" title="Wróć do lekcji (Esc)" aria-label="Wróć do lekcji">${ico('close')}</a><progress class="progress session-progress" value="${r.index}" max="${r.total}"></progress><span class="session-count">${r.index + 1}/${r.total}</span></div>
    <p class="session-sub">${escK(r.title)} · ${r.mode === 'listen' ? 'słuchanie' : q.kind === 'choice' ? 'ćwiczenie' : 'czytanie'}</p>
    <div class="exercise"><p class="ex-prompt">${esc(q.prompt)}</p><div class="ex-display">
      ${q.display ? `<div class="ex-word ko ${q.display.length > 5 ? 'is-sentence' : ''}">${esc(q.display)}</div>` : ''}
      ${q.tts ? `<button class="button is-primary is-speaker ${q.display ? 'mt-3' : 'is-hero'}" data-course-hear title="Odtwórz — głos syntetyczny, możesz słuchać wielokrotnie" aria-label="Odtwórz słowo">${ico('sound')}</button>` : ''}
      </div><div class="ex-options ${long ? 'is-long' : ''}">${q.options.map((o, i) => `<div class="opt-wrap"><button class="opt ${hasKo(o.label) ? 'ko' : ''} ${f && o.id === f.correct ? 'is-correct' : f && o.id === f.chosen ? 'is-wrong' : ''}" data-course-choice="${esc(o.id)}" ${f ? 'disabled' : ''}><span class="opt-key">${i + 1}</span><span>${esc(o.label)}</span></button>${hasKo(o.label) && (r.mode !== 'listen' || f) ? coursePlay(o.label) : ''}</div>`).join('')}</div>
    ${f ? `<div class="ex-feedback"><p class="ex-verdict ${f.ok ? 'ok' : 'bad'}">${f.ok ? 'Dobrze!' : 'Nie tym razem — zobacz dlaczego'}</p><p class="ex-reveal ko">${esc(f.ko)}${f.pron ? ` → [${esc(f.pron)}]` : ''}</p><p>${f.rom ? `${esc(f.rom)} · ` : ''}${esc(f.pl)}</p><p class="ex-explain mt-2">${escK(f.explain)}</p><div class="buttons ex-feedback-actions"><button class="button" data-course-say="${esc(f.tts)}">${ico('sound')} Posłuchaj wymowy</button><button class="button is-primary" data-course-next>Dalej <kbd>Enter</kbd></button></div></div>` : ''}</div>
    <p class="muted is-size-7 mt-4 has-text-centered">Wynik zapisuje się po każdej odpowiedzi. Bez pośpiechu: dalej przechodzisz dopiero na własne kliknięcie.</p>`;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}

// Fiszki: zgadujesz znaczenie (albo słowo) i sam oceniasz. „Jeszcze nie” wraca za kilka kart.
// ponytail: stan tylko w przeglądarce, bez zapisu na serwerze — samoocena nie zmienia wyniku lekcji.
const COURSE_FLASH_MODES = { ko: 'Znaczenie', ear: 'Ze słuchu', pl: 'Odwrotnie' };
function courseShuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function startCourseFlash(l, sectionId, cards) {
  const sections = sectionId ? l.sections.filter((s) => s.id === sectionId) : l.sections;
  if (!sections.length) { $('#course-content').innerHTML = note('error', 'Nie ma takiej części.') + `<a href="#${coursePath(l.id)}">Wróć do lekcji</a>`; return; }
  const deck = cards || sections.flatMap((s) => s.words.map((w) => ({
    ko: w.ko, tts: w.tts || w.ko, why: w.why || '',
    pl: w.answer && !hasKo(w.answer) ? `${w.pl} · ${w.answer}` : w.pl,
    pron: s.practice === 'choice' ? '' : w.pron,
  })));
  const saved = localStorage.getItem('kt-course-flash-mode');
  courseFlash = {
    lesson: l.id, lessonData: l, section: sectionId || '', title: sectionId ? `${l.title} · ${sections[0].title}` : l.title,
    all: deck, queue: courseShuffle(deck.slice()), total: deck.length, done: 0, firstTry: 0, missed: new Map(), flipped: false,
    mode: COURSE_FLASH_MODES[saved] ? saved : 'ko',
  };
  renderCourseFlash(true);
}
function renderCourseFlash(fresh) {
  const f = courseFlash;
  if (!f || state.view !== 'zajecia') return;
  stopAudio();
  const el = $('#course-content');
  const back = `#${coursePath(f.lesson, f.section)}`;
  if (!f.queue.length) {
    const missed = [...f.missed.values()];
    el.innerHTML = doneHtml({
      title: missed.length ? 'Fiszki skończone!' : 'Wszystkie od razu!',
      sub: escK(f.title),
      score: `${f.firstTry}/${f.total}`,
      scoreLabel: 'znane od pierwszego razu',
      tone: doneTone(f.firstTry, f.total),
      extra: missed.length ? `<p class="done-sub mt-4 mb-2">Te wracały:</p><ul class="course-flash-missed">${missed.map((c) => `<li>${coursePlay(c.tts)} <span class="ko">${esc(c.ko)}</span> — ${esc(c.pl)}</li>`).join('')}</ul>` : '',
      actions: `${missed.length ? `<button class="button is-primary" data-course-flash-again="missed">Jeszcze raz trudne (${missed.length})</button>` : ''}<button class="button" data-course-flash-again="all">Jeszcze raz wszystkie</button><button class="button" data-course-start="read" data-lesson="${esc(f.lesson)}" data-section="${esc(f.section)}">Sprawdź się w ćwiczeniu</button><a class="button is-text" href="${back}">Wróć do lekcji</a>`,
      foot: 'Fiszki to szybka powtórka na Twoją ocenę, nie zmieniają wyniku lekcji.',
    });
    celebrate(el);
    return;
  }
  const c = f.queue[0];
  const big = (text, ko) => `<div class="ex-word ${ko ? 'ko' : ''} ${text.length > 5 ? 'is-sentence' : ''}">${esc(text)}</div>`;
  const front = f.mode === 'pl' ? big(c.pl, false) : f.mode === 'ear' ? '' : big(c.ko, true);
  const canHear = f.mode !== 'pl' || f.flipped;
  el.innerHTML = `<div class="session-header"><a class="button is-icon" href="${back}" title="Wróć do lekcji (Esc)" aria-label="Wróć do lekcji">${ico('close')}</a><progress class="progress session-progress" value="${f.done}" max="${f.total}"></progress><span class="session-count">${f.done}/${f.total}</span></div>
    <p class="session-sub">${escK(f.title)} · fiszki · znasz ${f.done}/${f.total} · w kolejce ${f.queue.length}</p>
    <div class="buttons has-addons is-centered course-flash-modes">${Object.entries(COURSE_FLASH_MODES).map(([k, v]) => `<button class="button is-small ${k === f.mode ? 'is-link is-selected' : ''}" data-course-flash-mode="${k}">${v}</button>`).join('')}<button class="button is-small" data-course-flash-auto title="Dźwięk przy każdej nowej fiszce">${state.autoplay ? `${ico('sound')} auto` : `${ico('mute')} bez auto`}</button></div>
    <div class="exercise"><div class="course-flash">
      <div class="ex-display course-flash-card" ${f.flipped ? '' : 'data-course-flash-flip'}>
        <p class="ex-prompt">${f.mode === 'pl' ? 'Jak to powiesz po koreańsku?' : f.mode === 'ear' ? 'Co słyszysz i co to znaczy?' : 'Co to znaczy?'}</p>
        ${front}
        ${canHear ? `<button class="button is-primary ${f.mode === 'ear' ? 'is-speaker is-hero' : 'mt-3'}" data-course-flash-say title="Posłuchaj (S)" aria-label="Posłuchaj">${ico('sound')}${f.mode === 'ear' ? '' : ' Posłuchaj <kbd>S</kbd>'}</button>` : ''}
      </div>
      ${f.flipped ? `<div class="ex-feedback course-flash-back"><p class="ko is-size-3">${esc(c.ko)}${c.pron ? ` → [${esc(c.pron)}]` : ''}</p><p class="is-size-5">${esc(c.pl)}</p>${c.why ? `<p class="mt-2 muted">${escK(c.why)}</p>` : ''}
        <div class="buttons is-centered mt-4"><button class="button is-danger" data-course-flash-grade="0">${ico('close')} Jeszcze nie <kbd>1</kbd></button><button class="button is-success" data-course-flash-grade="1">${ico('check')} Wiedziałem <kbd>2</kbd></button></div></div>`
        : '<div class="buttons is-centered mt-4"><button class="button is-primary" data-course-flash-flip>Odkryj <kbd>Spacja</kbd></button></div>'}
    </div></div>
    <p class="muted is-size-7 mt-3 has-text-centered">Klik w kartę albo Spacja odkrywa · 1 / ← jeszcze nie · 2 / → wiedziałem · S dźwięk · Esc wraca do lekcji</p>`;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  // nowa karta: „Ze słuchu” gra zawsze, „Znaczenie” przy auto; „Odwrotnie” gra dopiero po odkryciu
  if (fresh && (f.mode === 'ear' || (f.mode === 'ko' && state.autoplay))) playSay(c.tts);
  if (!fresh && f.flipped && f.mode === 'pl' && state.autoplay) playSay(c.tts);
}
function courseFlashFlip() {
  const f = courseFlash;
  if (!f?.queue.length || f.flipped) return;
  f.flipped = true;
  renderCourseFlash(false);
}
function courseFlashGrade(knew) {
  const f = courseFlash;
  if (!f?.flipped) return;
  const c = f.queue.shift();
  f.flipped = false;
  if (knew) { f.done += 1; if (!f.missed.has(c.ko)) f.firstTry += 1; }
  else { f.missed.set(c.ko, c); f.queue.splice(Math.min(3, f.queue.length), 0, c); }
  renderCourseFlash(true);
}

async function courseStart(params) {
  if (courseBusy) return;
  const epoch = courseEpoch;
  const sessionId = courseRun?.session_id;
  courseBusy = true;
  const r = await post('/api/courses/start', params);
  courseBusy = false;
  if (epoch !== courseEpoch || sessionId !== courseRun?.session_id || state.view !== 'zajecia') return;
  if (r.error) return toast(r.error, 5000);
  go(`${coursePath(r.lesson)}/runda/${r.session_id}`);
}
async function courseAnswer(choice) {
  if (courseBusy || !courseRun || courseRun.feedback || courseRun.finished) return;
  const epoch = courseEpoch;
  const sessionId = courseRun.session_id;
  courseBusy = true;
  const r = await post('/api/courses/answer', { session_id: sessionId, qid: courseRun.question.qid, choice, ms: performance.now() - courseShownAt });
  courseBusy = false;
  if (epoch !== courseEpoch || sessionId !== courseRun?.session_id || state.view !== 'zajecia') return;
  if (r.error) return toast(r.error);
  courseRun = r;
  renderCourseRun();
}
async function courseNext() {
  if (courseBusy || !courseRun?.feedback) return;
  const epoch = courseEpoch;
  const sessionId = courseRun.session_id;
  courseBusy = true;
  const r = await post('/api/courses/next', { session_id: sessionId });
  courseBusy = false;
  if (epoch !== courseEpoch || sessionId !== courseRun?.session_id || state.view !== 'zajecia') return;
  if (r.error) return toast(r.error);
  courseRun = r;
  renderCourseRun();
}
document.addEventListener('click', async (e) => {
  const start = e.target.closest('[data-course-start]');
  if (start) return courseStart({ lesson: start.dataset.lesson, section: start.dataset.section || undefined, mode: start.dataset.courseStart, mistakes: start.dataset.mistakes === '1' });
  const choice = e.target.closest('[data-course-choice]');
  if (choice) return courseAnswer(choice.dataset.courseChoice);
  if (e.target.closest('[data-course-next]')) return courseNext();
  const say = e.target.closest('[data-course-say]');
  if (say) { e.preventDefault(); if (say.closest('.opt-wrap')) say.blur(); /* Enter ma dalej znaczyć „Dalej” */ return playSay(say.dataset.courseSay); } // w <summary> nie rozwija przykładu
  if (courseFlash) {
    if (e.target.closest('[data-course-flash-say]')) return playSay(courseFlash.queue[0]?.tts);
    if (e.target.closest('[data-course-flash-flip]')) return courseFlashFlip();
    const grade = e.target.closest('[data-course-flash-grade]');
    if (grade) return courseFlashGrade(grade.dataset.courseFlashGrade === '1');
    const mode = e.target.closest('[data-course-flash-mode]');
    if (mode) {
      Object.assign(courseFlash, { mode: mode.dataset.courseFlashMode, flipped: false });
      localStorage.setItem('kt-course-flash-mode', courseFlash.mode);
      return renderCourseFlash(true);
    }
    if (e.target.closest('[data-course-flash-auto]')) { toggleAutoplay(); return renderCourseFlash(false); }
    const again = e.target.closest('[data-course-flash-again]');
    if (again) return startCourseFlash(courseFlash.lessonData, courseFlash.section, again.dataset.courseFlashAgain === 'missed' ? [...courseFlash.missed.values()] : courseFlash.all);
  }
  if (e.target.closest('[data-course-hear]') && courseRun?.question?.tts) return playSay(courseRun.question.tts);
  const openAll = e.target.closest('[data-course-openall]');
  if (openAll) {
    const list = [...document.querySelectorAll('.course-examples details')];
    const open = list.some((d) => !d.open);
    list.forEach((d) => { d.open = open; });
    openAll.textContent = open ? 'Zwiń wszystkie' : 'Rozwiń wszystkie';
    return;
  }
  if (e.target.closest('[data-course-copy]')) {
    const text = [...document.querySelectorAll('.course-write')].map((b, i) => `${i + 1}. ${b.querySelector('p').textContent}\n${b.querySelector('textarea').value.trim() || '—'}`).join('\n\n');
    return navigator.clipboard.writeText(text).then(() => toast('Skopiowane — wklej do maila albo notatki.'), () => toast('Nie udało się skopiować.'));
  }
  const read = e.target.closest('[data-course-read]');
  const homework = e.target.closest('[data-course-homework]');
  if ((read || homework) && courseLesson) {
    const r = await post('/api/courses/mark', { lesson: courseLesson.id, ...(read ? { section: read.dataset.courseRead, read: read.dataset.courseIsread !== '1' } : { homework_done: homework.dataset.courseHomework === '1' }) });
    if (r.error) return toast(r.error);
    handleRoute();
  }
});
document.addEventListener('keydown', (e) => {
  const f = courseFlash;
  if (state.view !== 'zajecia' || !f || e.target.closest('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') return go(coursePath(f.lesson, f.section));
  if (!f.queue.length) return;
  if (e.key.toLowerCase() === 's' && (f.mode !== 'pl' || f.flipped)) return playSay(f.queue[0].tts);
  if (!f.flipped && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('button,a')) { e.preventDefault(); return courseFlashFlip(); }
  if (f.flipped && (e.key === '1' || e.key === 'ArrowLeft')) { e.preventDefault(); return courseFlashGrade(false); }
  if (f.flipped && (e.key === '2' || e.key === 'ArrowRight')) { e.preventDefault(); return courseFlashGrade(true); }
});
document.addEventListener('keydown', (e) => {
  if (state.view !== 'zajecia' || !courseRun || courseRun.finished || e.target.closest('input,textarea,select')) return;
  if (e.key === 'Escape') return go(coursePath(courseRun.lesson));
  if (e.key === 'Enter' && courseRun.feedback && !e.target.closest('button,a')) { e.preventDefault(); return courseNext(); }
  if (/^[1-4]$/.test(e.key) && !courseRun.feedback) {
    const o = courseRun.question.options[Number(e.key) - 1];
    if (o) { e.preventDefault(); courseAnswer(o.id); }
  }
  if (e.key.toLowerCase() === 's') {
    const word = courseRun.feedback?.tts || courseRun.question.tts;
    if (word) playSay(word);
  }
});
document.addEventListener('input', (e) => {
  const t = e.target.closest('[data-course-write]');
  if (t) localStorage.setItem(t.dataset.courseWrite, t.value);
});

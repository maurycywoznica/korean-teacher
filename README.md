# Korean Teacher

Lokalna aplikacja do nauki koreańskiego dla osób mówiących po polsku: fiszki z powtórkami, batchim, gramatyka,
budowniczy sylab, ścieżka rozdziałów z egzaminami i lekcje z Twoich zajęć. Działa w przeglądarce, na Twoim komputerze.
Postępy zostają u Ciebie. „Mózg” (AI) i głos są opcjonalne: bez kluczy ćwiczenia działają, tylko bez podpowiedzi AI i bez dźwięku.

Kod aplikacji jest w katalogu `korean-fiszki/`.

## Start

Potrzebujesz [Node.js](https://nodejs.org) 22 albo nowszego.

```bash
git clone https://github.com/maurycywoznica/korean-teacher.git
cd korean-teacher/korean-fiszki
npm install
npm start            # → http://localhost:17321
```

Serwer słucha tylko na `127.0.0.1` (w ustawieniach leży klucz API). Testy: `npm test`.

## Klucze API (opcjonalne)

| do czego | gdzie wpisać |
|---|---|
| **mózg** (DeepSeek albo Xiaomi MiMo) | w aplikacji: **Ustawienia → Mózg (AI) → Klucz API**, albo zmienna `DEEPSEEK_API_KEY` / `MIMO_API_KEY` |
| **głos** (ElevenLabs) | `ELEVENLABS_API_KEY=…` w pliku `korean-fiszki/.env` |
| **lektor lekcji** (ElevenLabs) | `ELEVENLABS_LECTOR_VOICE_ID=…` w tym samym pliku |

`db/` i `.env` są w `.gitignore`, więc klucze nie trafiają do repo. Nagrania zapisują się w `public/audio/`, każde generuje się raz.

## Własne lekcje

W repo jest jedna przykładowa lekcja: `data/course-lessons.json`. Swoje trzymaj w katalogu `data/private/` — jest poza gitem,
więc materiały z kursu, do których nie masz praw, nie trafią przypadkiem do sieci.

1. Skopiuj przykład: `mkdir -p data/private && cp data/course-lessons.json data/private/`.
2. Zmień lekcje w kopii. Gdy plik istnieje, zastępuje przykład. Najnowsza lekcja idzie na początek listy.
3. Pliki PDF i prezentacje wrzuć do `public/materials/` (też poza gitem) i podlinkuj, np. `"slides": "/materials/lekcja.pdf"`.
4. Sprawdź: `npm test`. Lekcja otwiera się pod `#zajecia/<id>`.

| pole sekcji | co robi |
|---|---|
| bez `practice` | czytanie: `ko`, `pron` (wymowa Hangulem), `wrong` (błędne wymowy), `skills` (klucze z `data/batchim.json`) |
| `practice: "choice"` | słówko (`ko`, `pl`) albo pytanie z odpowiedziami (`q`, `answer`, `wrong`) |
| `practice: "write"` | zadanie pisemne: `q` = polecenie, `ko` = wzór |

Lekcja może mieć też `homework` (`due` = termin), `recording`, `slides`, `links` i `related` (powiązania z resztą aplikacji).

Tak samo dołożysz własne słówka, tematy Wiedzy, słowa batchimu i rozdziały: plik o tej samej nazwie w `data/private/`
(`slowa.json`, `zdania.json`, `knowledge.json`, `batchim.json`, `chapters.json`) dokłada się do danych aplikacji.

## Zdania ze słuchu

Talia `zdania`: przód karty to samo nagranie, po odwróceniu widać zdanie, tłumaczenie, słowa do odsłuchania i uwagę.
Oceniasz się dopiero po odwróceniu. Na sesję wchodzi najwyżej 5 nowych zdań (Ustawienia → „Ile nowych zdań na sesję”),
po kolei z pliku. Zdania są w `data/zdania.json`, a własne, np. z zajęć, dopisz w `data/private/zdania.json`:

```json
[{
  "id": "z-1125-01",
  "lesson": "2026-11-25",
  "text": "저도 학생이에요.",
  "pl": "Ja też jestem uczniem.",
  "words": [["저도", "ja też"], ["학생이에요", "jestem uczniem"]],
  "note": "도 („też”) zastępuje 은/는."
}]
```

- `id` nie zmieniaj, bo łączy zdanie z historią odpowiedzi.
- `text` ma najwyżej 40 znaków: tylko Hangul, spacje i `. , ? !`. Słowa z `words` muszą po kolei składać się na całe zdanie.
- `lesson` (data zajęć) i `note` są opcjonalne. Zdania z `lesson` wchodzą przed pozostałymi.
- `npm test` sprawdza zapis i partykuły także w prywatnym pliku.

## Mózg (DeepSeek Flash, zapasowo MiMo)

Domyślnie **DeepSeek, model `deepseek-flash`** (bez trybu myślenia — skrypt robi ciężką robotę).
1. Klucz: <https://platform.deepseek.com/api_keys>
2. Albo **Ustawienia → Mózg (AI) → Klucz API → Zapisz → Testuj połączenie**, albo zmienna `DEEPSEEK_API_KEY`
   (serwer czyta ją też z `~/.config/deepseek/.env`, chmod 600).
3. Powrót do MiMo: **Ustawienia → Dostawca → Xiaomi MiMo** (klucz `sk-…` w Ustawieniach albo `MIMO_API_KEY`;
   klucz `tp-…` z Token Planu jest zablokowany — służy tylko do kodowania). Ustawienia obu dostawców są trzymane osobno.

Koszt: jedno „Na teraz” to ~1,6 tys. tokenów wejścia i ~0,5 tys. wyjścia ≈ 0,06¢ poza szczytem, 0,12¢ w szczycie
(cennik DeepSeek z 12.2026: $0,15–0,30 / 1M wejścia, $0,60–1,20 / 1M wyjścia; szczyt 01–04 i 06–10 UTC pn–pt).

Co robi mózg:

- **Na teraz** (strona główna) — bez grafiku i godzin. Wchodzisz, kiedy masz wenę. Skrypt układa rundę (zaległe powtórki,
  najsłabsze karty, porcja nowego) i liczy **wzorce błędów** (`lib/patterns.js`, bez AI): co z czym się myli (np. końcówka
  p↔m w różnych słowach i typach zadań), czytanie „jak napisane”, słabe reguły, karty oporne na powtórki, regresje,
  wahanie, słuch vs czytanie, samoocena vs test. Mózg dostaje **tylko ten skrót + plan** (~1–2 tys. tokenów), nazywa
  1–3 wzorce, których sam nie widzisz, i dokłada ich ćwiczenie na początek rundy. Jeden klik / Enter → intensywna,
  przeplatana runda (~30 zadań). Mózg liczy kolejną podpowiedź w tle po każdej rundzie; zanim odpowie, działa podpowiedź
  lokalna (bez AI) — nigdy się nie czeka. Kod: `lib/coach.js`.
- **Runda w trybie skupienia** — bez menu, licznik serii 🔥, auto-dźwięk (`A`), po dobrej odpowiedzi sama leci dalej,
  `Esc` = wyjście, na końcu „Jeszcze runda” (`Enter`).
- **Obserwacje** (`#mimo`) — na górze ostatnie wzorce nazwane przez mózg; co kilka sesji mózg robi też przegląd:
  obserwacje o Tobie (z liczbami), sam stroi ustawienia nauki w bezpiecznych granicach (`lib/tuning.js`, z „Cofnij”)
  i proponuje, co zbudować w aplikacji. Kod: `lib/review.js`.
- „Co dokładnie widzi mózg przy „Na teraz”?” na stronie Obserwacje pokazuje cały skrót wysyłany do modelu.

## Zasada projektu: mózg współprojektuje aplikację

Cel aplikacji jest jeden: **optymalizować naukę koreańskiego jej użytkownika**. Rozwijając aplikację, korzystamy z tego, co wygeneruje mózg (DeepSeek albo MiMo):

1. **Każdą rozbudowę zaczynamy od propozycji mózgu**:
   ```bash
   npm run mimo                 # ostatni przegląd + otwarte propozycje (serwer musi działać)
   npm run mimo -- przeglad     # świeży przegląd
   ```
   Kolejność: „do zrobienia” (użytkownik kliknął „Zbudujmy to”) → „nowa”. Gdy użytkownik prosi o coś innego, robimy to,
   o co prosi, ale mówimy, które otwarte propozycje mózgu się z tym łączą.
2. **Treści od mózgu** (pole „Gotowa treść”) wykorzystujemy, ale koreański sprawdzamy z regułami wymowy (표준 발음법)
   i `data/batchim.json`. Poprawna odpowiedź w ćwiczeniu nigdy nie zależy od samego modelu.
3. **Zamykamy pętlę** — po wdrożeniu `npm run mimo -- wdrozone <id> "co zrobiono + commit"`, mózg w kolejnym
   przeglądzie ocenia skutek (skuteczność przed/po).
4. Nowe ustawienie do strojenia → `PARAMS` w `lib/tuning.js`. Nowa funkcja → linijka w `APP_FEATURES` w `lib/review.js`
   (żeby mózg nie proponował czegoś, co już jest).

Czytelna kopia listy: `db/mimo-propozycje.md` (poza gitem, bo to Twoje dane).

## Moduł Batchim

Trzy typy ćwiczeń generowane z zasad wymowy (bez scrapingu): *jak brzmi końcówka* (7 dźwięków),
*jak to przeczytasz* (przeniesienie, ㅎ, podwójne batchimy, unosowienie…), *brzmią tak samo?*.
Aplikacja podsuwa to, co idzie najsłabiej i co wypada powtórzyć (pudełka Leitnera); poziomy 1→5 odblokowują się przy progu z `lib/tuning.js` (domyślnie 70%).
Słowa i reguły: `data/batchim.json`.

## Wiedza

Zakładka **Wiedza** (`#wiedza`): lekcje batchimu poziom po poziomie (`data/knowledge.json`), klikane przykłady z wymową,
na końcu każdej lekcji „Ćwicz ten poziom” (sesja tylko z tego materiału). W trakcie ćwiczeń przycisk „📖 Zasada”
otwiera właściwą lekcję w okienku. Mózg wie, które lekcje są przeczytane, i poleca je w „Na teraz”, zanim da batchim z nowego poziomu.
Nowy temat = nowy obiekt w `topics` w `data/knowledge.json`.

## Dane (`db/`, poza gitem)

| plik | co |
|---|---|
| `progress.json` | liczniki fiszek (zapamiętane / nie wiem, zasada 7×) |
| `attempts.jsonl` | każda odpowiedź (czas, wynik, ms) |
| `history.json` | sesje, podpowiedzi „Na teraz”, przeglądy, propozycje, dziennik zmian ustawień |
| `mimo-propozycje.md` | czytelna lista propozycji mózgu (dla każdego, kto rozwija aplikację) |
| `settings.json` | klucze mózgu + ustawienia nauki strojone przez mózg (`tuning`) (chmod 600) |

Testy na osobnej bazie: `KT_DB_DIR=/tmp/kt-test PORT=17399 node server.js`.

## Kod

- `server.js` — trasy API
- `lib/brain.js` — skrót danych dla mózgu, posiedzenia, klucze → karty
- `lib/patterns.js` — wzorce błędów liczone skryptem (test: `tests/patterns.test.js`)
- `lib/coach.js` — „Na teraz” (wzorce + mózg + podpowiedź lokalna) · `lib/review.js` — przegląd, propozycje · `lib/tuning.js` — ustawienia, które stroi mózg
- `scripts/mimo.js` — `npm run mimo` (propozycje mózgu z terminala)
- `lib/llm.js` — klient mózgu (OpenAI-compatible): DeepSeek albo MiMo
- `lib/batchim.js` — generator ćwiczeń · `lib/model.js` — model pamięci · `lib/training.js` — sesje
- `public/` — UI na [Bulmie 1.0.4](https://bulma.io) (lokalna kopia w `public/vendor/`, jasny/ciemny motyw wg systemu albo z Ustawień) + `app.css` (tylko na zmiennych `--bulma-*`), `app.js`

## Ścieżka rozdziałów

- Katalog rozdziałów: `data/chapters.json` (dwa tory: „Czytanie” i „Słowa i zwroty”). Każdy rozdział ma zakres materiału, egzamin zaliczeniowy (≥80%) i wymagania.
- Zasada: rozdziały odblokowują się z postępem (egzamin), a karty z zaliczonych rozdziałów zostają WYŁĄCZNIE jako powtórki. Nowe karty tylko z otwartych rozdziałów (`lib/chapters.js` → `eligible`).
- Egzaminy: `POST /api/chapters/exam/start|answer|finish` — pytania z wyborem, odpowiedzi liczą się do modelu pamięci.
- Diagnoza na starcie (`GET /api/dashboard`): następny rozdział, słabe punkty, liczniki; przyciski „Nadrabiam słabości” (auto-ćwiczenie z błędów) i „Sprawdzian pamięci”.
- Każda sesja nauki zaczyna się fazą „powtorka” (sprawdzian pamięci bez podpowiedzi; `recall_size` w Ustawieniach).
- Talia `frazy` (podstawowe zwroty, audio-first) i słówka tematyczne (`topic` w `data/slowa.json`: kolory, liczby, rodzina, jedzenie).

## Licencja

[MIT](LICENSE). Bulma w `korean-fiszki/public/vendor/` ma własną licencję MIT.

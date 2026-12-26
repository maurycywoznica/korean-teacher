# Korean Teacher — dla agentów (Claude, Codex, inne)

Pełny opis: `../README.md`. Najważniejsze:

- Stack: Node + Express (`server.js`, logika w `lib/`, front w `public/`), bez bundlera. Testy w `tests/`.
- Start: `npm start` → http://localhost:17321 (tylko 127.0.0.1). W VS Code robi to task „Serwer Korean Teacher”.
- Dane użytkownika: `db/` (postępy, `settings.json` z kluczami API) — nie commitować, nie wypisywać kluczy.
  Klucze serwer czyta też z `~/.config/*` i `.env.local`.
- Lekcje z zajęć: `data/private/course-lessons.json` + pliki w `public/materials/` (oba poza gitem), widok `#zajecia/<RRRR-MM-DD>`.
  W repo jest tylko przykład `data/course-lessons.json`. Sekcja z `practice: "write"` = zadanie pisemne; `homework.due` = termin pracy domowej.
- `data/private/<plik>.json` dokłada się do `data/<plik>.json` (`readDataFile` w `lib/content.js`).
- Testowanie bez prawdziwych kluczy: kopia `db/` bez `settings.json`, potem
  `HOME=<scratch> ELEVENLABS_API_KEY=disabled KT_DB_DIR=<kopia> PORT=17399 node server.js`.
- Repo jest publiczne: materiały szkoły, nazwiska, klucze i postępy zostają w plikach z `.gitignore`. Wypychaj tylko gałąź,
  która wychodzi z `origin/main`; nigdy starszych lokalnych gałęzi.

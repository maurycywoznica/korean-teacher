#!/usr/bin/env node
// Zasada projektu (README.md → „Zasada projektu”): rozbudowę aplikacji zaczynamy od propozycji MiMo.
//   npm run mimo                              — ostatni przegląd + otwarte propozycje
//   npm run mimo -- wszystko                  — także wdrożone i odrzucone
//   npm run mimo -- przeglad                  — MiMo robi przegląd teraz
//   npm run mimo -- wdrozone <id> "co zrobiono (commit)"
//   npm run mimo -- do-zrobienia <id> | odrzuc <id> "dlaczego"
// Gada z działającym serwerem (localhost), bo to on trzyma bazę w pamięci.
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 17321;
const BASE = `http://127.0.0.1:${PORT}`;
const STATUS = { wdrozone: 'wdrożona', 'do-zrobienia': 'do zrobienia', odrzuc: 'odrzucona', nowa: 'nowa' };

async function api(p, body) {
  const res = await fetch(BASE + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

function print(s, all) {
  const fmt = (ts) => new Date(ts).toLocaleString('pl-PL');
  if (s.review) {
    console.log(`\n=== Przegląd MiMo — ${fmt(s.review.ts)} ===\n${s.review.headline}\n`);
    for (const o of s.review.observations) console.log(`• ${o.title} — ${o.detail}${o.evidence ? ` (${o.evidence})` : ''}`);
    if (s.review.previous_effects) console.log(`\nSkutki wcześniejszych zmian: ${s.review.previous_effects}`);
  } else {
    console.log('\nMiMo nie zrobiło jeszcze przeglądu (npm run mimo -- przeglad).');
  }
  const order = ['do zrobienia', 'nowa', ...(all ? ['wdrożona', 'odrzucona'] : [])];
  for (const st of order) {
    const ps = s.proposals.filter((p) => p.status === st);
    if (!ps.length) continue;
    console.log(`\n=== Propozycje: ${st} (${ps.length}) ===`);
    for (const p of ps) {
      console.log(`\n[${p.id}] ${p.title}  (${p.kind}, priorytet ${p.priority})`);
      if (st === 'wdrożona' || st === 'odrzucona') {
        if (p.note) console.log(`  notatka: ${p.note}`);
        continue;
      }
      console.log(`  problem: ${p.problem}\n  pomysł:  ${p.idea}\n  miara:   ${p.measure}`);
      if (p.content) console.log(`  treść od MiMo (sprawdzić przed użyciem):\n${p.content.replace(/^/gm, '    ')}`);
    }
  }
  const pend = s.tuning_log.filter((e) => e.status === 'czeka na zgodę');
  if (pend.length) console.log(`\nZmiany ustawień czekające na Twoją zgodę: ${pend.length} (zakładka Obserwacje).`);
  console.log('');
}

(async () => {
  const [cmd, id, ...rest] = process.argv.slice(2);
  try {
    if (!cmd || cmd === 'wszystko') return print(await api('/api/brain/review'), cmd === 'wszystko');
    if (cmd === 'przeglad') {
      console.log('MiMo robi przegląd (do ~2 min)…');
      return print(await api('/api/brain/review', {}));
    }
    if (STATUS[cmd]) {
      if (!id) throw new Error('Podaj id propozycji, np. m_abc123');
      const r = await api(`/api/brain/proposals/${encodeURIComponent(id)}`, { status: STATUS[cmd], note: rest.join(' ') });
      return console.log(`OK: „${r.proposal.title}” → ${r.proposal.status}`);
    }
    throw new Error(`Nieznana komenda: ${cmd}`);
  } catch (err) {
    if (err.cause && err.cause.code === 'ECONNREFUSED') {
      const md = path.resolve(__dirname, '..', process.env.KT_DB_DIR || 'db', 'mimo-propozycje.md');
      console.error(`Serwer nie działa na :${PORT} (npm start). Ostatni zapis listy:\n`);
      if (fs.existsSync(md)) console.log(fs.readFileSync(md, 'utf8'));
      process.exit(1);
    }
    console.error(`Błąd: ${err.message}`);
    process.exit(1);
  }
})();

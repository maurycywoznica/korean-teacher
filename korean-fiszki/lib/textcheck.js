// Kontrola tekstu od MiMo. Model czasem psuje znaki (ㅓ → „&oacute;”, ㄷ → „˛”, ㅌ → „ıntı”)
// albo wymyśla słowa (np. 녵). Uczeń ma widzieć tylko czysty tekst — wszystko, co podejrzane, wyłapujemy tutaj.

const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');
const { PRIVATE_DIR } = require('./content');
let known = null;

// wszystkie koreańskie słowa/sylaby, które aplikacja zna (talie, batchim, lekcje, gramatyka)
function knownHangul() {
  if (known) return known;
  known = new Set();
  for (const dir of [DATA, PRIVATE_DIR].filter((d) => fs.existsSync(d))) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/[가-힣]+/g)) known.add(m[0]);
  }
  return known;
}

const LATIN = 'A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźżéèêëüöäàâîïôûçñ';
const ALLOWED = new RegExp(`[${LATIN}\\p{Script=Hangul}\\p{N}\\s.,;:!?()\\[\\]{}/\\\\\\-–—„”"'’‘«»%+=*#~<>|_^@&$€…·→←↔↑↓✓✗×°\\u200d\\ufe0f\\p{Extended_Pictographic}\\p{Sm}]`, 'u');

// zwraca listę problemów (pusta = tekst w porządku)
// context = tekst wejściowy (dane ucznia) — słowa, które w nim są, też uznajemy za znane
function problems(text, { context = '', checkWords = true } = {}) {
  if (typeof text !== 'string' || !text) return [];
  const out = [];
  if (/&[a-z]+;|&#\d+;/i.test(text)) out.push('encja HTML');
  const bad = [...text].filter((ch) => !ALLOWED.test(ch));
  if (bad.length) out.push(`dziwne znaki: ${[...new Set(bad)].join(' ')}`);
  if (/[\u3131-\u318E][a-ząćęłńóśźż]{2,}/.test(text)) out.push('litera sklejona ze słowem');
  if (checkWords) {
    const k = knownHangul();
    const unknown = [...new Set([...text.matchAll(/[가-힣]+/g)].map((m) => m[0]))].filter((w) => !k.has(w) && !context.includes(w));
    if (unknown.length) out.push(`słowa spoza danych: ${unknown.join(' ')}`);
  }
  return out;
}

// sprawdza wiele pól naraz; zwraca { ok, issues: [{ field, text, problems }] }
function audit(fields, opts = {}) {
  const issues = [];
  for (const [field, text, o] of fields) {
    const p = problems(text, { ...opts, ...(o || {}) });
    if (p.length) issues.push({ field, text: String(text).slice(0, 120), problems: p });
  }
  return { ok: !issues.length, issues };
}

module.exports = { problems, audit, knownHangul };

// Składanie / rozkładanie sylab Hangul (Unicode: 0xAC00 + (cho*21 + jung)*28 + jong)

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

function compose(cho, jung, jong = '') {
  const i = CHO.indexOf(cho);
  const j = JUNG.indexOf(jung);
  const t = JONG.indexOf(jong || '');
  if (i < 0 || j < 0 || t < 0) return null;
  return String.fromCharCode(0xac00 + (i * 21 + j) * 28 + t);
}

function decompose(ch) {
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return null;
  return {
    cho: CHO[Math.floor(code / 588)],
    jung: JUNG[Math.floor((code % 588) / 28)],
    jong: JONG[code % 28],
  };
}

function isSyllable(ch) {
  return Boolean(ch) && decompose(ch) !== null;
}

// Romanizacja WYMOWY (tekst w nawiasie [..] jest już fonetyczny) — sylaba po sylabie
const ROM_CHO = { 'ㄱ': 'g', 'ㄲ': 'kk', 'ㄴ': 'n', 'ㄷ': 'd', 'ㄸ': 'tt', 'ㄹ': 'r', 'ㅁ': 'm', 'ㅂ': 'b', 'ㅃ': 'pp', 'ㅅ': 's', 'ㅆ': 'ss', 'ㅇ': '', 'ㅈ': 'j', 'ㅉ': 'jj', 'ㅊ': 'ch', 'ㅋ': 'k', 'ㅌ': 't', 'ㅍ': 'p', 'ㅎ': 'h' };
const ROM_JUNG = { 'ㅏ': 'a', 'ㅐ': 'ae', 'ㅑ': 'ya', 'ㅒ': 'yae', 'ㅓ': 'eo', 'ㅔ': 'e', 'ㅕ': 'yeo', 'ㅖ': 'ye', 'ㅗ': 'o', 'ㅘ': 'wa', 'ㅙ': 'wae', 'ㅚ': 'oe', 'ㅛ': 'yo', 'ㅜ': 'u', 'ㅝ': 'wo', 'ㅞ': 'we', 'ㅟ': 'wi', 'ㅠ': 'yu', 'ㅡ': 'eu', 'ㅢ': 'ui', 'ㅣ': 'i' };
const ROM_JONG = {
  '': '', 'ㄱ': 'k', 'ㄴ': 'n', 'ㄷ': 't', 'ㄹ': 'l', 'ㅁ': 'm', 'ㅂ': 'p', 'ㅇ': 'ng',
  // pozostałe batchimy tylko przy czytaniu „literka po literce” (typowy błąd: 옷 → „os”)
  'ㅋ': 'k', 'ㄲ': 'kk', 'ㅅ': 's', 'ㅆ': 'ss', 'ㅈ': 'j', 'ㅊ': 'ch', 'ㅌ': 't', 'ㅍ': 'p', 'ㅎ': 'h',
  'ㄳ': 'ks', 'ㄵ': 'nj', 'ㄶ': 'nh', 'ㄺ': 'lk', 'ㄻ': 'lm', 'ㄼ': 'lb', 'ㄽ': 'ls', 'ㄾ': 'lt', 'ㄿ': 'lp', 'ㅀ': 'lh', 'ㅄ': 'ps',
};

function romanizePron(text) {
  const parts = [];
  let prevJong = '';
  for (const ch of text) {
    const d = decompose(ch);
    if (!d) {
      if (ch.trim()) parts.push(ch);
      prevJong = '';
      continue;
    }
    let ini = ROM_CHO[d.cho];
    if (d.cho === 'ㄹ' && prevJong === 'ㄹ') ini = 'l'; // ㄹㄹ → ll
    const fin = ROM_JONG[d.jong] ?? d.jong;
    parts.push(ini + ROM_JUNG[d.jung] + fin);
    prevJong = d.jong;
  }
  return parts.join('-');
}

module.exports = { CHO, JUNG, JONG, compose, decompose, isSyllable, romanizePron };

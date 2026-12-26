const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.KT_DB_DIR = path.join(require('node:os').tmpdir(), `kt-policy-${process.pid}`);
const store = require('../lib/store');
store.saveSettings({ brain_provider: 'mimo', mimo: { api_key: 'tp-test-only-not-real', base_url: 'https://token-plan-ams.xiaomimimo.com/v1' } });
const mimo = require('../lib/llm');
test('klucz Token Plan nie jest aktywny w backendzie i nie wykonuje połączenia', async () => {
  let called = false;
  global.fetch = async () => { called = true; throw new Error('nie wolno wywołać sieci'); };
  assert.equal(mimo.publicConfig().has_key, false);
  assert.match(mimo.publicConfig().blocked_reason, /Token Plan/);
  await assert.rejects(mimo.chat({ messages: [] }), /Token Plan/);
  assert.equal(called, false);
  assert.equal(store.loadSettings().mimo.api_key, 'tp-test-only-not-real', 'zachowujemy zapisany klucz');
});
test('zużycie próby i poprawki się sumuje (pełny koszt w historii)', () => {
  const u = mimo.addUsage({ prompt_tokens: 1600, completion_tokens: 450, prompt_tokens_details: { cached_tokens: 0 } }, { prompt_tokens: 2235, completion_tokens: 421, prompt_cache_hit_tokens: 2048 });
  assert.deepEqual(u, { prompt_tokens: 3835, completion_tokens: 871, prompt_cache_hit_tokens: 2048 });
  assert.equal(mimo.addUsage(null, null), null);
});

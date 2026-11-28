// A run with a spending limit (RUN_LIMIT_USD) stops before the call that could
// take it over the limit, never after.   node --test test/runlimit.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RUN = `lim${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-limit-'));
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
process.env.KIT_DIR = TMP;

const DB = require('../lib/db.js');
const models = require('../lib/models.js');

let server; let requests = 0;
const env = { ...process.env };
// Every answer costs 50,000 output tokens: $0.05 at $1 per million.
test.before(async () => {
  await DB.ensureSchema();
  server = http.createServer((req, res) => {
    req.resume(); requests++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '# An answer' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 50000 } }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = JSON.parse(fs.readFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), 'utf8'));
  fs.writeFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), JSON.stringify({ ...base,
    chain: [{ provider: 'openai', model: 'gpt-x', price_per_m: { in: 1, out: 1 } }] }));
  process.env.ENGINE_PRACTICE = '';
  process.env.OPENAI_API_KEY = 'kit-test-only';
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
});
test.after(async () => {
  for (const k of ['ENGINE_PRACTICE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'RUN_LIMIT_USD', 'RUN_STARTED_AT']) {
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
  await DB.db().query('delete from ai_calls where target like $1', [`%${RUN}%`]);
  await DB.close();
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('spending since a moment counts every AI call after it', async () => {
  const since = new Date().toISOString();
  await DB.logCall({ kind: 'outline', target: `x/${RUN}/spend.md`, provider: 'openai', model: 'gpt-x', tokensIn: 1, tokensOut: 1, cost: 0.0123, ok: true });
  assert.ok(await DB.spendSince(since) >= 0.0123);
});

test('a run stops at its limit', async () => {
  // Other test files run at the same time against the same database and may
  // log costs of their own, so this test counts only its own calls.
  const real = DB.spendSince;
  DB.spendSince = async (since) => (await DB.db().query(
    'select coalesce(sum(cost_usd),0)::float as usd from ai_calls where at >= $1 and target like $2', [since, `%${RUN}/1_outline%`])).rows[0].usd;
  test.after(() => { DB.spendSince = real; });
  process.env.RUN_LIMIT_USD = '0.26';
  process.env.RUN_STARTED_AT = new Date(Date.now() - 1000).toISOString();
  const ask = () => models.callChain({ kind: 'outline', target: `x/${RUN}/1_outline.md`, system: 's', user: 'u', maxTokens: 100000 });
  // Each call could cost a little over $0.10 (its input plus 100,000 tokens out),
  // and really costs $0.05. After four ($0.20 spent), a fifth could reach $0.30:
  // refused before it is sent.
  for (let i = 0; i < 4; i++) await ask();
  assert.equal(requests, 4);
  await assert.rejects(ask(), /This run has reached its US\$0\.26 limit/);
  assert.equal(requests, 4, 'the refused call was never sent');
  const { rows } = await DB.db().query('select coalesce(sum(cost_usd),0)::float as usd from ai_calls where target like $1', [`%${RUN}%`]);
  assert.ok(rows[0].usd <= 0.26, `spent ${rows[0].usd}`);
});

test('a model whose price is unknown is not used when a run has a limit', async () => {
  const base = JSON.parse(fs.readFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), 'utf8'));
  fs.writeFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), JSON.stringify({ ...base,
    chain: [{ provider: 'openai', model: 'gpt-x' }] }));
  process.env.RUN_LIMIT_USD = '0.50';
  process.env.RUN_STARTED_AT = new Date().toISOString();
  const before = requests;
  await assert.rejects(models.callChain({ kind: 'outline', target: `x/${RUN}/2.md`, system: 's', user: 'u' }), /price/);
  assert.equal(requests, before);
});

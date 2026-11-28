// A provider's error can repeat the key it was sent. The key never reaches an
// error message, the database, or (so) a backup.   node --test test/keys.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RUN = `key${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-keys-'));
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
process.env.KIT_DIR = TMP;
const MARKER = `sk-proj-${RUN}abcdefghijklmnopqrstuvwxyz0123456789`;

const DB = require('../lib/db.js');
const models = require('../lib/models.js');

let server;
const env = { ...process.env };
test.before(async () => {
  await DB.ensureSchema();
  server = http.createServer((req, res) => { req.resume(); res.writeHead(401); res.end(`{"error":{"message":"Incorrect API key provided: ${MARKER}"}}`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = JSON.parse(fs.readFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), 'utf8'));
  fs.writeFileSync(path.join(TMP, 'engine', 'config', 'model_chain.json'), JSON.stringify({ ...base,
    chain: [{ provider: 'openai', model: 'gpt-x', price_per_m: { in: 1, out: 1 } }],
    embeddings: { provider: 'openai', model: 'emb-x', price_per_m: { in: 1 } } }));
  process.env.ENGINE_PRACTICE = '';
  process.env.OPENAI_API_KEY = MARKER;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
});
test.after(async () => {
  for (const k of ['ENGINE_PRACTICE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  await DB.db().query('delete from ai_calls where target like $1', [`%${RUN}%`]);
  await DB.close();
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('a key the provider repeats back is never shown or stored', async () => {
  let message = '';
  try { await models.callChain({ kind: 'outline', target: `x/${RUN}/1_outline.md`, system: 's', user: 'u' }); } catch (e) { message = e.message; }
  assert.match(message, /the key was refused/);
  assert.equal(message.includes(MARKER), false, message);
  try { await models.embed(['hello'], { target: `x/${RUN}/search` }); } catch (e) { message = e.message; }
  assert.equal(message.includes(MARKER), false, message);
  const { rows } = await DB.db().query('select note from ai_calls where target like $1', [`%${RUN}%`]);
  assert.ok(rows.length >= 2);
  assert.equal(rows.some(r => String(r.note).includes(MARKER)), false, JSON.stringify(rows));
  assert.equal(rows.some(r => /sk-proj-/.test(String(r.note))), false, 'nothing key-shaped either');
});

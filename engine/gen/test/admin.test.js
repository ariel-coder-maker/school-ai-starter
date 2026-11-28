// Health at a glance, model checks that never show a key, and a weekly report
// that holds counts, never student work.   node --test test/admin.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RUN = `adm${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-admin-'));
for (const d of ['00_school', '01_curriculum', '06_outputs']) fs.mkdirSync(path.join(TMP, d), { recursive: true });
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
process.env.KIT_DIR = TMP;
process.env.BACKUP_DIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-admin-bk-')), 'backups');
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const models = require('../lib/models.js');
const admin = require('../lib/admin.js');

const CONFIG = path.join(TMP, 'engine', 'config', 'model_chain.json');
const BASE = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const MARKER = `sk-${RUN}-THIS-IS-THE-SECRET-KEY-0123456789abcdef`;

test.before(async () => { await DB.ensureSchema(); });
test.after(async () => {
  await DB.db().query('delete from ai_calls where target like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('health says what is ready and what needs attention', async () => {
  const h = await admin.health();
  assert.equal(h.models.practice, true);
  assert.equal(h.database.ok, true);
  assert.equal(h.feedback.enabled, false);
  assert.ok(h.problems.some(p => /backup/i.test(p)), JSON.stringify(h.problems));
  for (const k of ['engine', 'models', 'embeddings', 'spend', 'work', 'library', 'feedback', 'backups', 'problems']) assert.ok(k in h, k);
});

test('spend near the limit is a problem', async () => {
  await DB.logCall({ kind: 'test', target: RUN, provider: 'test', model: 'test', cost: 0.01, ok: true });
  const spent = (await DB.monthSpend()).usd;
  const saved = process.env.MONTHLY_LIMIT_USD;
  process.env.MONTHLY_LIMIT_USD = String(spent / 0.9);
  try {
    const h = await admin.health();
    assert.ok(h.problems.some(p => /monthly limit/i.test(p)), JSON.stringify(h.problems));
  } finally { if (saved === undefined) delete process.env.MONTHLY_LIMIT_USD; else process.env.MONTHLY_LIMIT_USD = saved; }
});

test('the report holds counts, never student work', async () => {
  const dir = path.join(TMP, '07_student_work', 'science', 'u1', '7B-01');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'work.md'), `<!-- engine: kind=work by_id=1 added=${new Date().toISOString()} -->\n# Work · 7B-01\n\nForces.\n`);
  fs.writeFileSync(path.join(dir, 'feedback.md'), '# Feedback · 7B-01 · X\nStatus: DRAFT\n');
  const r = await admin.report({});
  assert.match(r.file, /^06_outputs\/reports\/\d{4}-\d{2}-\d{2}\.md$/);
  const text = fs.readFileSync(path.join(TMP, r.file), 'utf8');
  assert.equal(text, r.text);
  assert.doesNotMatch(text, /07_student_work|7B-/);
  assert.match(text, /spend/i);
});

async function standIn(handler) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return server;
}

test('no key ever appears in health, the report or a model check', async () => {
  const server = await standIn((req, res) => { res.writeHead(401); res.end(`{"error":"bad key ${MARKER}"}`); });
  const env = { ...process.env };
  try {
    fs.writeFileSync(CONFIG, JSON.stringify({ ...BASE, chain: [{ provider: 'openai', model: 'gpt-x-1', price_per_m: { in: 1, out: 1 } }] }));
    process.env.ENGINE_PRACTICE = '';
    process.env.OPENAI_API_KEY = MARKER;
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
    const checked = await models.checkModels();
    assert.match(checked[0].check, /key was refused/);
    const all = JSON.stringify(checked) + JSON.stringify(await admin.health()) + (await admin.report({})).text;
    assert.equal(all.includes(MARKER), false);
    assert.equal(all.includes(RUN.toUpperCase()), false);
  } finally {
    fs.writeFileSync(CONFIG, JSON.stringify(BASE));
    for (const k of ['ENGINE_PRACTICE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
    server.close();
  }
});

test('a model that is gone is named, with similar ones', async () => {
  const server = await standIn((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'gpt-x-2' }, { id: 'other-model' }] }));
  });
  const env = { ...process.env };
  try {
    fs.writeFileSync(CONFIG, JSON.stringify({ ...BASE, chain: [{ provider: 'openai', model: 'gpt-x-1', price_per_m: { in: 1, out: 1 } }] }));
    process.env.ENGINE_PRACTICE = '';
    process.env.OPENAI_API_KEY = 'kit-test-only';
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
    const [step] = await models.checkModels();
    assert.match(step.check, /"gpt-x-1" is not offered any more/);
    assert.match(step.check, /gpt-x-2/);
  } finally {
    fs.writeFileSync(CONFIG, JSON.stringify(BASE));
    for (const k of ['ENGINE_PRACTICE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
    server.close();
  }
});

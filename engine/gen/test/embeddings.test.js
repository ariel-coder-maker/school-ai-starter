// Meaning-based search, when the school sets an embedding model. A local
// stand-in model answers here, so nothing leaves this computer and nothing costs.
//   node --test test/embeddings.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RUN = `emb${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-embed-'));
const DIR = `02_sources/${RUN}`;
fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
fs.mkdirSync(path.join(TMP, DIR), { recursive: true });
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = ''; // the dev engine runs in practice mode; these tests need it off

const CONFIG = path.join(TMP, 'engine', 'config', 'model_chain.json');
const BASE = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const setConfig = (embeddings, chain = BASE.chain) => fs.writeFileSync(CONFIG, JSON.stringify({ ...BASE, chain, embeddings }));
const ON = { provider: 'local', model: 'fake-embed', price_per_m: { in: 0 } };

// The stand-in model: a bag of hashed words, with two pairs of words that
// mean the same thing sharing a slot.
const SAME = { rubbing: 'friction', rub: 'friction', stop: 'slow', stops: 'slow', slows: 'slow', slowing: 'slow' };
function vector(text) {
  const v = new Array(32).fill(0);
  for (const raw of String(text).toLowerCase().match(/[a-z]+/g) || []) {
    const w = SAME[raw] || raw;
    let h = 0; for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 32] += 1;
  }
  const len = Math.hypot(...v) || 1;
  return v.map(x => x / len);
}
const batches = [];
let failing = false;
const server = http.createServer((req, res) => {
  let s = '';
  req.on('data', d => { s += d; });
  req.on('end', () => {
    if (failing) { res.writeHead(500); return res.end('down'); }
    const { input } = JSON.parse(s);
    const list = Array.isArray(input) ? input : [input];
    batches.push(list.length);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: list.map((t, i) => ({ index: i, embedding: vector(t) })), usage: { prompt_tokens: list.length * 10 } }));
  });
});

const DB = require('../lib/db.js');
const models = require('../lib/models.js');
const library = require('../lib/library.js');
const write = (rel, text) => fs.writeFileSync(path.join(TMP, rel), text);

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  process.env.LOCAL_AI_URL = `http://127.0.0.1:${server.address().port}/v1`;
  await DB.ensureSchema();
});
test.after(async () => {
  await DB.db().query('delete from library_files where path like $1', [`%${RUN}%`]);
  await DB.db().query("delete from ai_calls where kind = 'embed' and model = 'fake-embed'");
  await DB.close();
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('embeddings are off unless configured', async () => {
  setConfig({ provider: '', model: '', price_per_m: { in: null } });
  assert.equal(models.embedding().usable, false);
  write(`${DIR}/off.md`, '# Off\n\nA passage about pendulums swinging.\n');
  assert.equal((await library.add({ path: `${DIR}/off.md`, subject: '', grades: [], by: 'T' })).meaning, 'off');
});

test('embeddings are never used in practice mode', () => {
  setConfig(ON);
  process.env.ENGINE_PRACTICE = '1';
  try { assert.equal(models.embedding().usable, false); } finally { process.env.ENGINE_PRACTICE = ''; }
});

test('added passages get vectors, and the calls are logged', async () => {
  setConfig(ON);
  batches.length = 0;
  const para = (i) => `Paragraph ${i} ${'about weather and clouds and rain '.repeat(34)}`;
  write(`${DIR}/many.md`, Array.from({ length: 70 }, (_, i) => para(i)).join('\n\n'));
  const r = await library.add({ path: `${DIR}/many.md`, subject: '', grades: [], by: 'T' });
  assert.equal(r.meaning, 'on');
  assert.ok(r.passages > 64, `${r.passages} passages`);
  assert.ok(batches.length >= 2 && batches.every(n => n <= 64), JSON.stringify(batches));
  const { rows } = await DB.db().query("select count(*)::int as n from ai_calls where kind = 'embed' and model = 'fake-embed' and ok");
  assert.ok(rows[0].n >= 2);
});

test('meaning search finds a passage that shares no words with the query', async () => {
  setConfig(ON);
  write(`${DIR}/friction.md`, '# Surfaces\n\nFriction slows a sliding box.\n');
  await library.add({ path: `${DIR}/friction.md`, subject: '', grades: [], by: 'T' });
  setConfig({ provider: '', model: '', price_per_m: { in: null } });
  const keyword = await library.search('rubbing makes things stop', {});
  assert.equal(keyword.results.some(r => r.path === `${DIR}/friction.md`), false, 'keyword search alone');
  setConfig(ON);
  const fused = await library.search('rubbing makes things stop', {});
  assert.equal(fused.results.some(r => r.path === `${DIR}/friction.md`), true, 'with meaning');
});

test('meaning search returns nothing when nothing is close', async () => {
  setConfig(ON);
  const r = await library.search('photosynthesis chlorophyll', { subject: `${RUN}_none` });
  assert.equal(r.results.filter(x => x.path.includes(RUN)).length, 0, JSON.stringify(r.results.map(x => [x.path, x.score])));
});

test('a failing embedder still leaves a keyword index', async () => {
  setConfig(ON);
  failing = true;
  try {
    write(`${DIR}/down.md`, '# Down\n\nA passage about volcanoes erupting lava.\n');
    const r = await library.add({ path: `${DIR}/down.md`, subject: '', grades: [], by: 'T' });
    assert.match(r.meaning, /^failed:/);
    const found = await library.search('volcanoes erupting', {});
    assert.equal(found.results.some(x => x.path === `${DIR}/down.md`), true);
  } finally { failing = false; }
});

test('the local provider needs its address', () => {
  setConfig(ON, [{ provider: 'local', model: 'some-local-model', price_per_m: { in: 0, out: 0 } }]);
  const saved = process.env.LOCAL_AI_URL;
  process.env.LOCAL_AI_URL = '';
  try {
    const step = models.chain()[0];
    assert.equal(step.provider, 'local');
    assert.equal(step.usable, false);
    assert.match(step.why, /LOCAL_AI_URL/);
  } finally { process.env.LOCAL_AI_URL = saved; setConfig(ON); }
});

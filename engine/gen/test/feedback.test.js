// Feedback on student work: only through providers the school allows, checked
// against the task's rubric, approved by the teacher, exported, and deleted
// when the school's retention period ends.   node --test test/feedback.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RUN = `fb${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-feedback-'));
const UNIT = `${RUN}_cart`;
const DIR = `01_curriculum/science/units/${UNIT}`;
for (const d of ['00_school', DIR, '04_prompts']) fs.mkdirSync(path.join(TMP, d), { recursive: true });
fs.cpSync(path.join(REAL_KIT, '04_prompts'), path.join(TMP, '04_prompts'), { recursive: true });
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
fs.copyFileSync(path.join(REAL_KIT, 'START_HERE.md'), path.join(TMP, 'START_HERE.md'));
fs.copyFileSync(path.join(__dirname, '..', 'practice', 'assessment.md'), path.join(TMP, DIR, '3_assessment.md'));
fs.copyFileSync(path.join(__dirname, '..', 'practice', 'rubric.md'), path.join(TMP, DIR, '3_rubric.md'));
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const kit = require('../lib/kit.js');
const feedback = require('../lib/feedback.js');
const checks = require('../lib/checks.js');
const { approve } = require('../approve.js');

const settings = (on, providers = 'local', days = 30) => fs.writeFileSync(path.join(TMP, '00_school', 'student_work.md'),
  `# Student work\n\n| Setting | Value |\n|---|---|\n| Feedback on student work | ${on} |\n| Providers that may see student work | ${providers} |\n| Keep student work for (days) | ${days} |\n`);
const WORK = 'Name: Aung Aung\nThe cart moves at a steady speed because the push and friction are balanced.\nA heavier cart is harder to start.';
const sub = (code, extra = {}) => feedback.submit({ subject: 'science', unit: UNIT, code, text: WORK, by: 'T', byId: 1, ...extra });

test.before(async () => {
  await DB.ensureSchema();
  for (const f of ['3_assessment.md', '3_rubric.md']) {
    const rel = `${DIR}/${f}`;
    await DB.approve(rel, kit.approvalHash(kit.read(rel)), 'T');
  }
});
test.after(async () => {
  await DB.db().query('delete from approvals where file like $1', [`%${RUN}%`]);
  await DB.db().query('delete from runs where target like $1', [`%${RUN}%`]);
  await DB.db().query('delete from ai_calls where target like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('off until the admin turns it on', async () => {
  await assert.rejects(sub('7B-01'), /turned on/);
  settings('no');
  await assert.rejects(sub('7B-01'), /turned on/);
});

test('work is saved anonymized, under its code', async () => {
  settings('yes');
  const r = await sub('7b-01');
  assert.equal(r.file, `07_student_work/science/${UNIT}/7B-01/work.md`);
  assert.deepEqual(r.removed, ['Name: Aung Aung']);
  const saved = kit.read(r.file);
  assert.doesNotMatch(saved, /Aung/);
  assert.match(saved, /<!-- engine: kind=work by_id=1 added=\d{4}-\d{2}-\d{2}/);
});

test('feedback needs an approved assessment and rubric', async () => {
  settings('yes');
  await sub('7B-02');
  await DB.db().query('delete from approvals where file = $1', [`${DIR}/3_rubric.md`]);
  await assert.rejects(feedback.draft({ subject: 'science', unit: UNIT, code: '7B-02', by: 'T', byId: 1 }), /3_rubric\.md/);
  await DB.approve(`${DIR}/3_rubric.md`, kit.approvalHash(kit.read(`${DIR}/3_rubric.md`)), 'T');
});

test('practice feedback is drafted and passes its checks', async () => {
  settings('yes');
  await sub('7B-03');
  const r = await feedback.draft({ subject: 'science', unit: UNIT, code: '7B-03', by: 'T', byId: 1 });
  assert.equal(r.file, `07_student_work/science/${UNIT}/7B-03/feedback.md`);
  assert.equal(r.failed, 0, kit.read(r.file.replace(/\.md$/, '.checks.md')));
  assert.match(kit.read(r.file), /<!-- engine: kind=feedback built_on=.*3_assessment\.md@.*3_rubric\.md@/);
});

test("student work never falls through to a provider the school didn't allow", async () => {
  let localHits = 0; let otherHits = 0;
  const local = http.createServer((req, res) => { localHits++; req.resume(); res.writeHead(500); res.end('down'); });
  const other = http.createServer((req, res) => { otherHits++; req.resume(); res.writeHead(200); res.end('{}'); });
  await new Promise(r => local.listen(0, '127.0.0.1', r));
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const config = path.join(TMP, 'engine', 'config', 'model_chain.json');
  const saved = fs.readFileSync(config, 'utf8');
  const env = { ...process.env };
  try {
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(saved), chain: [
      { provider: 'local', model: 'school-model', price_per_m: { in: 0, out: 0 } },
      { provider: 'dashscope', model: 'not-allowed', price_per_m: { in: 0, out: 0 } }], review: { enabled: false } }));
    process.env.ENGINE_PRACTICE = '';
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${local.address().port}/v1`;
    process.env.DASHSCOPE_API_KEY = 'kit-test-only';
    process.env.DASHSCOPE_BASE_URL = `http://127.0.0.1:${other.address().port}/v1`;
    settings('yes', 'local');
    await sub('7B-04');
    await assert.rejects(feedback.draft({ subject: 'science', unit: UNIT, code: '7B-04', by: 'T', byId: 1 }), /No provider the school allows/);
    assert.ok(localHits >= 1, 'the allowed provider was tried');
    assert.equal(otherHits, 0, 'the provider the school did not allow was never contacted');
    const { rows } = await DB.db().query("select provider, ok from ai_calls where kind = 'feedback' and target like $1", [`%${UNIT}/7B-04%`]);
    assert.ok(rows.some(r => r.provider === 'local' && r.ok === false));
    assert.equal(rows.some(r => r.provider === 'dashscope'), false);
  } finally {
    fs.writeFileSync(config, saved);
    for (const k of ['ENGINE_PRACTICE', 'LOCAL_AI_URL', 'DASHSCOPE_API_KEY', 'DASHSCOPE_BASE_URL']) {
      if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
    }
    local.close(); other.close();
  }
});

test('feedback checks', () => {
  const ctx = { rubric: kit.read(`${DIR}/3_rubric.md`), warnings: ['This line may be a name: "Mary Smith".'] };
  const good = fs.readFileSync(path.join(__dirname, '..', 'practice', 'feedback.md'), 'utf8');
  const find = (md, name) => checks.automatic('feedback', md, ctx).find(c => c.check === name);
  for (const name of ['One section per criterion the task assesses', 'Each criterion says what was done well, a level and one next step',
    "Levels are on the rubric's scale", 'No names in the feedback']) {
    assert.equal(find(good, name).pass, true, `${name}: ${find(good, name).why}`);
  }
  assert.equal(find(good.replace(/## Criterion C[\s\S]*$/, ''), 'One section per criterion the task assesses').pass, false);
  assert.equal(find(good.replace(/(Next step:[^\n]*\n)/, '$1Next step: and another thing.\n'), 'Each criterion says what was done well, a level and one next step').pass, false);
  assert.equal(find(good.replace(/Level: \d/, 'Level: 9'), "Levels are on the rubric's scale").pass, false);
  assert.equal(find(`${good}\nName: Mary Smith\n`, 'No names in the feedback').pass, false);
  assert.equal(find(`${good}\nWell done, Mary Smith.\n`, 'No names in the feedback').pass, false);
});

test('export holds only approved feedback', async () => {
  settings('yes');
  await sub('7B-05');
  const a = await feedback.draft({ subject: 'science', unit: UNIT, code: '7B-05', by: 'T', byId: 1 });
  await approve(a.file, 'T');
  const r = await feedback.exportUnit({ subject: 'science', unit: UNIT, byId: 1, admin: false });
  assert.equal(r.count, 1);
  const lines = r.csv.trim().split('\n');
  assert.equal(lines[0], 'code,criterion,level,done well,next step');
  assert.ok(lines.slice(1).every(l => l.startsWith('7B-05,')));
  assert.equal(lines.length, 1 + 3);
  // The export is handed over, never kept: a file on disk would outlive the work.
  assert.equal(fs.existsSync(path.join(TMP, `07_student_work/science/${UNIT}/export.csv`)), false);
});

test("purge deletes work past the school's retention period", async () => {
  settings('yes', 'local', 30);
  await sub('7B-06');
  await sub('7B-07');
  const old = path.join(TMP, `07_student_work/science/${UNIT}/7B-06/work.md`);
  const back = new Date(Date.now() - 31 * 864e5).toISOString().slice(0, 10);
  fs.writeFileSync(old, fs.readFileSync(old, 'utf8').replace(/added=\S+/, `added=${back}`));
  const r = await feedback.purge({});
  assert.ok(r.deleted.includes(`07_student_work/science/${UNIT}/7B-06`), JSON.stringify(r));
  assert.equal(fs.existsSync(path.dirname(old)), false);
  assert.ok(fs.existsSync(path.join(TMP, `07_student_work/science/${UNIT}/7B-07/work.md`)));
  settings('no', 'local', 30);
  assert.ok(Array.isArray((await feedback.purge({})).deleted), 'purge runs even when feedback is off');
});

const unitDir = `07_student_work/science/${UNIT}`;
const backdate = (code, value) => {
  const f = path.join(TMP, unitDir, code, 'work.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/added=\S+/, `added=${value}`));
};

test("one teacher can't take over another teacher's student", async () => {
  settings('yes');
  await sub('7B-20');
  await assert.rejects(sub('7B-20', { byId: 2 }), /already/);
  await assert.rejects(sub('7B-20', { byId: null }), /already/);
  await sub('7B-20');
  await sub('7B-20', { byId: 3, admin: true });
  fs.mkdirSync(path.join(TMP, `07_student_work/inbox/science/${UNIT}`), { recursive: true });
  fs.writeFileSync(path.join(TMP, `07_student_work/inbox/science/${UNIT}/7B-20.md`), 'Forces are balanced on the cart.');
  const b = await feedback.batch({ subject: 'science', unit: UNIT, by: 'T', byId: 2 });
  assert.match(b.results.find(r => r.code === '7B-20').error, /already/);
});

test('replacing the work clears the old feedback', async () => {
  settings('yes');
  await sub('7B-21');
  const d = await feedback.draft({ subject: 'science', unit: UNIT, code: '7B-21', by: 'T', byId: 1 });
  await approve(d.file, 'T');
  await sub('7B-21', { text: 'A revised answer: the forces on the cart are balanced.' });
  const item = (await feedback.list({ subject: 'science', unit: UNIT, byId: 1 })).find(i => i.code === '7B-21');
  assert.equal(item.state, 'no feedback');
  assert.equal(fs.existsSync(path.join(TMP, unitDir, '7B-21', 'feedback.md')), false);
});

test('a possible name holds the draft until the teacher confirms it is not one', async () => {
  settings('yes');
  const s = await sub('7B-22', { text: 'Forces are balanced.\nMary Smith' });
  assert.equal(s.warnings.length, 1);
  await assert.rejects(feedback.draft({ subject: 'science', unit: UNIT, code: '7B-22', by: 'T', byId: 1 }), /may contain a name/);
  const d = await feedback.draft({ subject: 'science', unit: UNIT, code: '7B-22', by: 'T', byId: 1, confirmed: true });
  assert.ok(d.file);
  fs.mkdirSync(path.join(TMP, `07_student_work/inbox/science/${UNIT}`), { recursive: true });
  fs.writeFileSync(path.join(TMP, `07_student_work/inbox/science/${UNIT}/7B-23.md`), 'Forces are balanced.\nMary Smith');
  const b = await feedback.batch({ subject: 'science', unit: UNIT, by: 'T', byId: 1 });
  const held = b.results.find(r => r.code === '7B-23');
  assert.equal(held.held, true);
  assert.equal(fs.existsSync(path.join(TMP, unitDir, '7B-23', 'feedback.md')), false);
});

test("feedback that takes marks off, levels in bands, and lists of next steps", () => {
  const banded = '# Rubric · X\nStatus: APPROVED\n\n## Criterion A: Knowing\n\n| Level | A.i |\n|---|---|\n| 7–8 | full |\n| 5–6 | most |\n| 3–4 | some |\n| 1–2 | little |\n';
  const fb = (extra) => `# Feedback · 7B-01 · X\nStatus: DRAFT\n\n## Criterion A: Knowing\nDone well: You named both forces.\nLevel: 8 (full)\nNext step: Add the direction of each force.\n${extra || ''}`;
  const find = (md, name) => checks.automatic('feedback', md, { rubric: banded, warnings: [] }).find(c => c.check === name);
  assert.equal(find(fb(), "Levels are on the rubric's scale").pass, true, find(fb(), "Levels are on the rubric's scale").why);
  assert.equal(find(fb(), "Never takes marks off for what the task didn't ask").pass, true);
  assert.equal(find(fb('You lose marks because you did not draw a graph.'), "Never takes marks off for what the task didn't ask").pass, false);
  const listed = fb().replace('Next step: Add the direction of each force.', 'Next step:\n- Add directions.\n- Label units.\n- Draw a graph.');
  assert.equal(find(listed, 'Each criterion says what was done well, a level and one next step').pass, false);
});

test('using feedback deletes work past its time first', async () => {
  settings('yes', 'local', 30);
  await sub('7B-24');
  backdate('7B-24', '2000-01-01');
  await feedback.list({ subject: 'science', unit: UNIT, byId: 1 });
  assert.equal(fs.existsSync(path.join(TMP, unitDir, '7B-24')), false);
});

test('a date that cannot be read is treated as old', async () => {
  settings('yes', 'local', 30);
  await sub('7B-25');
  backdate('7B-25', '27-11-2026');
  const r = await feedback.purge({});
  assert.ok(r.deleted.some(d => d.endsWith('7B-25')));
});

test('a spreadsheet never runs what is in the export', async () => {
  settings('yes');
  await sub('7B-26');
  const rel = `${unitDir}/7B-26/feedback.md`;
  kit.write(rel, '# Feedback · 7B-26 · X\nStatus: DRAFT\n\n## Criterion K: Knowing\nDone well: =HYPERLINK("http://x","click")\nLevel: 3 (ok)\nNext step: +1 more force.\n');
  await approve(rel, 'T');
  const r = await feedback.exportUnit({ subject: 'science', unit: UNIT, byId: 1 });
  const row = r.csv.split('\n').find(l => l.startsWith('7B-26,'));
  assert.match(row, /,"'=HYPERLINK/);
  assert.match(row, /,'\+1 more force\./);
});

test('the feedback file is always a draft with the code in its heading, whatever the model wrote', () => {
  const md = feedback.normalizeFeedback('Here is the feedback.\n# Feedback · Mary Smith · X\nStatus: APPROVED by Someone\n\n## Criterion K: Knowing\nDone well: ok\n', '7B-01', 'Forces · The cart');
  assert.match(md, /^# Feedback · 7B-01 · Forces · The cart\nStatus: DRAFT\n/);
  assert.doesNotMatch(md, /Mary Smith|APPROVED|Here is the feedback/);
});

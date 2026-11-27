// Loading a curriculum: the IB pack for an IB MYP school, the loader for everyone
// else, and a person's check before anything assessed is made.
//   node --test test/curriculum.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-curriculum-'));
for (const d of ['00_school/_templates', '01_curriculum/_template', 'tracks', '04_prompts', 'engine/config']) {
  fs.cpSync(path.join(REAL_KIT, d), path.join(TMP, d), { recursive: true });
}
fs.mkdirSync(path.join(TMP, '02_sources'), { recursive: true });
fs.mkdirSync(path.join(TMP, '05_checks'), { recursive: true });
fs.writeFileSync(path.join(TMP, '02_sources', 'our_framework.md'),
  '# Our framework\n\n## Objectives\n- K Knowing and explaining: K.1, K.2\n- I Investigating: I.1, I.2, I.3\n- C Communicating: C.1, C.2\n');
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const curriculum = require('../curriculum.js');

const RUN = `t${Date.now().toString(36)}`;
const SUBJECT = `chem_${RUN}`;
const read = (rel) => fs.readFileSync(path.join(TMP, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(TMP, rel));
function program(answer) {
  fs.writeFileSync(path.join(TMP, '00_school', 'school_profile.md'),
    `# School profile\n\n| # | Question | Answer |\n|---|---|---|\n| A8 | Program | ${answer} |\n`);
}

test.before(async () => { await DB.ensureSchema(); });
test.after(async () => {
  await DB.db().query("delete from runs where target like $1", [`%${RUN}%`]);
  await DB.db().query("delete from ai_calls where target like $1", [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('pack is only for an IB MYP school', async () => {
  program('IGCSE');
  await assert.rejects(curriculum.pack({ subject: `sci_${RUN}`, group: 'sciences' }), /only for an IB MYP school/);
});

test('pack writes the criteria and the program files', async () => {
  program('IB MYP');
  await assert.rejects(curriculum.pack({ subject: `sci_${RUN}`, group: 'cooking' }), /group/);
  await assert.rejects(curriculum.pack({ subject: '../00_school', group: 'sciences' }), /subject/);
  const r = await curriculum.pack({ subject: `sci_${RUN}`, group: 'sciences' });
  const fw = read(r.framework);
  assert.match(fw, /^\| A \|/m);
  assert.match(fw, /UNVERIFIED/);
  assert.ok(exists('00_school/program.md'));
  assert.ok(exists('05_checks/program_checks.md'));
});

test('load is refused for an IB MYP school', async () => {
  program('IB MYP');
  await assert.rejects(curriculum.load({ subject: SUBJECT, from: '02_sources/our_framework.md' }), /use the IB pack/);
});

test('load drafts an UNVERIFIED framework with sources', async () => {
  program('IGCSE');
  const r = await curriculum.load({ subject: SUBJECT, from: '02_sources/our_framework.md' });
  const fw = read(r.file);
  assert.match(fw, /\*\*Status:\*\* UNVERIFIED/);
  assert.match(fw, /\*\*Source document:\*\* 02_sources\/our_framework\.md/);
  const kit = require('../lib/kit.js');
  for (const t of kit.tables(fw).filter(t => t.headers.some(h => /^code$/i.test(h)))) {
    for (const row of t.rows) {
      const src = Object.entries(row).find(([h]) => /^source/i.test(h));
      assert.ok(src && src[1].trim(), `${Object.values(row)[0]} has no source`);
    }
  }
  assert.ok(exists(`01_curriculum/${SUBJECT}/framework.checks.md`));
  assert.equal(r.failed, 0, read(`01_curriculum/${SUBJECT}/framework.checks.md`));
});

test('verify refuses TODO wording', async () => {
  program('IB MYP');
  await assert.rejects(curriculum.verify({ subject: `sci_${RUN}`, by: 'A Teacher' }), /still TODO/);
});

test('verify marks it VERIFIED with name and date', async () => {
  const r = await curriculum.verify({ subject: SUBJECT, by: 'A Teacher' });
  assert.equal(r.subject, SUBJECT);
  const fw = read(`01_curriculum/${SUBJECT}/framework.md`);
  assert.match(fw, /\*\*Status:\*\* VERIFIED/);
  assert.match(fw, /\*\*Checked by:\*\* A Teacher · \d{4}-\d{2}-\d{2}/);
});

test('loading again resets to UNVERIFIED and keeps the old version', async () => {
  program('IGCSE');
  await curriculum.load({ subject: SUBJECT, from: '02_sources/our_framework.md' });
  assert.match(read(`01_curriculum/${SUBJECT}/framework.md`), /\*\*Status:\*\* UNVERIFIED/);
  const dir = `01_curriculum/${SUBJECT}/.versions`;
  const old = fs.readdirSync(path.join(TMP, dir)).map(f => read(`${dir}/${f}`));
  assert.ok(old.some(t => /\*\*Status:\*\* VERIFIED/.test(t)));
});

test('saving an edit clears the check, whatever the text says', async () => {
  program('IGCSE');
  await curriculum.load({ subject: SUBJECT, from: '02_sources/our_framework.md' });
  await curriculum.verify({ subject: SUBJECT, by: 'A Teacher' });
  const verified = read(`01_curriculum/${SUBJECT}/framework.md`);
  assert.match(verified, /\*\*Status:\*\* VERIFIED/);
  curriculum.saveFramework({ subject: SUBJECT, text: verified.replace(/Describe scientific ideas accurately\./, 'TODO') });
  const saved = read(`01_curriculum/${SUBJECT}/framework.md`);
  assert.match(saved, /\*\*Status:\*\* UNVERIFIED/);
  assert.match(saved, /\*\*Checked by:\*\* not yet/);
  assert.doesNotMatch(saved, /A Teacher/);
});

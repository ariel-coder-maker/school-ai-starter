// The planner export: an approved unit or lesson as exactly the fields the
// school's planner asks for (B6), as CSV and as copy-ready text.
//   node --test test/planner.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const RUN = `pl${Date.now().toString(36)}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-planner-'));
fs.mkdirSync(path.join(TMP, '00_school'), { recursive: true });
fs.copyFileSync(path.join(REAL_KIT, 'examples', 'sample_school', '00_school', 'assessment.md'), path.join(TMP, '00_school', 'assessment.md'));
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const kit = require('../lib/kit.js');
const planner = require('../lib/planner.js');

const PRACTICE = path.join(__dirname, '..', 'practice');
const read = (f) => fs.readFileSync(path.join(PRACTICE, f), 'utf8');

test.after(async () => {
  await DB.db().query('delete from approvals where file like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// A small CSV reader: enough to prove the export survives a spreadsheet.
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

test("the school's fields are read from B6", () => {
  const f = planner.requiredFields();
  assert.equal(f.platform, 'Google Classroom');
  assert.deepEqual(f.unit, ['big ideas', 'inquiry questions', 'what is assessed', 'standards']);
  assert.deepEqual(f.lesson, ['objective', 'inquiry question', 'plan with minutes', 'check for understanding']);
  const saved = kit.read('00_school/assessment.md');
  kit.write('00_school/assessment.md', fs.readFileSync(path.join(REAL_KIT, '00_school', '_templates', 'assessment.md'), 'utf8'));
  try {
    const t = planner.requiredFields();
    assert.deepEqual([t.unit, t.lesson], [[], []]);
  } finally { kit.write('00_school/assessment.md', saved); }
});

test('fields are found under their own heading, or listed as missing', () => {
  const lesson = planner.fieldsFrom(read('lesson.md'), ['plan with minutes', 'inquiry questions', 'homework']);
  assert.equal(lesson[0].from, '## Plan');
  assert.match(lesson[0].text, /\| # \| Section \| Minutes/);
  assert.equal(lesson[1].from, '## Inquiry question');
  assert.match(lesson[1].text, /ferry/);
  assert.deepEqual([lesson[2].text, lesson[2].from], ['', null]);
  const unit = planner.fieldsFrom(read('outline.md'), ['big ideas']);
  assert.equal(unit[0].from, '## Big ideas');
  assert.doesNotMatch(unit[0].text, /As above/);
  // Its own ### heading wins when it says something.
  const own = read('outline.md').replace('### Big ideas\nAs above.', '### Big ideas\nForces change motion.');
  assert.deepEqual(planner.fieldsFrom(own, ['big ideas'])[0], { field: 'big ideas', text: 'Forces change motion.', from: '### Big ideas', close: false });
});

test('only approved work is exported', async () => {
  await DB.ensureSchema();
  const rel = `06_outputs/t/science_${RUN}/L03_lesson.md`;
  kit.write(rel, read('lesson.md'));
  await assert.rejects(planner.exportFile(rel), /approved/);
  await DB.approve(rel, kit.approvalHash(kit.read(rel)), 'T');
  const r = await planner.exportFile(rel);
  assert.equal(r.kind, 'lesson');
  assert.equal(r.platform, 'Google Classroom');
  assert.deepEqual(r.rows.map(x => x.field), ['objective', 'inquiry question', 'plan with minutes', 'check for understanding']);
  assert.deepEqual(r.missing, []);
  assert.match(r.text, /^objective\n\nStudents can explain/);
  kit.write(rel, `${read('lesson.md')}\nAn edit.\n`);
  await assert.rejects(planner.exportFile(rel), /approved/);
  await assert.rejects(planner.exportFile('07_student_work/science/u/7B-41/1_outline.md'), /Student work is never exported/);
  await assert.rejects(planner.exportFile(`06_outputs/t/science_${RUN}/L03_worksheet.md`), /unit outline or a lesson/);
  await assert.rejects(planner.exportFile('00_school/assessment.md'), /not a file the engine works with/);
});

test('the command prints the same text and CSV as the export', async () => {
  const { execFileSync } = require('child_process');
  const rel = `06_outputs/t/science_${RUN}/L03_lesson.md`;
  const md = read('lesson.md');
  kit.write(rel, md);
  await DB.approve(rel, kit.approvalHash(md), 'T');
  const r = await planner.exportFile(rel);
  const run = (...args) => execFileSync(process.execPath, [path.join(__dirname, '..', 'export.js'), rel, ...args], { env: process.env, encoding: 'utf8' });
  assert.equal(run().trim(), r.text.trim());
  assert.equal(run('--csv'), r.csv);
});

test('the CSV survives a spreadsheet', async () => {
  const rel = `06_outputs/t/science_${RUN}/L04_lesson.md`;
  const tricky = '=SUM(A1), "quoted", and\nsecond line';
  const md = read('lesson.md').replace(/## Objective\n[^\n]+/, `## Objective\n${tricky}`);
  kit.write(rel, md);
  await DB.approve(rel, kit.approvalHash(md), 'T');
  const r = await planner.exportFile(rel);
  const rows = parseCsv(r.csv);
  assert.deepEqual(rows[0], ['field', 'value']);
  assert.deepEqual(rows.slice(1).map(x => x[0]), ['objective', 'inquiry question', 'plan with minutes', 'check for understanding']);
  assert.equal(rows[1][1], `'${tricky}`);
  assert.ok(rows.every(x => x.length === 2), 'every row has two cells');
});

// ── from the whole-branch review ────────────────────────────────────────────
test('a field matched by only some of its words is flagged, never quietly half-filled', () => {
  const [part, whole] = planner.fieldsFrom(read('lesson.md'), ['learning objectives and success criteria', 'objective']);
  assert.deepEqual([part.from, part.close], ['## Objective', true]);
  assert.equal(whole.close, false);
  // The model's own sections are never a planner field.
  const [q] = planner.fieldsFrom(read('outline.md'), ['teacher questions']);
  assert.deepEqual([q.text, q.from], ['', null]);
});

test('"See above" and its cousins send the field to its own section', () => {
  for (const say of ['See above.', 'As above (see the table).', 'Same as above.', 'see the section above']) {
    const md = read('outline.md').replace('### Big ideas\nAs above.', `### Big ideas\n${say}`);
    assert.equal(planner.fieldsFrom(md, ['big ideas'])[0].from, '## Big ideas', say);
  }
});

test('the export lists the fields it took from the closest heading', async () => {
  const saved = kit.read('00_school/assessment.md');
  kit.write('00_school/assessment.md', saved.replace('objective, inquiry question', 'learning objectives and success criteria, inquiry question'));
  try {
    const rel = `06_outputs/t/science_${RUN}/L07_lesson.md`;
    kit.write(rel, read('lesson.md'));
    await DB.approve(rel, kit.approvalHash(read('lesson.md')), 'T');
    const r = await planner.exportFile(rel);
    assert.deepEqual(r.close, [{ field: 'learning objectives and success criteria', from: '## Objective' }]);
  } finally { kit.write('00_school/assessment.md', saved); }
});

test('a lesson out of date because its unit changed is not exported', async () => {
  const unit = `01_curriculum/science/units/${RUN}_u/1_outline.md`;
  fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
  const outline = `<!-- engine: kind=outline built_on=- model=practice at=x -->\n${read('outline.md')}`;
  kit.write(unit, outline);
  await DB.approve(unit, kit.approvalHash(outline), 'T');
  const hash = (await DB.approvalOf(unit)).content_hash;
  const rel = `06_outputs/t/science_${RUN}_u/L03_lesson.md`;
  const lesson = `<!-- engine: kind=lesson built_on=${unit}@${hash.slice(0, 12)} model=practice at=x -->\n${read('lesson.md')}`;
  kit.write(rel, lesson);
  await DB.approve(rel, kit.approvalHash(lesson), 'T');
  assert.equal((await planner.exportFile(rel)).kind, 'lesson');
  const changed = `${outline}\nA change.\n`;
  kit.write(unit, changed);
  await DB.approve(unit, kit.approvalHash(changed), 'T');
  await assert.rejects(planner.exportFile(rel), /out of date/);
});

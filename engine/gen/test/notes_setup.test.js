// Teacher notes follow the lesson; the practical set-up sheet lists real
// materials, says when to prepare and what to do for safety, and only exists
// for a lesson with a practical.   node --test test/notes_setup.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUN = `ns${Date.now().toString(36)}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-notes-'));
fs.mkdirSync(path.join(TMP, '00_school'), { recursive: true });
fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
fs.writeFileSync(path.join(TMP, '00_school', 'school_profile.md'), '# School profile\n\n| # | Question | Answer |\n|---|---|---|\n| A8 | Program | our own |\n');
fs.mkdirSync(path.join(TMP, '03_resources'), { recursive: true });
fs.copyFileSync(path.join(__dirname, '..', '..', '..', 'examples', 'sample_school', '03_resources', 'materials.md'), path.join(TMP, '03_resources', 'materials.md'));
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const kit = require('../lib/kit.js');
const checks = require('../lib/checks.js');
const step = require('../step.js');

const PRACTICE = path.join(__dirname, '..', 'practice');
const read = (f) => fs.readFileSync(path.join(PRACTICE, f), 'utf8');
const LESSON = read('lesson.md');
const find = (kind, md, name, extra = {}) => checks.automatic(kind, md, { lesson: LESSON, ...extra }).find(c => c.check === name);

test.after(async () => {
  await DB.db().query('delete from approvals where file like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('teacher notes follow the lesson plan', () => {
  const notes = read('notes.md');
  for (const name of ['Has every part of the teacher notes', 'One row for each section of the lesson, with the same minutes']) {
    const c = find('notes', notes, name);
    assert.equal(c.pass, true, `${name}: ${c.why}`);
  }
  const lessRows = notes.replace(/^\| 8 \|.*\n/m, '');
  assert.equal(find('notes', lessRows, 'One row for each section of the lesson, with the same minutes').pass, false);
  const minutes = notes.replace('| 6 | Toy cars | 14 |', '| 6 | Toy cars | 20 |');
  assert.equal(find('notes', minutes, 'One row for each section of the lesson, with the same minutes').pass, false);
  const noQuestions = notes.replace(/## Questions students may ask[\s\S]*?(?=## If time)/, '');
  assert.equal(find('notes', noQuestions, 'Has every part of the teacher notes').pass, false);
});

test('set-up sheet checks', () => {
  const setup = read('setup.md');
  const names = ['Has every part of the set-up sheet', 'Every material has a quantity, and comes from 03_resources/ or is marked ORDER',
    'Says what to do for safety and first aid', 'Says when to prepare it'];
  for (const name of names) {
    const c = find('setup', setup, name);
    assert.equal(c.pass, true, `${name}: ${c.why}`);
  }
  assert.equal(find('setup', setup.replace('| Toy cars | 6 |', '| Toy cars |  |'), names[1]).pass, false);
  assert.equal(find('setup', setup.replace('| 1 roll | 03_resources/materials.md |', '| 1 roll | the shop |'), names[1]).pass, false);
  assert.equal(find('setup', setup.replace(/## Safety and first aid\n[^\n]+\n?/, '## Safety and first aid\n'), names[2]).pass, false);
  assert.equal(find('setup', setup.replace(/^Prepare by:[^\n]*\n/m, ''), names[3]).pass, false);
});

test('the new steps are lesson steps', () => {
  for (const k of ['notes', 'setup']) {
    assert.equal(step.SPECS[k].lessonLevel, true, k);
    assert.deepEqual(step.SPECS[k].needs, ['lesson'], k);
  }
  const p = step.unitPaths({ subject: 'science', unit: 'u1', lesson: 3, teacher: 't' });
  assert.match(p.notes, /L03_notes\.md$/);
  assert.match(p.setup, /L03_setup\.md$/);
});

test('a lesson without a practical gets no set-up sheet', async () => {
  assert.equal(step.hasPractical(LESSON), true);
  const none = LESSON.replace(/## Equipment and set-up\n[^\n]+/, '## Equipment and set-up\nNone.');
  assert.equal(step.hasPractical(none), false);
  assert.equal(step.hasPractical(LESSON.replace(/## Equipment and set-up\n[^\n]+/, '## Equipment and set-up\nNone')), false);
  await DB.ensureSchema();
  const unit = `${RUN}_u`;
  const p = step.unitPaths({ subject: 'science', unit, lesson: 3, teacher: 't' });
  kit.write(p.lesson, none);
  await DB.approve(p.lesson, kit.approvalHash(none), 'T');
  await assert.rejects(step.build('setup', { subject: 'science', unit, lesson: 3, teacher: 't' }), /no practical/);
});

// ── from the whole-branch review ────────────────────────────────────────────
test('the usual ways of saying "no practical" all mean no practical', () => {
  const eq = (body, heading = '## Equipment and set-up') => step.hasPractical(LESSON.replace(/## Equipment and set-up\n[^\n]+/, `${heading}\n${body}`));
  for (const body of ['None needed.', 'None required.', 'No equipment.', 'N/A', 'n/a', 'None: worksheet only.', 'Nothing beyond the worksheet.', 'No practical this lesson.']) {
    assert.equal(eq(body), false, body);
  }
  assert.equal(eq('6 toy cars and masking tape', '## Equipment and setup'), true, 'a heading without the hyphen still counts');
  assert.equal(eq('Notebooks and 6 toy cars'), true, 'a word that only starts with "no" is not "no"');
});

test('a material must really be in the 03_resources/ file it names', () => {
  const setup = read('setup.md');
  const NAME = 'Every material has a quantity, and comes from 03_resources/ or is marked ORDER';
  const row = (r) => find('setup', setup.replace('| Masking tape | 1 roll | 03_resources/materials.md |', r), NAME);
  assert.equal(row('| Bunsen burners | 6 | 03_resources/lab_store.md |').pass, false, 'a file that does not exist');
  assert.match(row('| Bunsen burners | 6 | 03_resources/lab_store.md |').why, /Bunsen burners/);
  assert.equal(row('| Bunsen burners | 6 | 03_resources/materials.md |').pass, false, 'an item the file does not list');
  assert.equal(row('| Masking tape | 1 roll | ORDER (by 5 Dec) |').pass, true, 'ORDER with a note');
  assert.equal(row('| Masking tape | 1 roll | 03_resources/materials.md (shelf 2) |').pass, true, 'a file with a note');
});

test('safety and every part must say something', () => {
  const setup = read('setup.md');
  assert.equal(find('setup', setup.replace(/## Safety and first aid\n[^\n]+/, '## Safety and first aid\nNone.'), 'Says what to do for safety and first aid').pass, false);
  const notes = read('notes.md');
  const empty = notes.replace(/## Before the lesson\n[^\n]+\n/, '## Before the lesson\n\n');
  assert.equal(find('notes', empty, 'Has every part of the teacher notes').pass, false);
  assert.match(find('notes', empty, 'Has every part of the teacher notes').why, /Before the lesson/);
});

test('notes are compared with the lesson by number, whatever the column says', () => {
  const NAME = 'One row for each section of the lesson, with the same minutes';
  const notes = read('notes.md');
  const lessonTaught = LESSON.replace('| # | Section | Minutes |', '| # | Section | Minutes (taught) |');
  assert.equal(find('notes', notes, NAME, { lesson: lessonTaught }).pass, true, 'a lesson header with more words');
  assert.equal(find('notes', notes.replace('| 1 | Ferry photo | 4 |', '| 1 | Ferry photo | 4 min |'), NAME).pass, true, '"4 min" is 4');
  assert.match(find('notes', notes, NAME, { lesson: '# A lesson\n\nNo table.\n' }).why, /no Plan table/);
});

// ── From the real-model run ────────────────────────────────────────────────
test('a material may name its 03_resources/ file without the folder', () => {
  const NAME = 'Every material has a quantity, and comes from 03_resources/ or is marked ORDER';
  const setup = read('setup.md').replace(/\| 03_resources\/materials\.md \|/g, '| materials.md |');
  assert.equal(find('setup', setup, NAME).pass, true, find('setup', setup, NAME).why);
  assert.equal(find('setup', setup.replace('| Toy cars | 6 | materials.md |', '| Toy cars | 6 | lab_store.md |'), NAME).pass, false, 'a file that is not there');
});

test('the AI review is told what kind of document it reads, and to leave out rules about other documents', async () => {
  let sent = null;
  const fake = async (req) => { sent = req; return { text: '[]', cost: 0, model: 'fake' }; };
  await checks.review('notes', '# Notes\n', 'x/L03_notes.md', fake, { enabled: true });
  assert.match(sent.system, /teacher notes/i, 'names the kind in words');
  assert.match(sent.system, /never fail this document for something that belongs in another/i);
  assert.match(sent.system, /rubric|worksheet/i, 'gives an example of another document');
  for (const kind of Object.keys(checks.REVIEW_KINDS)) assert.ok(checks.REVIEW_KINDS[kind].length > 10, kind);
  for (const kind of checks.KNOWN_KINDS.filter(k => !['framework', 'feedback'].includes(k))) assert.ok(checks.REVIEW_KINDS[kind], `a description for ${kind}`);
});

test("a rule the review finds not about this document is shown, never silently dropped or counted", async () => {
  let sent = null;
  const fake = async (req) => { sent = req; return { text: JSON.stringify([
    { check: 'Every practical has safety notes', pass: null, why: 'about the set-up sheet' },
    { check: 'No student names', pass: true, why: '' },
  ]), cost: 0, model: 'fake' }; };
  const r = await checks.review('lesson', '# Lesson\n', 'x/L03_lesson.md', fake, { enabled: true });
  const na = r.find(c => /safety notes/.test(c.check));
  assert.equal(na.na, true);
  assert.equal(na.pass, true, 'not counted as a failure');
  assert.match(sent.system, /"pass": null/);
  assert.match(sent.system, /privacy|student names/i);
  assert.match(sent.system, /always apply/i);
  assert.match(step.reportMd('x/L03_lesson.md', { model: 'fake' }, r, 0), /\| n\/a \| Every practical has safety notes/);
});

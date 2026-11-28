// Student work: off until the school turns it on, codes not names, and names
// taken out of the work.   node --test test/student_work.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-sw-'));
fs.mkdirSync(path.join(TMP, '00_school'), { recursive: true });
process.env.KIT_DIR = TMP;
const sw = require('../lib/student_work.js');

const FILE = path.join(TMP, '00_school', 'student_work.md');
const write = (on, providers, days) => fs.writeFileSync(FILE,
  `# Student work\n\n| Setting | Value |\n|---|---|\n| Feedback on student work | ${on} |\n`
  + `| Providers that may see student work | ${providers} |\n| Keep student work for (days) | ${days} |\n`);

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('off unless the school turned it on', () => {
  const s = sw.settings();
  assert.equal(s.enabled, false);
  assert.deepEqual(s.providers, []);
  assert.equal(s.retentionDays, 30);
  assert.match(s.why, /00_school\/student_work\.md/);
  write('TODO: yes or no', 'TODO', 30);
  assert.equal(sw.settings().enabled, false);
});

test("the school's choices are read", () => {
  write('yes', 'local, gemini', 14);
  const s = sw.settings();
  assert.equal(s.enabled, true);
  assert.deepEqual(s.providers, ['local', 'gemini']);
  assert.equal(s.retentionDays, 14);
  write('Yes', '', 30);
  assert.equal(sw.settings().enabled, true);
  assert.deepEqual(sw.settings().providers, []);
});

test('a student code is a code', () => {
  assert.equal(sw.checkCode('7b-04'), '7B-04');
  assert.equal(sw.checkCode(' 10A-12 '), '10A-12');
  for (const bad of ['Mary', '../x', '7B 04', '', '7B-04-extra', 'a'.repeat(20) + '-1']) {
    assert.throws(() => sw.checkCode(bad), /looks like 7B-04/, bad);
  }
});

test('names are removed or flagged', () => {
  const a = sw.anonymize('Name: Aung Aung\nForces are pushes and pulls.');
  assert.equal(a.text, 'Forces are pushes and pulls.');
  assert.deepEqual(a.removed, ['Name: Aung Aung']);
  for (const lead of ['Student: X Y', 'by: Someone']) {
    assert.equal(sw.anonymize(`${lead}\nWork.`).removed.length, 1, lead);
  }
  const b = sw.anonymize('Forces are pushes and pulls.\nMary Smith');
  assert.match(b.text, /Mary Smith/);
  assert.equal(b.warnings.length, 1);
  assert.equal(sw.anonymize('Hello, my name is Ko and I like forces.').warnings.length, 1);
  assert.equal(sw.anonymize('Balanced forces cancel out.\nThe cart stops.').warnings.length, 0);
});

test('the template asks, and is off by default', () => {
  fs.copyFileSync(path.join(REAL_KIT, '00_school', '_templates', 'student_work.md'), FILE);
  const s = sw.settings();
  assert.equal(s.enabled, false);
  assert.equal(s.retentionDays, 30);
});

test("a retention period that can't be read turns feedback off, and never keeps work longer", () => {
  write('yes', 'local', 'two weeks');
  let s = sw.settings();
  assert.equal(s.enabled, false);
  assert.match(s.why, /whole number of days/);
  assert.equal(s.retentionDays, 1);
  write('yes', 'local', '0');
  s = sw.settings();
  assert.equal(s.enabled, false);
  assert.match(s.why, /at least 1/);
  write('yes', 'local', '14 days');
  assert.equal(sw.settings().retentionDays, 14);
  assert.equal(sw.settings().enabled, true);
  write('yes', 'local', '');
  assert.equal(sw.settings().retentionDays, 30);
});

test('names in the shapes teachers\' files really have', () => {
  for (const line of ['Student Name: Mary Smith', 'Full name: Mary Smith', 'Names: Mary', '**Name:** Mary Smith', 'Name - Mary Smith',
    '| Name | Mary Smith |', '- Name: Mary Smith', 'Student’s name: Mary']) {
    const a = sw.anonymize(`${line}\nForces are pushes.`);
    assert.deepEqual(a.removed, [line], line);
    assert.equal(a.text, 'Forces are pushes.', line);
  }
  for (const line of ['by Mary Smith', 'Written by Mary Smith', 'Mary Smith, 7B', 'MARY SMITH', 'Mary-Jane Smith', '- Mary Smith', 'Aung Kyaw Moe Thu']) {
    assert.equal(sw.anonymize(`Forces are pushes.\n${line}`).warnings.length, 1, line);
  }
  for (const line of ['From: the data, the cart slows down.', '# Results Table', 'Balanced forces cancel out.', 'Results:', 'Name the forces on the cart.']) {
    const a = sw.anonymize(line);
    assert.deepEqual([a.removed.length, a.warnings.length], [0, 0], line);
  }
});

test("a code needs a digit, so a name can't be one", () => {
  for (const bad of ['Aung-Kyaw', 'Mary-Smith', 'AB-CD']) assert.throws(() => sw.checkCode(bad), /looks like 7B-04/, bad);
  assert.equal(sw.checkCode('g7-12'), 'G7-12');
  assert.equal(sw.checkCode('7B-ab'), '7B-AB');
});

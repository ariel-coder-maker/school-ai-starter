// Checking a file is one piece of logic, used by the command, the teacher page
// and n8n.   node --test test/checkfile.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-checkfile-'));
for (const d of ['00_school', '01_curriculum', '03_resources']) {
  fs.cpSync(path.join(REAL_KIT, 'examples', 'sample_school', d), path.join(TMP, d), { recursive: true });
}
process.env.KIT_DIR = TMP;

const kit = require('../lib/kit.js');
const checkfile = require('../lib/checkfile.js');
const { Refused } = require('../step.js');

const PRACTICE = path.join(__dirname, '..', 'practice');
const LESSON = '06_outputs/t/science_u/L03_lesson.md';
kit.write(LESSON, fs.readFileSync(path.join(PRACTICE, 'lesson.md'), 'utf8'));
kit.write(LESSON.replace('_lesson', '_notes'), fs.readFileSync(path.join(PRACTICE, 'notes.md'), 'utf8'));

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const lines = (out) => out.split('\n').filter(l => /^\s+(pass|FAIL)\s/.test(l)).map(l => l.trim());
const cmd = (rel) => {
  try { return execFileSync(process.execPath, [path.join(__dirname, '..', 'check.js'), rel], { env: process.env, encoding: 'utf8' }); }
  catch (e) { return String(e.stdout); } // exit 2 when a check fails
};

test('the command and the library give the same checks', () => {
  for (const rel of [LESSON, LESSON.replace('_lesson', '_notes')]) {
    const r = checkfile.checkFile(rel);
    assert.ok(r.checks.length > 3, rel);
    assert.deepEqual(lines(cmd(rel)), r.checks.map(c => `${c.pass ? 'pass' : 'FAIL'}  ${c.check}${c.pass ? '' : `: ${c.why}`}`.trim()), rel);
    assert.equal(r.failed, r.checks.filter(c => !c.pass).length);
  }
  assert.equal(checkfile.checkFile(LESSON).subject, 'science');
  assert.equal(checkfile.checkFile(LESSON.replace('_lesson', '_notes')).kind, 'notes');
});

test('a file of no known kind is refused plainly', () => {
  kit.write('06_outputs/t/odd.md', '# Odd\n');
  assert.throws(() => checkfile.checkFile('06_outputs/t/odd.md'), (e) => e instanceof Refused && /Say what kind of file this is/.test(e.message));
  assert.throws(() => checkfile.checkFile('06_outputs/t/none.md'), (e) => e instanceof Refused && /Can't read/.test(e.message));
  assert.equal(checkfile.checkFile('06_outputs/t/odd.md', { kind: 'notes' }).kind, 'notes');
});

test('a kind the checks do not know is refused, never "every check passed"', () => {
  assert.throws(() => checkfile.checkFile(LESSON, { kind: 'poem' }), (e) => e instanceof Refused && /isn't a kind of file the checks know/.test(e.message));
});

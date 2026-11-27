// The program switch (A8) and the IB pack's content.   node --test test/programs.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-programs-'));
fs.mkdirSync(path.join(TMP, '00_school'), { recursive: true });
fs.mkdirSync(path.join(TMP, '05_checks'), { recursive: true });
process.env.KIT_DIR = TMP;
const kit = require('../lib/kit.js');
const programs = require('../lib/programs.js');

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const profile = (answer) => fs.writeFileSync(path.join(TMP, '00_school', 'school_profile.md'),
  `# School profile\n\n| # | Question | Answer |\n|---|---|---|\n| A7 | School, city, country | Example |\n`
  + `| A8 | Program and track (IB MYP / general: name it) | ${answer} |\n`);

test('program() is ib-myp only for MYP', () => {
  const cases = {
    'IB MYP': 'ib-myp',
    'International Baccalaureate Middle Years Programme': 'ib-myp',
    'IB DP': 'general',
    'IB PYP': 'general',
    'IGCSE': 'general',
    'Our own framework (not IB)': 'general',
    'Not MYP: national curriculum': 'general',
    'Saskatchewan curriculum, middle years': 'general',
    'MYP-inspired own framework': 'general',
    'Middle Years Programme': 'ib-myp',
    'IB MYP candidate school, not yet authorized by the IB': 'ib-myp',
    'TODO': null,
    '': null,
  };
  for (const [answer, want] of Object.entries(cases)) {
    profile(answer);
    assert.equal(kit.program(), want, answer);
  }
  fs.rmSync(path.join(TMP, '00_school', 'school_profile.md'));
  assert.equal(kit.program(), null, 'no file');
});

test('checksText adds the program\'s checks', () => {
  profile('IB MYP');
  fs.writeFileSync(path.join(TMP, '05_checks', 'checks.md'), '# Our checks\n- one\n');
  fs.writeFileSync(path.join(TMP, '05_checks', 'program_checks.md'), '# Program checks\n- two\n');
  const t = kit.checksText();
  assert.ok(t.indexOf('# Our checks') >= 0 && t.indexOf('# Program checks') > t.indexOf('# Our checks'));
  fs.rmSync(path.join(TMP, '05_checks', 'program_checks.md'));
  assert.equal(kit.checksText().includes('# Program checks'), false);
});

// The IB pack's own files, as pack copies them.
const IB_PROGRAM = fs.readFileSync(path.join(REAL_KIT, 'tracks', 'ib', 'program.md'), 'utf8');
const IB_CHECKS = fs.readFileSync(path.join(REAL_KIT, 'tracks', 'ib', 'checks.md'), 'utf8');

test('IB pack files left behind are ignored once the school is not IB MYP', () => {
  fs.writeFileSync(path.join(TMP, '00_school', 'program.md'), IB_PROGRAM);
  fs.writeFileSync(path.join(TMP, '05_checks', 'checks.md'), '# Our checks\n- one\n');
  fs.writeFileSync(path.join(TMP, '05_checks', 'program_checks.md'), IB_CHECKS);
  profile('IB MYP');
  assert.ok(kit.checksText().includes('key concept'));
  assert.ok(kit.school().some(f => f.name === 'program.md'));
  assert.match(kit.ownText(), /statement of inquiry/i);
  profile('IGCSE');
  assert.equal(kit.checksText().includes('key concept'), false, 'checks');
  assert.equal(kit.school().some(f => f.name === 'program.md'), false, 'school files');
  assert.doesNotMatch(kit.ownText(), /statement of inquiry|key concept/i, 'own words');
  // A general school's own program.md is still its own.
  fs.writeFileSync(path.join(TMP, '00_school', 'program.md'), '# Program\n\n## What every unit must have\n- big ideas\n');
  assert.ok(kit.school().some(f => f.name === 'program.md'));
  for (const f of ['00_school/program.md', '05_checks/program_checks.md']) fs.rmSync(path.join(TMP, f));
});

test("a framework counts as the school's own words only once a person has checked it", () => {
  profile('IGCSE');
  fs.mkdirSync(path.join(TMP, '01_curriculum', 'chem'), { recursive: true });
  const fw = (status) => fs.writeFileSync(path.join(TMP, '01_curriculum', 'chem', 'framework.md'),
    `# Framework\n\n**Status:** ${status}\n\n| Code | Name | Source |\n|---|---|---|\n| A | Approaches to learning (ATL) | p1 |\n`);
  fw('UNVERIFIED');
  assert.doesNotMatch(kit.ownText('chem'), /ATL/);
  fw('VERIFIED');
  assert.match(kit.ownText('chem'), /ATL/);
});

test("the pack's lists are complete", () => {
  assert.equal(programs.KEY_CONCEPTS.length, 16);
  assert.equal(programs.GLOBAL_CONTEXTS.length, 6);
  const files = fs.readdirSync(path.join(REAL_KIT, 'tracks', 'ib', 'criteria'))
    .filter(f => f.endsWith('.md') && f !== 'README.md').map(f => f.replace(/\.md$/, '')).sort();
  assert.deepEqual([...programs.PACK_GROUPS].sort(), files);
  assert.ok(programs.IB_ONLY_TERMS.every(t => t instanceof RegExp));
});

test('tracks/ib/program.md holds no strand wording', () => {
  const md = fs.readFileSync(path.join(REAL_KIT, 'tracks', 'ib', 'program.md'), 'utf8');
  const bad = md.split('\n').filter(l => /^\|\s*[A-D]\.(i|ii|iii|iv|v)\s*\|\s*[^|T\s]/.test(l));
  assert.deepEqual(bad, []);
  for (const c of programs.KEY_CONCEPTS) assert.ok(md.toLowerCase().includes(c), c);
  for (const g of programs.GLOBAL_CONTEXTS) assert.ok(md.toLowerCase().includes(g), g);
});

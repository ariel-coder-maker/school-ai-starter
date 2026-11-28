// Generated work may quote only passages the library gave it, cited by file
// and page.   node --test test/citations.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUN = `cit${Date.now().toString(36)}`;
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-cite-'));
fs.mkdirSync(path.join(TMP, '01_curriculum', RUN), { recursive: true });
fs.mkdirSync(path.join(TMP, '01_curriculum', `${RUN}_empty`), { recursive: true });
fs.mkdirSync(path.join(TMP, '02_sources', RUN), { recursive: true });
fs.copyFileSync(path.join(REAL_KIT, 'examples', 'sample_school', '02_sources', 'science', 'forces_reader.pdf'),
  path.join(TMP, '02_sources', RUN, 'forces_reader.pdf'));
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const library = require('../lib/library.js');
const checks = require('../lib/checks.js');
const { libraryContext, LIBRARY_KINDS } = require('../step.js');

const NAME = 'Quotes only sources the library gave it';
const fw = { status: 'VERIFIED', codes: new Set(), strands: [] };
const ctx = (library) => ({ subject: 'nosuchsubject', fw, cal: {}, program: 'general', ownText: '', library });
const find = (list) => list.find(c => c.check === NAME);
const lesson = (cite) => `# Lesson 1 · Forces\nStatus: DRAFT\n\nThe ferry keeps a steady speed ${cite}.\n`;

test.before(async () => { await DB.ensureSchema(); });
test.after(async () => {
  await DB.db().query('delete from library_files where path like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('citations are read in order and normalized', () => {
  assert.deepEqual(checks.citations('see [science/a.pdf, p. 2] and [science/b.docx,part 1]; not [Figure 2] or [a, p. 3]'),
    ['science/a.pdf, p. 2', 'science/b.docx, part 1']);
  assert.deepEqual(checks.citations('<!-- [science/x.pdf, p. 9] -->none here'), []);
});

test('a citation the library gave passes', () => {
  assert.equal(find(checks.automatic('lesson', lesson('[science/a.pdf, p. 2]'), ctx([{ cite: 'science/a.pdf, p. 2' }]))).pass, true);
});

test("a file it wasn't given fails", () => {
  const c = find(checks.automatic('lesson', lesson('[science/nope.pdf, p. 1]'), ctx([{ cite: 'science/a.pdf, p. 2' }])));
  assert.equal(c.pass, false);
  assert.match(c.why, /science\/nope\.pdf, p\. 1/);
});

test('the right file on the wrong page fails', () => {
  assert.equal(find(checks.automatic('lesson', lesson('[science/a.pdf, p. 3]'), ctx([{ cite: 'science/a.pdf, p. 2' }]))).pass, false);
});

test('with nothing given, any citation fails', () => {
  assert.equal(find(checks.automatic('worksheet', lesson('[science/a.pdf, p. 2]'), ctx([]))).pass, false);
  assert.equal(find(checks.automatic('worksheet', lesson('with no citation'), ctx([]))).pass, true);
});

test('run alone, the check is left out', () => {
  assert.equal(find(checks.automatic('lesson', lesson('[science/a.pdf, p. 2]'), ctx(null))), undefined);
});

test('every practice fixture passes with what the practice test gives it', () => {
  const dir = path.join(__dirname, '..', 'practice');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const kind = f.replace(/\.md$/, '');
    const given = kind === 'lesson' ? [{ cite: 'science/forces_reader.pdf, p. 2' }] : [];
    const c = find(checks.automatic(kind, fs.readFileSync(path.join(dir, f), 'utf8'), ctx(given)));
    assert.equal(c.pass, true, `${f}: ${c.why}`);
  }
  assert.deepEqual(checks.citations(fs.readFileSync(path.join(dir, 'lesson.md'), 'utf8')), ['science/forces_reader.pdf, p. 2']);
});

test('libraryContext gives the passages and their citations', async () => {
  assert.deepEqual(LIBRARY_KINDS, ['outline', 'sequence', 'assessment', 'lesson', 'worksheet', 'slides']);
  await library.add({ path: `02_sources/${RUN}/forces_reader.pdf`, subject: RUN, grades: [], by: 'T' });
  const r = await libraryContext({ subject: RUN, grade: 'Grade 7', topic: 'balanced forces ferry' });
  assert.match(r.text, new RegExp(`\\[${RUN}/forces_reader\\.pdf, p\\. 2\\]`));
  assert.ok(r.given.some(g => g.cite === `${RUN}/forces_reader.pdf, p. 2`));
  // A real model joined two pages into "pp. 2–3", which no check can accept.
  assert.match(r.text, /one page per citation/i);
  assert.match(r.text, /never a range/i);
  const none = await libraryContext({ subject: `${RUN}_empty`, grade: 'Grade 7', topic: 'zzqxw qqvwz' });
  assert.match(none.text, /The library has nothing on this topic\. Quote no source\./);
  assert.deepEqual(none.given, []);
});

test('any page reference in square brackets must be one the library gave', () => {
  const given = [{ cite: 'science/a.pdf, p. 2' }, { cite: 'science/b.pdf, p. 3' }];
  for (const bad of ['[Pearson Science 7, p. 45]', '[science/a.pdf, pp. 2-3]', '[science/a.pdf, page 2]',
    '(science/fake.pdf, p. 4)', '[science/a.pdf p. 2]']) {
    assert.equal(find(checks.automatic('lesson', lesson(bad), ctx(given))).pass, false, bad);
  }
  for (const good of ['[02_sources/science/a.pdf, p. 2]', '[science/a.pdf, p. 2; science/b.pdf, p. 3]', 'see the worksheet (part 2 of the task)']) {
    const c = find(checks.automatic('lesson', lesson(good), ctx(given)));
    assert.equal(c.pass, true, `${good}: ${c.why}`);
  }
});

test('a topic the library has nothing on gets nothing, not passages full of "the" and "and"', async () => {
  fs.copyFileSync(path.join(TMP, '02_sources', RUN, 'forces_reader.pdf'), path.join(TMP, '02_sources', RUN, 'untagged_reader.pdf'));
  await library.add({ path: `02_sources/${RUN}/untagged_reader.pdf`, subject: '', grades: [], by: 'T' });
  const none = await libraryContext({ subject: `${RUN}_empty`, grade: 'Grade 7', topic: 'Ratio and proportion' });
  assert.equal(none.given.some(g => g.cite.startsWith(`${RUN}/`)), false, JSON.stringify(none.given));
  const some = await libraryContext({ subject: `${RUN}_empty`, grade: 'Grade 7', topic: 'Forces and motion' });
  assert.ok(some.given.some(g => g.cite.startsWith(`${RUN}/untagged_reader.pdf`)));
});

test("a lesson searches its own row of the sequence, and may cite what approved steps cited", () => {
  const { lessonFocus, givenWith } = require('../step.js');
  const seq = '# Seq\nStatus: APPROVED\n\n| Lesson | Week | Title | Kind |\n|---|---|---|---|\n| 1 | 1 | Pushes and pulls | concept |\n| 3 | 2 | Friction on ramps | practice |\n';
  assert.match(lessonFocus(seq, 3), /Friction on ramps/);
  assert.equal(lessonFocus(seq, 9), '');
  const given = givenWith([{ cite: 'science/a.pdf, p. 2' }], [{ md: 'Outline quoting [science/c.pdf, p. 7].' }]);
  assert.deepEqual(given.map(g => g.cite).sort(), ['science/a.pdf, p. 2', 'science/c.pdf, p. 7']);
});

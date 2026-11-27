// The classroom library: sources read into passages with their page, and
// searched with no extra key.   node --test test/library.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUN = `lib${Date.now().toString(36)}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-library-'));
const DIR = `02_sources/${RUN}`;
fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
fs.mkdirSync(path.join(TMP, DIR), { recursive: true });
for (const f of ['sample_guide.pdf', 'sample_notes.docx']) {
  fs.copyFileSync(path.join(__dirname, 'fixtures', f), path.join(TMP, DIR, f));
}
process.env.KIT_DIR = TMP;
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const library = require('../lib/library.js');

const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(TMP, rel)), { recursive: true }); fs.writeFileSync(path.join(TMP, rel), text); };
const mine = async () => (await library.list()).filter(f => f.path.includes(RUN));
const hitsIn = (r, p) => r.results.filter(x => x.path === p);

test.before(async () => { await DB.ensureSchema(); });
test.after(async () => {
  await DB.db().query('delete from library_files where path like $1', [`%${RUN}%`]);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('passages stay on their page and under 1,200 characters', () => {
  const para = 'Forces push and pull. '.repeat(30);
  const pages = [{ n: 1, text: `${para}\n\n${para}\n\n${para}` }, { n: 2, text: 'Short page.' }];
  const ps = library.passagesOf(pages, true);
  assert.ok(ps.every(p => p.text.length <= 1200));
  assert.ok(ps.filter(p => p.page === 1).length >= 2);
  assert.deepEqual(ps.filter(p => p.page === 2).map(p => p.label), ['p. 2']);
  assert.deepEqual(library.passagesOf([{ n: 3, text: 'A part.' }], false).map(p => [p.page, p.part, p.label]), [[null, 3, 'part 3']]);
});

test('adding a PDF makes passages with page numbers', async () => {
  const r = await library.add({ path: `${DIR}/sample_guide.pdf`, subject: 'science', grades: ['Grade 7'], by: 'T', byId: null });
  assert.equal(r.pages, 3);
  assert.equal(r.meaning, 'off');
  const hits = hitsIn(await library.search('assessment objectives', { subject: 'science' }), `${DIR}/sample_guide.pdf`);
  assert.equal(hits[0].label, 'p. 2');
});

test('a Word file is cited by page', async () => {
  await library.add({ path: `${DIR}/sample_notes.docx`, subject: 'science', grades: [], by: 'T' });
  const hits = hitsIn(await library.search('balanced forces cancel out', { subject: 'science' }), `${DIR}/sample_notes.docx`);
  assert.equal(hits[0].label, 'p. 2');
});

test('adding a changed file replaces its passages', async () => {
  const rel = `${DIR}/notes.md`;
  write(rel, '# Notes\n\nThe old wording talks about zebras crossing rivers in the dry season.\n');
  await library.add({ path: rel, subject: 'science', grades: [], by: 'T' });
  assert.equal(hitsIn(await library.search('zebras crossing', {}), rel).length, 1);
  write(rel, '# Notes\n\nThe new wording talks about pulleys lifting heavy loads on a building site.\n');
  await library.add({ path: rel, subject: 'science', grades: [], by: 'T' });
  assert.equal(hitsIn(await library.search('zebras crossing', {}), rel).length, 0);
  assert.equal(hitsIn(await library.search('pulleys lifting', {}), rel).length, 1);
  assert.equal((await mine()).filter(f => f.path === rel).length, 1);
});

test('a failed add leaves the library as it was', async () => {
  const before = await mine();
  write(`${DIR}/broken.pdf`, Buffer.from('not a pdf at all, just random words that pretend'));
  await assert.rejects(library.add({ path: `${DIR}/broken.pdf`, subject: 'science', grades: [], by: 'T' }));
  assert.deepEqual(await mine(), before);
});

test('removing a file removes its passages', async () => {
  const rel = `${DIR}/gone.md`;
  write(rel, '# Gone\n\nThis page describes a quokka sitting beside a windmill.\n');
  const r = await library.add({ path: rel, subject: '', grades: [], by: 'T' });
  assert.equal(hitsIn(await library.search('quokka windmill', {}), rel).length, 1);
  const out = await library.remove({ id: r.id });
  assert.equal(out.removed, rel);
  assert.equal(hitsIn(await library.search('quokka windmill', {}), rel).length, 0);
  assert.equal(fs.existsSync(path.join(TMP, rel)), false);
  assert.ok(fs.readdirSync(path.join(TMP, '02_sources', '.removed')).some(f => f.endsWith('gone.md')));
  await library.reindex({ by: 'T', under: DIR });
  assert.equal((await mine()).some(f => f.path === rel), false);
});

test('search filters by subject and grade, and untagged sources match both', async () => {
  write(`${DIR}/g8.md`, '# Grade 8\n\nMagnets attract iron filings in the eighth grade lab.\n');
  write(`${DIR}/any.md`, '# Any\n\nMagnets attract iron filings on any bench.\n');
  await library.add({ path: `${DIR}/g8.md`, subject: 'science', grades: ['Grade 8'], by: 'T' });
  await library.add({ path: `${DIR}/any.md`, subject: '', grades: [], by: 'T' });
  const g7 = await library.search('magnets attract iron filings', { subject: 'science', grade: 'Grade 7' });
  assert.equal(hitsIn(g7, `${DIR}/g8.md`).length, 0);
  assert.equal(hitsIn(g7, `${DIR}/any.md`).length, 1);
  const g8 = await library.search('magnets attract iron filings', { subject: 'science', grade: 'Grade 8' });
  assert.equal(hitsIn(g8, `${DIR}/g8.md`).length, 1);
  const maths = await library.search('magnets attract iron filings', { subject: 'maths' });
  assert.equal(hitsIn(maths, `${DIR}/g8.md`).length, 0);
  assert.equal(hitsIn(maths, `${DIR}/any.md`).length, 1);
  assert.ok((await library.search('magnets', { limit: 500 })).results.length <= 20);
});

test('search never fails on what people type', async () => {
  for (const q of ['', '   ']) await assert.rejects(library.search(q, {}), /Type some words/);
  for (const q of ['!!!', '"forces" -friction', 'a'.repeat(2000), '力と運動', 'or and the']) {
    const r = await library.search(q, {});
    assert.ok(Array.isArray(r.results), q.slice(0, 20));
    assert.equal(typeof r.note, 'string');
  }
  assert.match((await library.search('!!!', {})).note, /Nothing in the library matches/);
});

test('reindex adds new files, re-reads changed ones and drops missing ones', async () => {
  const sub = `${DIR}/re`;
  write(`${sub}/a.md`, '# A\n\nAlpha passage about levers and fulcrums.\n');
  write(`${sub}/b.md`, '# B\n\nBeta passage about gears and axles.\n');
  let r = await library.reindex({ by: 'T', under: sub });
  assert.deepEqual([r.added, r.updated, r.removed, r.unchanged], [2, 0, 0, 0]);
  write(`${sub}/a.md`, '# A\n\nAlpha passage, changed, about ramps.\n');
  fs.rmSync(path.join(TMP, sub, 'b.md'));
  write(`${sub}/c.md`, '# C\n\nGamma passage about springs.\n');
  r = await library.reindex({ by: 'T', under: sub });
  assert.deepEqual([r.added, r.updated, r.removed, r.unchanged], [1, 1, 1, 0]);
  r = await library.reindex({ by: 'T', under: sub });
  assert.deepEqual([r.added, r.updated, r.removed, r.unchanged], [0, 0, 0, 2]);
  // After the embedding model changes, every file is read again.
  r = await library.reindex({ by: 'T', under: sub, force: true });
  assert.deepEqual([r.added, r.updated, r.removed, r.unchanged], [0, 2, 0, 0]);
  // A trailing slash (tab completion adds one) names the same folder.
  r = await library.reindex({ by: 'T', under: `${sub}/` });
  assert.deepEqual([r.added, r.updated, r.removed, r.unchanged], [0, 0, 0, 2]);
});

test('a file named only in another script keeps its type and gets its own name', () => {
  for (const name of ['ရူပဗေဒ.pdf', '力学.docx']) {
    const safe = library.safeName(name);
    assert.match(safe, /^source-[0-9a-f]{8}\.(pdf|docx)$/, name);
  }
  assert.notEqual(library.safeName('ရူပဗေဒ.pdf'), library.safeName('力学.pdf'));
  assert.equal(library.safeName('Notes été 1.md'), 'Notes_ete_1.md');
});

test('only 02_sources files can be added', async () => {
  write('00_school/x.md', '# Not a source\n\nSchool files are never library sources.\n');
  for (const p of ['00_school/x.md', '../x.md', 'https://example.org/a.pdf', '02_sources/.removed/x.md', `${DIR}/../../00_school/x.md`]) {
    await assert.rejects(library.add({ path: p, subject: '', grades: [], by: 'T' }), /02_sources/, p);
  }
});

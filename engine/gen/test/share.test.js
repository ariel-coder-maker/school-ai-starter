// "check before sharing": a school's own folder, before it is shared.
//   node --test test/share.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const share = require('../lib/share.js');

// A fake key built from parts, so this file never looks like it holds one.
const FAKE_KEY = ['sk', 'ant', 'api03', 'Zx9'.repeat(10)].join('-');
const EMAIL = ['dana.reyes', 'school-mail.org'].join('@');
const PATHNAME = ['C:', 'Users', 'dreyes', 'Desktop'].join('\\');
const ADDRESS = ['192', '168', '1', '20'].join('.');
const PROFILE ='# School profile\n\n| # | Question | Answer |\n|---|---|---|\n| A7 | School, city, country | Riverbend Lyceum (fictional), Northvale, Exampleland |\n';

function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-share-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}
const kinds = (r, level) => [...new Set(r.findings.filter(f => !level || f.level === level).map(f => f.kind))].sort();
const at = (r, kind) => r.findings.filter(f => f.kind === kind).map(f => f.where).sort();

// A small .docx-shaped zip: one part stored, one deflated.
function zip(parts) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, text, deflate] of parts) {
    const raw = Buffer.from(text); const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data); centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(parts.length, 8); end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('it finds keys, student work, sources, backups and the database', () => {
  const dir = folder({
    'engine/.env': `ANTHROPIC_API_KEY=${FAKE_KEY}\n`,
    '06_outputs/t/science_u/L03_lesson.md': `# Lesson\n\nKey: ${FAKE_KEY}\n`,
    '07_student_work/science/u/7B-01/work.md': 'Some work.\n',
    '02_sources/science/reader.pdf': '%PDF-1.4\n',
    '02_sources/README.md': '# Sources\n',
    'engine/backups/school_ai_1.sql.gz': 'x',
    'engine/postgres_data/base/1': 'x',
  });
  const r = share.check(dir);
  assert.deepEqual(kinds(r, 'never'), ['backup', 'database', 'key or token', 'licensed source', 'student work']);
  assert.deepEqual(at(r, 'key or token'), ['06_outputs/t/science_u/L03_lesson.md', 'engine/.env']);
  assert.deepEqual(at(r, 'licensed source'), ['02_sources/'], 'the folder, once, never its README');
});

test("it finds the school's own name and town from A7, and approvers' names", () => {
  const dir = folder({
    '00_school/school_profile.md': PROFILE,
    '06_outputs/t/science_u/L03_lesson.md': '# Lesson\nStatus: APPROVED by Dana Reyes on 2026-11-28\n\nA trip around Northvale.\n',
    '01_curriculum/science/units/u/1_outline.md': '# Outline\n\nFor the students of riverbend lyceum.\n',
    '00_school/private_words.md': '# Words only for inside the school\nRoom 12B\n',
    '06_outputs/t/notes.md': 'Meet in Room 12B.\n',
  });
  const r = share.check(dir);
  assert.deepEqual(kinds(r, 'never'), []);
  assert.deepEqual(kinds(r, 'inside'), ["person's name", 'private word', 'school name']);
  assert.ok(at(r, 'school name').includes('01_curriculum/science/units/u/1_outline.md'), 'any capitals');
  assert.ok(at(r, 'school name').includes('06_outputs/t/science_u/L03_lesson.md'), 'the town too');
});

test('it reads inside Word and PowerPoint files', () => {
  const dir = folder({
    '00_school/school_profile.md': PROFILE,
    '06_outputs/t/L03_lesson.docx': zip([['[Content_Types].xml', '<Types/>', false],
      ['word/document.xml', `<w:t>Riverbend Lyceum</w:t><w:t>${FAKE_KEY}</w:t>`, true]]),
  });
  const r = share.check(dir);
  assert.deepEqual(at(r, 'key or token'), ['06_outputs/t/L03_lesson.docx · word/document.xml']);
  assert.ok(at(r, 'school name').includes('06_outputs/t/L03_lesson.docx · word/document.xml'));
});

test('a findings list never holds the secret itself', () => {
  const dir = folder({ 'engine/.env': `ANTHROPIC_API_KEY=${FAKE_KEY}\n`, '00_school/school_profile.md': PROFILE,
    // Built from parts, so this test file holds no email, path or address itself.
    'x/a.md': `Write to ${EMAIL} from ${PATHNAME} or ${ADDRESS}.\n` });
  const r = share.check(dir);
  const all = JSON.stringify(r);
  for (const secret of [FAKE_KEY, EMAIL, 'dreyes', ADDRESS]) assert.ok(!all.includes(secret), secret);
  assert.deepEqual(kinds(r, 'never'), ['email address', 'key or token', 'personal path', 'private address']);
});

test('a clean folder is safe to share, and the command says so', () => {
  const dir = folder({ 'README.md': '# Our units\n', '06_outputs/t/L03_lesson.md': '# Lesson\nStatus: DRAFT\n' });
  assert.deepEqual(share.check(dir).findings, []);
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'share_check.js'), dir], { encoding: 'utf8' });
  assert.match(out, /Nothing found: safe to share\./);
  const bad = folder({ 'engine/.env': `KEY=${FAKE_KEY}\n` });
  assert.throws(() => execFileSync(process.execPath, [path.join(__dirname, '..', 'share_check.js'), bad], { encoding: 'utf8' }),
    (e) => e.status === 1 && /Don't share yet/.test(e.stdout) && !e.stdout.includes(FAKE_KEY));
});

test("a school whose A7 is TODO is told its name wasn't checked", () => {
  const dir = folder({ '00_school/school_profile.md': PROFILE.replace(/Riverbend[^|]*/, 'TODO ') });
  assert.ok(share.check(dir).notes.some(n => /A7/.test(n) && /weren't looked for/.test(n)));
  assert.ok(share.check(folder({ 'a.md': 'x' })).notes.some(n => /A7/.test(n)));
});

test('a PDF outside 02_sources is for the school to check, and does not fail the check', () => {
  const dir = folder({ '01_curriculum/science/guide.pdf': '%PDF-1.4\n' });
  const r = share.check(dir);
  assert.deepEqual(r.findings.map(f => [f.kind, f.level]), [['could not read', 'check']]);
});

test('the kit as published has nothing that must never be shared', (t) => {
  const KIT = path.resolve(__dirname, '..', '..', '..');
  let files;
  try { files = execFileSync('git', ['-C', KIT, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) {
    t.skip('git is not on this computer'); return;
  }
  const r = share.check(KIT, { files });
  assert.deepEqual(r.findings.filter(f => f.level === 'never'), []);
});

// ── From the Phase 8 review ────────────────────────────────────────────────
const OPENAI_KEY = ['sk', 'proj', 'Ab3_d'.repeat(8)].join('-');
const OPENROUTER_KEY = ['sk', 'or', 'v1', 'f9e8d7c6'.repeat(6)].join('-');

test('a long run of letters is scanned quickly, never freezing', () => {
  const dir = folder({ 'big.md': 'a'.repeat(400000) + '\n', 'hex.txt': '0123456789abcdef'.repeat(60000) });
  const t0 = Date.now();
  share.check(dir);
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
});

test("a Word file that can't be read is never called clean", () => {
  const good = zip([['word/document.xml', `<w:t>${FAKE_KEY}</w:t>`, false]]);
  const broken = Buffer.from(good); broken.writeUInt32LE(0xffffffff, broken.length - 6); // the directory points nowhere
  const r = share.check(folder({ 'a.docx': broken }));
  assert.deepEqual(r.findings.map(f => [f.kind, f.where]), [['could not read', 'a.docx']]);
});

test('Word text split across pieces, or written with &amp;, is still found', () => {
  const dir = folder({
    '00_school/school_profile.md': PROFILE.replace('Riverbend Lyceum', 'Hill &amp; Dale School'.replace('&amp;', '&')),
    'a.docx': zip([['word/document.xml', '<w:p><w:r><w:t>Hill &amp; </w:t></w:r><w:r><w:t>Dale School</w:t></w:r></w:p>'
      + `<w:p><w:r><w:t>${FAKE_KEY.slice(0, 20)}</w:t></w:r><w:r><w:t>${FAKE_KEY.slice(20)}</w:t></w:r></w:p>`, true]]),
  });
  const r = share.check(dir);
  assert.ok(at(r, 'school name').some(w => w.startsWith('a.docx')), 'the name across two pieces');
  assert.ok(at(r, 'key or token').some(w => w.startsWith('a.docx')), 'the key across two pieces');
});

test('school names in any script, with accents or ending in a dot, are found', () => {
  for (const name of ['École Saint-Exupéry', 'ရန်ကုန်ကျောင်း', '北京学校', 'Smith Int. Sch.']) {
    const dir = folder({ '00_school/school_profile.md': PROFILE.replace('Riverbend Lyceum (fictional)', name), 'x.md': `Welcome to ${name} this year.\n` });
    assert.ok(at(share.check(dir), 'school name').includes('x.md'), name);
  }
  const short = folder({ '00_school/school_profile.md': PROFILE.replace('Riverbend Lyceum (fictional), Northvale', 'IS, Northvale') });
  assert.ok(share.check(short).notes.some(n => /"IS"/.test(n) && /too short/.test(n)));
});

test("today's key formats are found anywhere, and a .env file is never shared", () => {
  const dir = folder({
    'notes.md': `The key is ${OPENAI_KEY}\n`, 'app.js': `const c = { ${'api'}Key: "${OPENROUTER_KEY}" };\n`,
    'run.sh': `export OPENAI_API_KEY=${OPENAI_KEY}\n`, 'more.md': `${['ZHIPU', 'KEY'].join('_')}=${'abcdefgh'}12345678\n`,
    'old/.env': 'ANYTHING=1\n', 'engine/.env.example': 'ANTHROPIC_API_KEY=\n',
  });
  assert.deepEqual(at(share.check(dir), 'key or token'), ['app.js', 'more.md', 'notes.md', 'old/.env', 'run.sh']);
});

test('phone numbers are found; dates, section numbers and image names are not addresses or emails', () => {
  const r = share.check(folder({ 'p.md': `Call the parent on ${['+95', '9', '4512', '3456'].join(' ')}.\n`, 'ok.md': 'Due 10.11.26, see section 10.2.1 and logo@2x.png.\n' }));
  assert.deepEqual(at(r, 'phone number'), ['p.md']);
  assert.deepEqual(r.findings.filter(f => f.where === 'ok.md'), []);
});

test('student work and backups are found inside a copied folder too', () => {
  const r = share.check(folder({ 'copy/07_student_work/s/u/7B-01/work.md': 'x', 'copy/engine/backups/b.sql.gz': 'x' }));
  assert.deepEqual(at(r, 'student work'), ['copy/07_student_work/']);
  assert.deepEqual(at(r, 'backup'), ['copy/engine/backups/']);
});

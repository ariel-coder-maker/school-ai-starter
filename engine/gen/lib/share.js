// "check before sharing": look through a school's folder, as it is now, for
// what must never leave the school, and for what should stay inside it.
// Plain Node, no packages, so it runs in the engine or with any Node.
//
// Every finding says where and what kind, never the text it found. A file it
// can't read is never called clean: it is listed for the school to check.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Keys and tokens (publish_audit.py has the same list). Every pattern has a
// fixed start, so a long run of letters can't make it slow.
const KEYS = [
  /sk-ant-[A-Za-z0-9_-]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /AIza[0-9A-Za-z_-]{30,}/, /nvapi-[A-Za-z0-9_-]{20,}/,
  /\bgsk_[A-Za-z0-9]{20,}/, /\bhf_[A-Za-z0-9]{20,}/,
  /gh[pousr]_[A-Za-z0-9]{30,}/, /xox[abpr]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /(password|passwd|secret|token|api_?key)["']?[ \t]*[:=][ \t]*["'][^\s"']{8,}["']/i,
  /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]*(PASSWORD|SECRET|TOKEN|_KEY)[ \t]*=[ \t]*["']?[^\s#"']{8,}/m,
];
const PERSONAL = {
  // At most 64 characters before the @, and never in the middle of a longer
  // run, so a megabyte of letters is read in a moment.
  'email address': /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g,
  // /home/node/ is the n8n container's own folder, not a person's.
  'personal path': /C:[\\/]+Users[\\/]+[A-Za-z0-9_.-]+|\/home\/(?!node\/)[a-z][a-z0-9_-]+\/|\/Users\/[A-Za-z][A-Za-z0-9_-]+\//gi,
  // All four parts: "10.11.26" is a date and "10.2.1" a section, not an address.
  'private address': /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b(?!\.\d)/g,
  'phone number': /\+\d{2,3}[\s-]?\d{1,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/g,
  // Built from parts so this file doesn't match itself.
  'student-data words': new RegExp(`\\b(student${'_'}name|student${' '}id|date of${' '}birth|guardian${' '}email|parent${' '}email|grade${' '}book)\\b`, 'gi'),
};
// Placeholders and addresses that are meant to be public, and image names (logo@2x.png).
const ALLOW = [/noreply@anthropic\.com/, /@users\.noreply\.github\.com/, /noreply@github\.com/, /@example\./,
  /@\d+x\.(png|jpe?g|gif|webp|svg)$/i,
  /change-me-once/, /kit-test-only/, /kit-dev-only/, /kit-real-test/, /practice-test-only/, /dev-only-passphrase/, /correct horse battery/, /'123456789'/];

// Whole folders that never leave the school, wherever they sit (a copy may be
// one folder down). Reported once each, never opened.
const NEVER_FOLDERS = [
  ['07_student_work', 'student work'], ['02_sources', 'licensed source'], ['engine/backups', 'backup'],
  ['engine/postgres_data', 'database'], ['engine/n8n_data', 'database'], ['engine/data', 'database'],
];
const NEVER = new Set(['key or token', 'student work', 'licensed source', 'backup', 'database',
  'email address', 'personal path', 'private address', 'phone number', 'student-data words']);
const INSIDE = new Set(['school name', "person's name", 'private word']);
const OFFICE = /\.(docx|pptx|xlsx|dotx|potx|docm|pptm|xlsm)$/i;
const IMAGES = /\.(png|jpe?g|gif|ico|svg|webp|woff2?|ttf|otf)$/i;
// A .env file holds keys whatever its lines look like; .env.example holds none.
const ENV_FILE = /(^|\/)\.env(\.(?!example$)[\w.-]+)?$/;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const MAX_BYTES = 20 * 1024 * 1024;     // bigger files are listed, not read
const MAX_PART = 50 * 1024 * 1024;      // nor are Office parts that unpack bigger than this

const levelOf = (kind) => (NEVER.has(kind) ? 'never' : INSIDE.has(kind) ? 'inside' : 'check');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The text parts of an Office file (a zip), or null when it can't be read in
// full: anything unexpected means "check it yourself", never "clean".
function zipParts(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return null;
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  if (count === 0xffff || p === 0xffffffff || p >= buf.length) return null; // ZIP64 or a directory that points nowhere
  const out = [];
  let k = 0;
  for (; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10); const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28); const extra = buf.readUInt16LE(p + 30); const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extra + comment;
    if (/\/$/.test(name)) continue;
    // An Office file inside this one (an embedded spreadsheet) can't be read here.
    if (OFFICE.test(name) || /\.bin$/i.test(name)) return null;
    if (!/\.(xml|rels)$/i.test(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50 || ![0, 8].includes(method)) return null;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.slice(start, start + size);
    try { out.push([name, (method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_PART }) : data).toString('utf8')]); } catch (e) { return null; }
  }
  return k === count && out.length ? out : null;
}

// What a person reads in an Office part: the text of each paragraph joined
// (Word splits words across pieces), with &amp; and the like turned back.
function officeText(xml) {
  return xml.replace(/<\/(w:p|a:p|si|row)>/g, '\n').replace(/<(w:tab|a:tab)\b[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

// A name in any script, as a whole word: no letter or digit just before or after it.
const wholeWord = (s) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(s)}(?![\\p{L}\\p{N}])`, 'iu');

// The school's own words: its name and town (A7), and 00_school/private_words.md.
function schoolWords(dir, notes) {
  const read = (rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch (e) { return ''; } };
  const a7 = (read('00_school/school_profile.md').match(/^\|\s*A7\s*\|[^|\n]*\|([^|\n]*)\|/m) || [])[1] || '';
  const given = /^\s*(TODO\b.*)?$/i.test(a7) ? [] : a7.split(',').slice(0, 2).map(s => s.replace(/\([^)]*\)/g, '').trim()).filter(Boolean);
  const names = given.filter(s => [...s].length >= 3);
  for (const s of given.filter(x => [...x].length < 3)) notes.push(`"${s}" (from A7) is too short to look for: add your school's full name to 00_school/private_words.md.`);
  if (!given.length) notes.push("Your school's name and town (A7 in 00_school/school_profile.md) aren't filled in, so they weren't looked for.");
  const words = read('00_school/private_words.md').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  return { names: names.map(wholeWord), words: words.map(wholeWord) };
}

const realHits = (t, re) => [...t.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))]
  .map(m => m[0]).filter(h => !ALLOW.some(a => a.test(h)));
// The engine's own web-address reader refuses private network ranges, so it and
// its test have to name them (as in publish_audit.py).
const MAY_NAME_PRIVATE = new Set(['engine/gen/lib/sources.js', 'engine/gen/test/sources.test.js',
  'docs/superpowers/plans/2026-11-09-phase2-curriculum-packs-loader.md']);

function scanText(text, where, own, add) {
  const t = String(text);
  if (KEYS.some(re => realHits(t, re).length)) add('key or token', where);
  for (const [kind, re] of Object.entries(PERSONAL)) {
    if (kind === 'private address' && MAY_NAME_PRIVATE.has(where)) continue;
    if (realHits(t, re).length) add(kind, where);
  }
  if (own.names.some(re => re.test(t))) add('school name', where);
  if (/\b(?:approved|Approved|APPROVED) by\s+[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,3}/.test(t)) add("person's name", where);
  if (own.words.some(re => re.test(t))) add('private word', where);
}

// Every file under dir; a link or anything that isn't a plain file is listed
// to check, since following it could leave the folder.
function listFiles(dir, add) {
  const out = [];
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) { add('could not read', `${rel || '.'}/`); return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(r); } else if (e.isFile()) out.push(r); else add('could not read', r);
    }
  };
  walk('');
  return out;
}

// Text, or null for a binary file. UTF-16 (what Windows PowerShell writes) is read too.
function asText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.slice(2)).swap16().toString('utf16le');
  return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
}

function check(dir, { files } = {}) {
  const notes = [];
  const seen = new Set();
  const findings = [];
  const add = (kind, where) => {
    const key = `${kind}|${where}`;
    if (!seen.has(key)) { seen.add(key); findings.push({ kind, where, level: levelOf(kind) }); }
  };
  if (fs.existsSync(path.join(dir, '.git'))) {
    notes.push('This folder has a .git folder, which holds every earlier version of every file. Share a copy without it, or check the history with engine/test/publish_audit.py.');
  }
  const own = schoolWords(dir, notes);
  const all = (files || listFiles(dir, add)).map(f => f.replace(/\\/g, '/'));
  let scanned = 0;
  for (const rel of all) {
    let folder = null;
    // The kit's own fictional sample schools are made to be shared.
    for (const [f, kind] of /^examples\/sample_[a-z_]+\//.test(rel) ? [] : NEVER_FOLDERS) {
      const m = rel.match(new RegExp(`^(.*?/)?${escapeRe(f)}/`));
      if (m) { folder = [`${m[1] || ''}${f}`, kind]; break; }
    }
    if (folder) {
      if (!(folder[1] === 'licensed source' && /\/README\.md$/.test(rel))) add(folder[1], `${folder[0]}/`);
      continue;
    }
    if (ENV_FILE.test(rel)) { add('key or token', rel); continue; }
    if (IMAGES.test(rel)) continue;
    let buf;
    try {
      const size = fs.statSync(path.join(dir, rel)).size;
      if (size > MAX_BYTES) { add('could not read', rel); continue; }
      buf = fs.readFileSync(path.join(dir, rel));
    } catch (e) { add('could not read', rel); continue; }
    scanned++;
    if (OFFICE.test(rel)) {
      const parts = zipParts(buf);
      if (!parts) { add('could not read', rel); continue; }
      for (const [name, xml] of parts) { scanText(xml, `${rel} · ${name}`, own, add); scanText(officeText(xml), `${rel} · ${name}`, own, add); }
      continue;
    }
    const text = /\.pdf$/i.test(rel) ? null : asText(buf);
    if (text == null) add('could not read', rel); else scanText(text, rel, own, add);
  }
  return { findings, notes, filesScanned: scanned };
}

// What to do about each kind, in one plain line.
const ADVICE = {
  'key or token': 'Take the key out. Never share engine/.env (or any .env file): share a copy of the folder without it.',
  'student work': 'Student work never leaves the school: leave this folder out.',
  'licensed source': "Your library's sources are licensed to your school: leave this folder out.",
  backup: 'Database backups hold everything: leave this folder out.',
  database: "The engine's database holds accounts and approvals: leave this folder out.",
  'email address': 'Remove the email address, or leave the file out.',
  'personal path': "A path names someone's computer account: remove it.",
  'private address': "A private network address describes the school's network: remove it.",
  'phone number': 'Remove the phone number, or leave the file out.',
  'student-data words': 'These look like student records: check the file, and leave it out if it is one.',
  'school name': "Fine inside your school. Before sharing outside it, take out your school's name and town.",
  "person's name": 'Fine inside your school. Before sharing outside it, take out the names of people who approved work.',
  'private word': 'A word from 00_school/private_words.md: fine inside your school, not outside it.',
  'could not read': "This file couldn't be read (a PDF, a link, a very large or unusual file): open it and check it yourself.",
};

module.exports = { check, ADVICE, NEVER, INSIDE };

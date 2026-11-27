// The classroom library: the sources a school put in 02_sources/, read into
// passages that keep the page (or part) they came from, and searched with
// Postgres full-text search, so it works with no extra key.
//
// A passage is cited by its file and page, [science/reader.pdf, p. 2], or by
// its part, [science/notes.md, part 1], when the file has no page numbers of
// its own. Generation may quote only passages the library gave it.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kit = require('./kit.js');
const DB = require('./db.js');
const models = require('./models.js');
const { readSource, FILE_TYPES, MAX_BYTES } = require('./sources.js');
const { Refused } = require('../step.js');

const ROOT = '02_sources';
const PASSAGE = 1200;
const NOTHING = 'Nothing in the library matches those words.';

// A path inside 02_sources/, never a dot-folder (.removed) or a web address.
function sourceRel(p) {
  // A trailing slash (tab completion adds one) names the same folder.
  const raw = String(p || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z]:\//i.test(raw)) {
    throw new Refused('The library reads only files in 02_sources/. Save the document there first.');
  }
  const clean = path.posix.normalize(raw);
  const parts = clean.split('/');
  if (raw.startsWith('/') || /^[a-z]:/i.test(raw) || parts[0] !== ROOT || parts.length < 2
    || parts.includes('..') || parts.slice(1).some(s => s.startsWith('.'))) {
    throw new Refused('Only files in 02_sources/ can be added to the library.');
  }
  return clean;
}

function checkSubject(subject) {
  const s = String(subject || '');
  if (s && !kit.subjects().includes(s)) {
    throw new Refused(`"${s}" is not a subject in 01_curriculum/. Leave the subject empty, or use one of: ${kit.subjects().join(', ') || '(none yet)'}.`);
  }
  return s;
}

const cleanGrades = (grades) => (Array.isArray(grades) ? grades : String(grades || '').split(','))
  .map(g => String(g).replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean).slice(0, 20);

// Passages of at most 1,200 characters, cut at paragraph breaks, never across a page.
function passagesOf(pages, paged) {
  const out = [];
  for (const p of pages) {
    const label = paged ? `p. ${p.n}` : `part ${p.n}`;
    const at = { page: paged ? p.n : null, part: paged ? null : p.n, label };
    let cur = '';
    const flush = () => { if (cur.trim()) out.push({ ...at, text: cur.trim() }); cur = ''; };
    // Control characters (a PDF can hold them) never reach the database, which refuses NUL.
    const clean = String(p.text || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    for (const para of clean.split(/\n\s*\n/)) {
      for (let i = 0; i < para.length; i += PASSAGE) {
        const piece = para.slice(i, i + PASSAGE);
        if (cur && cur.length + piece.length + 2 > PASSAGE) flush();
        cur = cur ? `${cur}\n\n${piece}` : piece;
      }
    }
    flush();
  }
  return out;
}

async function inTransaction(fn) {
  const client = await DB.db().connect();
  try {
    await client.query('begin');
    const r = await fn(client);
    await client.query('commit');
    return r;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally { client.release(); }
}

const sha256 = (rel) => crypto.createHash('sha256').update(fs.readFileSync(kit.abs(rel))).digest('hex');

// Read a file in 02_sources/ into the library, replacing what it held before.
// The file is read and split before anything is written, so a file that can't
// be read leaves the library as it was.
async function add({ path: p, subject = '', grades = [], by = '', byId = null }) {
  const rel = sourceRel(p);
  const subj = checkSubject(subject);
  const src = await readSource(rel, { localOnly: true });
  const passages = passagesOf(src.pages, src.paged);
  if (!passages.length) throw new Refused(`${rel} has no readable text.`);
  // Meaning-based search, when the school set an embedding model. If it fails,
  // the words index is still saved and the reason is reported.
  let vectors = null;
  let meaning = 'off';
  if (models.embedding().usable) {
    try {
      vectors = (await models.embed(passages.map(x => x.text), { target: rel })).vectors;
      meaning = 'on';
    } catch (e) { meaning = `failed: ${e.message}`; }
  }
  const sum = sha256(rel);
  const title = path.posix.basename(rel).replace(/\.[^.]+$/, '');
  const id = await inTransaction(async (c) => {
    const { rows } = await c.query(
      `insert into library_files (path, sha256, subject, grades, title, pages, paged, added_by, added_by_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (path) do update set sha256 = excluded.sha256, subject = excluded.subject, grades = excluded.grades,
         title = excluded.title, pages = excluded.pages, paged = excluded.paged
       returning id`,
      [rel, sum, subj, cleanGrades(grades), title, src.pages.length, src.paged, String(by || '').slice(0, 80), byId]);
    const fileId = rows[0].id;
    await c.query('delete from library_passages where file_id = $1', [fileId]);
    await c.query(
      `insert into library_passages (file_id, page, part, label, text, embedding)
       select $1, t.page, t.part, t.label, t.text, t.emb::real[]
       from unnest($2::int[], $3::int[], $4::text[], $5::text[], $6::text[]) as t(page, part, label, text, emb)`,
      [fileId, passages.map(x => x.page), passages.map(x => x.part), passages.map(x => x.label), passages.map(x => x.text),
        passages.map((x, i) => (vectors ? `{${vectors[i].map(Number).join(',')}}` : null))]);
    return fileId;
  });
  return { id, path: rel, pages: src.pages.length, passages: passages.length, meaning };
}

async function list({ subject } = {}) {
  const { rows } = await DB.db().query(
    `select f.*, (select count(*) from library_passages p where p.file_id = f.id)::int as passages
     from library_files f where ($1::text is null or f.subject = $1) order by f.added_at desc, f.id desc`,
    [subject ? String(subject) : null]);
  return rows.map(r => ({ id: r.id, path: r.path, title: r.title, subject: r.subject, grades: r.grades, pages: r.pages,
    passages: r.passages, addedBy: r.added_by, addedById: r.added_by_id, addedAt: r.added_at }));
}

const FILTER = `($2::text is null or f.subject = '' or f.subject = $2)
       and ($3::text is null or cardinality(f.grades) = 0 or exists (select 1 from unnest(f.grades) g where lower(g) = lower($3)))`;
const shape = (r, score) => ({ id: r.id, path: r.path, label: r.label, page: r.page, part: r.part, text: r.text, score });

// Two ways of matching words. A search typed by a person needs all its words
// (in English, or word for word in any language). A topic handed over by a
// step needs any one of its meaningful words: "and", "the" and other common
// words are dropped, so a topic never matches a passage on common words alone.
const ALL_WORDS = "(websearch_to_tsquery('english', $1) || websearch_to_tsquery('simple', $1))";
const ANY_WORD = "websearch_to_tsquery('english', $1)";

async function byWords(words, subject, grade, n, tq) {
  const { rows } = await DB.db().query(
    `select p.id, f.path, p.label, p.page, p.part, p.text, ts_rank_cd(p.tsv, ${tq}) as score
     from library_passages p join library_files f on f.id = p.file_id
     where p.tsv @@ ${tq} and ${FILTER}
     order by score desc, f.path, p.page nulls last, p.part nulls last, p.id
     limit $4`, [words, subject, grade, n]);
  return rows;
}

// Passages closest in meaning to the query, compared in JavaScript: no
// database extension is needed. Only passages that have vectors take part,
// and only those at least min_similarity close: without a floor, the nearest
// passages would come back however far away they are.
async function byMeaning(words, subject, grade, n, floor) {
  const [q] = (await models.embed([words], { target: 'library search' })).vectors;
  const { rows } = await DB.db().query(
    `select p.id, f.path, p.label, p.page, p.part, p.text, p.embedding
     from library_passages p join library_files f on f.id = p.file_id
     where p.embedding is not null and $1::text is not null and ${FILTER}`, [words, subject, grade]);
  const qn = Math.hypot(...q) || 1;
  const cos = (v) => {
    if (!v || v.length !== q.length) return -1; // vectors from another model can't be compared
    let d = 0; for (let i = 0; i < v.length; i++) d += v[i] * q[i];
    return d / ((Math.hypot(...v) || 1) * qn);
  };
  return rows.map(r => ({ ...r, score: cos(r.embedding) })).filter(r => r.score >= floor)
    .sort((a, b) => b.score - a.score || a.id - b.id).slice(0, n);
}

// anyWord: match any meaningful word (for a step's topic), not all of them.
async function search(q, { subject, grade, limit = 5, anyWord = false } = {}) {
  let words = String(q == null ? '' : q).trim().slice(0, 500);
  if (!words) throw new Refused('Type some words to search for.');
  if (anyWord) words = words.split(/[^\p{L}\p{N}]+/u).filter(w => w && !/^or$/i.test(w)).join(' or ');
  const tq = anyWord ? ANY_WORD : ALL_WORDS;
  const n = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 20);
  const subj = subject ? String(subject) : null;
  const gr = grade ? String(grade).trim() : null;
  if (!words) return { results: [], note: NOTHING };
  const { rows: [{ nodes }] } = await DB.db().query(`select numnode(${tq}) as nodes`, [words]);
  if (!nodes) return { results: [], note: NOTHING };
  const meaning = models.embedding();
  if (!meaning.usable) {
    const results = (await byWords(words, subj, gr, n, tq)).map(r => shape(r, Number(r.score)));
    return { results, note: results.length ? '' : NOTHING };
  }
  // Both rankings, fused (reciprocal rank fusion, k = 60). If the embedding
  // model can't answer, the search still works on words alone.
  const kw = await byWords(words, subj, gr, 50, tq);
  let mean = [];
  let note = '';
  try { mean = await byMeaning(words, subj, gr, 50, meaning.minSimilarity); } catch (e) { note = `Searched by words only: ${e.message}`; }
  const fused = new Map();
  [kw, mean].forEach(list => list.forEach((r, i) => {
    const f = fused.get(r.id) || { r, score: 0 };
    f.score += 1 / (60 + i + 1);
    fused.set(r.id, f);
  }));
  const results = [...fused.values()].sort((a, b) => b.score - a.score || a.r.id - b.r.id).slice(0, n).map(f => shape(f.r, f.score));
  return { results, note: results.length ? note : (note || NOTHING) };
}

// Out of the library. The file moves to 02_sources/.removed/, so a mistake can
// be undone and reindex doesn't add it back.
async function remove({ id }) {
  const { rows } = await DB.db().query('delete from library_files where id = $1 returning path', [Number(id) || 0]);
  if (!rows.length) throw new Refused("That source isn't in the library.");
  const rel = rows[0].path;
  if (fs.existsSync(kit.abs(rel))) {
    const dest = `${ROOT}/.removed/${Date.now()}-${path.posix.basename(rel)}`;
    fs.mkdirSync(path.dirname(kit.abs(dest)), { recursive: true });
    fs.renameSync(kit.abs(rel), kit.abs(dest));
  }
  return { removed: rel };
}

function walk(rel) {
  let out = [];
  let entries = [];
  try { entries = fs.readdirSync(kit.abs(rel), { withFileTypes: true }); } catch (e) { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) out = out.concat(walk(child));
    else if (e.isFile() && e.name !== 'README.md' && FILE_TYPES.includes(path.extname(e.name).toLowerCase())) out.push(child);
  }
  return out;
}

// Bring the library in line with the files in 02_sources/ (or one folder of
// it): new files added, changed files read again, missing files dropped.
// force: read every file again (after changing the embedding model, whose
// vectors can't be compared with the old model's).
async function reindex({ by = 'reindex', under = ROOT, force = false } = {}) {
  const base = under === ROOT ? ROOT : sourceRel(under);
  const { rows } = await DB.db().query(
    'select id, path, sha256, subject, grades from library_files where path = $1 or left(path, length($1) + 1) = $1 || \'/\'', [base]);
  const known = new Map(rows.map(r => [r.path, r]));
  const out = { added: 0, updated: 0, removed: 0, unchanged: 0, failed: [] };
  const seen = new Set();
  for (const rel of walk(base)) {
    seen.add(rel);
    const row = known.get(rel);
    try {
      if (!row) {
        const first = rel.split('/')[1];
        await add({ path: rel, subject: kit.subjects().includes(first) ? first : '', grades: [], by });
        out.added++;
      } else if (force || row.sha256 !== sha256(rel)) {
        await add({ path: rel, subject: row.subject, grades: row.grades, by });
        out.updated++;
      } else out.unchanged++;
    } catch (e) { out.failed.push({ path: rel, why: e.message }); }
  }
  for (const r of rows) {
    if (seen.has(r.path)) continue;
    await DB.db().query('delete from library_files where id = $1', [r.id]);
    out.removed++;
  }
  return out;
}

// A file name from outside (a browser, an n8n form) as a safe name in one
// folder: no path, plain letters, digits, dots, dashes and underscores.
// The type comes from the name as given; a name written only in another
// script (Chinese, Arabic, Thai…) keeps its type and gets a short name of its own.
function safeName(name) {
  const given = String(name || '').replace(/\\/g, '/').split('/').pop().trim();
  const ext = path.extname(given).toLowerCase();
  if (!given || !FILE_TYPES.includes(ext)) {
    throw new Refused(`Only these kinds of file can go in the library: ${FILE_TYPES.join(' ')}.`);
  }
  const stem = given.slice(0, -ext.length).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 90);
  return `${stem || `source-${crypto.createHash('sha1').update(given).digest('hex').slice(0, 8)}`}${ext}`;
}

// An uploaded file: saved in 02_sources/<subject>/ (or general/) under a safe
// name, then added. If it can't be added, the file is not kept.
async function saveUpload({ subject = '', name, data, grades = [], by = '', byId = null }) {
  const subj = checkSubject(subject);
  const file = safeName(name);
  const buf = Buffer.from(String(data || ''), 'base64');
  if (!buf.length) throw new Refused('The file is empty.');
  if (buf.length > MAX_BYTES) throw new Refused('That file is over 15 MB. Save just the pages you need as a smaller file.');
  const rel = `${ROOT}/${subj || 'general'}/${file}`;
  const created = !fs.existsSync(kit.abs(rel));
  if (!created) {
    const same = crypto.createHash('sha256').update(buf).digest('hex') === sha256(rel);
    if (!same) throw new Refused(`A different file called ${file} is already in the library. Rename yours, or remove the old one first.`);
  } else {
    fs.mkdirSync(path.dirname(kit.abs(rel)), { recursive: true });
    fs.writeFileSync(kit.abs(rel), buf);
  }
  try {
    return await add({ path: rel, subject: subj, grades, by, byId });
  } catch (e) {
    if (created) fs.rmSync(kit.abs(rel), { force: true });
    throw e;
  }
}

module.exports = { passagesOf, add, list, search, remove, reindex, saveUpload, safeName, sourceRel };

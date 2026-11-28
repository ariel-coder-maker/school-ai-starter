// Backups: the database to a file, never student work, the newest kept; and a
// restore that is all or nothing. Runs in its own schema, so restoring never
// touches the tables other tests use.   node --test test/backup.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Client } = require('pg');

const SCHEMA = `bk_${Date.now().toString(36)}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-backup-'));
const BKDIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-backups-')), 'backups');
process.env.KIT_DIR = TMP;
process.env.BACKUP_DIR = BKDIR;
const BASE_URL = process.env.DATABASE_URL;
process.env.DATABASE_URL = `${BASE_URL}${BASE_URL.includes('?') ? '&' : '?'}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;

const DB = require('../lib/db.js');
const backup = require('../lib/backup.js');

const q = (sql, args) => DB.db().query(sql, args);
const count = async (t, where = 'true') => (await q(`select count(*)::int as n from ${t} where ${where}`)).rows[0].n;

test.before(async () => {
  const c = new Client({ connectionString: BASE_URL });
  await c.connect(); await c.query(`create schema ${SCHEMA}`); await c.end();
  await DB.ensureSchema();
  await q("insert into users (name, role, password_hash, folder) values ('Kit Admin', 'admin', 'hash-a', 'f_a'), ('Kit Teacher', 'teacher', 'hash-t', 'f_t')");
  await q("insert into approvals (file, content_hash, approved_by) values ('01_curriculum/s/units/u/1_outline.md', 'h1', 'Kit Admin'), ('07_student_work/s/u/7B-01/feedback.md', 'h2', 'Kit Teacher')");
  await q("insert into runs (kind, target, model, problems) values ('outline', '01_curriculum/s/units/u/1_outline.md', 'practice', '[\"one\"]'), ('feedback', '07_student_work/s/u/7B-01/feedback.md', 'practice', '[]')");
  await q("insert into ai_calls (kind, target, provider, model, ok) values ('feedback', '07_student_work/s/u/7B-01/feedback.md', 'local', 'm', true), ('outline', '01_curriculum/x', 'practice', 'practice', true)");
  await q("insert into library_files (path, sha256, grades) values ('02_sources/s/a.pdf', 'abc', '{\"Grade 7\"}')");
  await q("insert into sessions (token_hash, user_id, expires_at) select 'tok', id, now() + interval '1 hour' from users where name = 'Kit Admin'");
});
test.after(async () => {
  await DB.close();
  const c = new Client({ connectionString: BASE_URL });
  await c.connect(); await c.query(`drop schema ${SCHEMA} cascade`); await c.end();
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.rmSync(path.dirname(BKDIR), { recursive: true, force: true });
});

const read = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(BKDIR, file))).toString('utf8'));
const writeBackup = (file, data) => { fs.mkdirSync(BKDIR, { recursive: true }); fs.writeFileSync(path.join(BKDIR, file), zlib.gzipSync(JSON.stringify(data))); };

test('a backup never holds student work', async () => {
  const b = await backup.create({});
  const data = read(b.file);
  assert.equal(data.format, 1);
  const all = JSON.stringify(data);
  assert.equal(all.includes('07_student_work'), false);
  assert.equal(data.tables.approvals.length, 1);
  assert.equal(data.tables.runs.length, 1);
  assert.equal(data.tables.ai_calls.length, 1);
  assert.equal(data.tables.sessions, undefined, 'sessions are never backed up');
  assert.ok(b.skipped >= 3);
});

test('a backup holds the tables, and restore puts them back', async () => {
  const b = await backup.create({});
  await q("delete from approvals where file like '01_curriculum/%'");
  await q('delete from classes');
  await q("update users set password_hash = 'changed' where name = 'Kit Teacher'");
  const r = await backup.restore({ file: b.file, yes: true });
  assert.ok(r.tables.users >= 2);
  assert.equal(await count('approvals', "file like '01_curriculum/%'"), 1);
  assert.equal((await q("select password_hash from users where name = 'Kit Teacher'")).rows[0].password_hash, 'hash-t');
  assert.deepEqual((await q("select grades from library_files where path = '02_sources/s/a.pdf'")).rows[0].grades, ['Grade 7']);
  assert.deepEqual((await q("select problems from runs where kind = 'outline'")).rows[0].problems, ['one']);
  assert.equal(await count('sessions'), 0, 'everyone signs in again after a restore');
  const fresh = await q("insert into approvals (file, content_hash, approved_by) values ('x', 'y', 'z') returning id");
  assert.ok(fresh.rows[0].id > 0);
});

test('old backups are pruned', async () => {
  for (let i = 0; i < 3; i++) await backup.create({ keep: 2 });
  assert.equal(backup.list().length, 2);
});

test('a restore that fails leaves everything as it was', async () => {
  const before = await count('approvals');
  const bad = { format: 1, made_at: new Date().toISOString(), tables: { approvals: [{ id: 999, at: new Date().toISOString(), file: null, content_hash: 'h', approved_by: 'x' }] } };
  const file = 'school_ai_2000-01-01_000000-000.json.gz';
  const full = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(BKDIR, backup.list()[0].file))).toString('utf8'));
  writeBackup(file, { ...full, tables: { ...full.tables, ...bad.tables } });
  await assert.rejects(backup.restore({ file, yes: true }));
  assert.equal(await count('approvals'), before);
  assert.equal(await count('users'), 2);
});

test('restore needs --yes and a backup file', async () => {
  const [latest] = backup.list();
  await assert.rejects(backup.restore({ file: latest.file }), /--yes/);
  await assert.rejects(backup.restore({ file: '../x.json.gz', yes: true }), /Name a backup/);
  const file = 'school_ai_2000-01-02_000000-000.json.gz';
  writeBackup(file, { format: 2, tables: {} });
  await assert.rejects(backup.restore({ file, yes: true }), /newer/);
});

test('backups go outside the kit folder, readable only by the engine', async () => {
  const b = await backup.create({});
  assert.ok(fs.existsSync(path.join(BKDIR, b.file)));
  assert.equal(fs.existsSync(path.join(TMP, 'engine', 'backups')), false, 'nothing in the kit folder');
  assert.equal(fs.statSync(path.join(BKDIR, b.file)).mode & 0o077, 0, 'the file is private');
  assert.equal(fs.statSync(BKDIR).mode & 0o077, 0, 'the folder is private');
});

test('a backup missing a table is refused, and nothing changes', async () => {
  const users = await count('users');
  writeBackup('school_ai_2000-01-03_000000-000.json.gz', { format: 1, tables: { approvals: [] } });
  await assert.rejects(backup.restore({ file: 'school_ai_2000-01-03_000000-000.json.gz', yes: true }), /missing/);
  assert.equal(await count('users'), users);
});

test('a restore that would leave the school with no admin is refused', async () => {
  const users = await count('users');
  const full = read(backup.list()[0].file);
  writeBackup('school_ai_2000-01-04_000000-000.json.gz', { ...full, tables: { ...full.tables, users: full.tables.users.filter(u => u.role !== 'admin') } });
  await assert.rejects(backup.restore({ file: 'school_ai_2000-01-04_000000-000.json.gz', yes: true }), /no admin/);
  assert.equal(await count('users'), users);
});

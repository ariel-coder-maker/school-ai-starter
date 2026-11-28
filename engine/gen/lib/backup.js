// Backups of the engine's database: who has an account, what has been
// approved, what each run and AI call cost, and the library's list of sources.
// The school's files (00_school/, 01_curriculum/, 02_sources/, 06_outputs/)
// are the folder itself: back the folder up as any other.
//
// A backup never holds student work: rows about 07_student_work/ are left out,
// so a backup can't keep work past the school's retention period. Sessions are
// never kept (everyone signs in again after a restore), and the library's
// passages are rebuilt from the files with: node library.js reindex --force.
//
// Backups hold password hashes, so they never go in the kit folder (which a
// school may share): they go to BACKUP_DIR, the engine's own Docker volume
// (/backups), readable only by the engine (docs/HOSTING.md).
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const DB = require('./db.js');
const { Refused } = require('../step.js');

const FORMAT = 1;
// In the order a restore inserts them (each refers only to tables before it).
const TABLES = ['users', 'invites', 'classes', 'approvals', 'runs', 'ai_calls', 'library_files'];
const STUDENT = { approvals: 'file', runs: 'target', ai_calls: 'target' };
const NAME = /^school_ai_[\w.-]+\.json\.gz$/;

// Where backups go: the engine's own volume, never the kit folder.
const dir = () => process.env.BACKUP_DIR || '/backups';
const full = (name) => path.join(dir(), name);

const keepDefault = () => {
  const n = parseInt(process.env.BACKUP_KEEP, 10);
  return Number.isFinite(n) && n > 0 ? n : 14;
};
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/^(\d{4})(\d{2})(\d{2})T(\d{6})\.(\d{3})Z$/, '$1-$2-$3_$4-$5');

function list() {
  let names = [];
  try { names = fs.readdirSync(dir()).filter(f => NAME.test(f)); } catch (e) { names = []; }
  return names.sort().reverse().map(f => {
    const st = fs.statSync(full(f));
    return { file: f, at: st.mtime.toISOString(), bytes: st.size };
  });
}

async function create({ keep = keepDefault() } = {}) {
  const tables = {};
  let skipped = 0;
  for (const t of TABLES) {
    const { rows } = await DB.db().query(`select * from ${t} order by 1`);
    const col = STUDENT[t];
    const kept = col ? rows.filter(r => !String(r[col] || '').startsWith('07_student_work/')) : rows;
    skipped += rows.length - kept.length;
    tables[t] = kept;
  }
  const now = new Date();
  const file = `school_ai_${stamp(now)}.json.gz`;
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(dir(), 0o700);
  fs.writeFileSync(full(file), zlib.gzipSync(JSON.stringify({ format: FORMAT, made_at: now.toISOString(), tables })), { mode: 0o600 });
  fs.chmodSync(full(file), 0o600);
  for (const old of list().slice(Math.max(1, keep))) fs.rmSync(full(old.file), { force: true });
  return { file, tables: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])), skipped };
}

// Replace the database's contents with a backup's, all or nothing.
async function restore({ file, yes = false } = {}) {
  if (!yes) throw new Refused('A restore replaces everything in the database with the backup. Run it again with --yes if that is what you want.');
  const name = String(file || '').replace(/\\/g, '/').split('/').pop();
  if (!NAME.test(name) || String(file || '').includes('..')) throw new Refused('Name a backup by its file name (node admin.js backups lists them).');
  if (!fs.existsSync(full(name))) throw new Refused(`There is no backup called ${name}.`);
  let data;
  try { data = JSON.parse(zlib.gunzipSync(fs.readFileSync(full(name))).toString('utf8')); } catch (e) {
    throw new Refused(`${name} isn't a backup the engine can read.`);
  }
  if (Number(data.format) > FORMAT) throw new Refused(`${name} was made by a newer engine (format ${data.format}). Update the engine first.`);
  if (Number(data.format) !== FORMAT || !data.tables) throw new Refused(`${name} isn't a backup the engine can read.`);
  // Every table must be there: a missing one would be emptied, not kept.
  const missing = TABLES.filter(t => !Array.isArray(data.tables[t]));
  if (missing.length) throw new Refused(`${name} is missing ${missing.join(', ')}: nothing was changed.`);
  const client = await DB.db().connect();
  const counts = {};
  try {
    await client.query('begin');
    await client.query('delete from sessions');
    for (const t of [...TABLES].reverse()) await client.query(`delete from ${t}`);
    for (const t of TABLES) {
      const rows = data.tables[t];
      const { rows: cols } = await client.query(
        'select column_name, data_type from information_schema.columns where table_name = $1 and table_schema = current_schema()', [t]);
      const known = new Map(cols.map(c => [c.column_name, c.data_type]));
      for (const row of rows) {
        const keys = Object.keys(row).filter(k => known.has(k) && known.get(k) !== 'tsvector');
        const vals = keys.map(k => (known.get(k) === 'jsonb' ? JSON.stringify(row[k]) : row[k]));
        await client.query(`insert into ${t} (${keys.map(k => `"${k}"`).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, vals);
      }
      if (known.has('id')) {
        await client.query(`select setval(pg_get_serial_sequence('${t}', 'id'), coalesce((select max(id) from ${t}), 1), (select max(id) from ${t}) is not null)`);
      }
      counts[t] = rows.length;
    }
    const { rows: [admins] } = await client.query("select count(*)::int as n from users where role = 'admin' and not disabled");
    if (!admins.n) throw new Error('it would leave the school with no admin who can sign in');
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw new Refused(`The restore was undone: nothing changed. (${e.message})`);
  } finally { client.release(); }
  return { tables: counts, file: name };
}

module.exports = { create, list, restore, TABLES, dir };

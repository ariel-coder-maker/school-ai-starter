// The database: approvals, runs and the cost of every AI call. Nothing about
// the school itself lives here; that is in the kit folder.
'use strict';
const { Pool } = require('pg');

let pool = null;
function db() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Run the engine with docker compose (see SETUP.md, Step 3).');
  }
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
  return pool;
}

const SCHEMA = `
create table if not exists ai_calls (
  id          serial primary key,
  at          timestamptz not null default now(),
  kind        text,
  target      text,
  provider    text,
  model       text,
  tokens_in   integer not null default 0,
  tokens_out  integer not null default 0,
  cost_usd    numeric(12,6) not null default 0,
  ok          boolean not null,
  note        text
);
create table if not exists approvals (
  id            serial primary key,
  at            timestamptz not null default now(),
  file          text not null,
  content_hash  text not null,
  approved_by   text not null
);
create index if not exists approvals_file on approvals(file);
create table if not exists runs (
  id             serial primary key,
  at             timestamptz not null default now(),
  kind           text not null,
  target         text not null,
  model          text,
  cost_usd       numeric(12,6) not null default 0,
  checks_passed  integer not null default 0,
  checks_failed  integer not null default 0,
  problems       jsonb not null default '[]'
);
create table if not exists users (
  id             serial primary key,
  name           text unique not null,
  role           text not null check (role in ('admin', 'teacher')),
  password_hash  text not null,
  disabled       boolean not null default false,
  created_at     timestamptz not null default now()
);
-- Each account's own folder in 06_outputs/, fixed when the account is made.
alter table users add column if not exists folder text;
update users set folder = 'teacher_' || id where folder is null;
create unique index if not exists users_folder on users (folder);
create table if not exists invites (
  id          serial primary key,
  token_hash  text unique not null,
  role        text not null check (role in ('admin', 'teacher')),
  created_by  integer,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     integer
);
-- A link is either a join link (a new account) or a password reset link for
-- one existing account; neither works as the other.
alter table invites add column if not exists kind text not null default 'join';
alter table invites add column if not exists user_id integer;
create table if not exists sessions (
  token_hash  text primary key,
  user_id     integer not null references users(id),
  expires_at  timestamptz not null
);
create table if not exists classes (
  id       serial primary key,
  user_id  integer not null references users(id),
  subject  text not null,
  grade    text not null,
  term     integer,
  label    text not null
);
-- The classroom library: each source in 02_sources/, and its passages with
-- the page (or part) each came from. Search needs no key: Postgres full-text
-- search, in English and word-for-word ('simple') for any other language.
create table if not exists library_files (
  id           serial primary key,
  path         text unique not null,
  sha256       text not null,
  subject      text not null default '',
  grades       text[] not null default '{}',
  title        text,
  pages        integer,
  paged        boolean,
  added_by     text,
  added_by_id  integer,
  added_at     timestamptz not null default now()
);
create table if not exists library_passages (
  id         serial primary key,
  file_id    integer not null references library_files(id) on delete cascade,
  page       integer,
  part       integer,
  label      text not null,
  text       text not null,
  tsv        tsvector generated always as (to_tsvector('english', text) || to_tsvector('simple', text)) stored,
  embedding  real[]
);
create index if not exists library_passages_tsv on library_passages using gin (tsv);
create index if not exists library_passages_file on library_passages (file_id);`;

// The tables are set up once per version of SCHEMA. When they are current,
// nothing is changed and nothing is locked, so setting up again (each command
// does) never waits for, or deadlocks with, work that is writing. When they
// aren't, one process at a time applies SCHEMA, under a database-wide lock.
const SCHEMA_VERSION = require('crypto').createHash('sha256').update(SCHEMA).digest('hex').slice(0, 16);
const SCHEMA_LOCK = 7240201;
async function current(client) {
  const { rows } = await client.query("select to_regclass('kit_schema') is not null as t");
  if (!rows[0].t) return false;
  const v = await client.query('select version from kit_schema limit 1');
  return !!v.rows[0] && v.rows[0].version === SCHEMA_VERSION;
}
async function ensureSchema(pool = db()) {
  const client = await pool.connect();
  try {
    if (await current(client)) return;
    await client.query('select pg_advisory_lock($1)', [SCHEMA_LOCK]);
    try {
      if (await current(client)) return;
      await client.query(SCHEMA);
      await client.query('create table if not exists kit_schema (version text not null)');
      await client.query('delete from kit_schema');
      await client.query('insert into kit_schema (version) values ($1)', [SCHEMA_VERSION]);
    } finally { await client.query('select pg_advisory_unlock($1)', [SCHEMA_LOCK]); }
  } finally { client.release(); }
}

async function logCall(c) {
  await db().query(
    `insert into ai_calls (kind, target, provider, model, tokens_in, tokens_out, cost_usd, ok, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [c.kind, c.target, c.provider, c.model, c.tokensIn || 0, c.tokensOut || 0, c.cost || 0, !!c.ok, c.note || null]);
}

async function logRun(r) {
  await db().query(
    `insert into runs (kind, target, model, cost_usd, checks_passed, checks_failed, problems)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [r.kind, r.target, r.model, r.cost || 0, r.passed || 0, r.failed || 0, JSON.stringify(r.problems || [])]);
}

async function monthSpend() {
  const { rows } = await db().query(
    `select coalesce(sum(cost_usd),0)::float as usd, count(*)::int as calls
       from ai_calls where at >= date_trunc('month', now())`);
  return rows[0];
}

// Everything spent on AI since a moment (a run with RUN_LIMIT_USD).
async function spendSince(since) {
  const { rows } = await db().query('select coalesce(sum(cost_usd),0)::float as usd from ai_calls where at >= $1', [since]);
  return rows[0].usd;
}

async function approve(file, hash, by) {
  await db().query('insert into approvals (file, content_hash, approved_by) values ($1,$2,$3)', [file, hash, by]);
}

// The latest approval of a file, or null.
async function approvalOf(file) {
  const { rows } = await db().query(
    'select content_hash, approved_by, at from approvals where file = $1 order by at desc, id desc limit 1', [file]);
  return rows[0] || null;
}

async function spendByModel() {
  const { rows } = await db().query(
    `select model, count(*)::int as calls, sum(tokens_in)::int as tokens_in, sum(tokens_out)::int as tokens_out,
            coalesce(sum(cost_usd),0)::float as usd
       from ai_calls where ok and at >= date_trunc('month', now()) group by model order by usd desc`);
  return rows;
}

async function close() { if (pool) await pool.end(); pool = null; }

module.exports = { db, ensureSchema, logCall, logRun, monthSpend, spendSince, approve, approvalOf, spendByModel, close };

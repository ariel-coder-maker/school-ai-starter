// Setting up the database's tables is safe while other work is running (the
// engine starting while a command or n8n writes): once the tables are current,
// setting up again changes nothing and waits for nothing, so it can't
// deadlock.   node --test test/db.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const DB = require('../lib/db.js');

test.after(async () => { await DB.close(); });

test('setting up again, while others are writing, waits for nothing', async () => {
  await DB.ensureSchema();
  const other = new Client({ connectionString: process.env.DATABASE_URL });
  await other.connect();
  try {
    await other.query('begin');
    for (const t of ['users', 'invites', 'library_files', 'library_passages']) await other.query(`lock table ${t} in row exclusive mode`);
    const done = await Promise.race([
      DB.ensureSchema().then(() => 'done'),
      new Promise(r => setTimeout(() => r('still waiting'), 3000)),
    ]);
    assert.equal(done, 'done');
  } finally {
    await other.query('rollback').catch(() => {});
    await other.end();
  }
});

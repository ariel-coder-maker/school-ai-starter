// People and roles: the school always keeps one admin, and a password reset
// link works once, for one person. Runs in its own schema, so "the only admin"
// really is the only one.   node --test test/people.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');

const SCHEMA = `pp_${Date.now().toString(36)}`;
const BASE_URL = process.env.DATABASE_URL;
process.env.DATABASE_URL = `${BASE_URL}${BASE_URL.includes('?') ? '&' : '?'}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;
const DB = require('../lib/db.js');
const auth = require('../lib/auth.js');

const PASSWORD = 'correct horse battery';
async function person(role, name) {
  const { token } = await auth.createInvite({ role });
  return auth.acceptInvite(token, { name, password: PASSWORD });
}

test.before(async () => {
  const c = new Client({ connectionString: BASE_URL });
  await c.connect(); await c.query(`create schema ${SCHEMA}`); await c.end();
  await DB.ensureSchema();
});
test.after(async () => {
  await DB.close();
  const c = new Client({ connectionString: BASE_URL });
  await c.connect(); await c.query(`drop schema ${SCHEMA} cascade`); await c.end();
});

test('the school always keeps one admin', async () => {
  const a = await person('admin', 'Only Admin');
  const t = await person('teacher', 'A Teacher');
  await assert.rejects(auth.setDisabled(a.id, true), /keep one admin/);
  await assert.rejects(auth.setRole(a.id, 'teacher'), /keep one admin/);
  await auth.setDisabled(t.id, true);
  await auth.setDisabled(t.id, false);
  const b = await person('admin', 'Second Admin');
  await auth.setRole(a.id, 'teacher');
  assert.equal((await auth.listUsers()).find(u => u.id === a.id).role, 'teacher');
  await assert.rejects(auth.setDisabled(b.id, true), /keep one admin/);
  await assert.rejects(auth.setRole(b.id, 'teacher'), /keep one admin/);
  await assert.rejects(auth.setRole(t.id, 'owner'), /admin or a teacher/);
  await auth.setRole(t.id, 'admin');
  await auth.setDisabled(b.id, true);
  assert.equal(await auth.countUsers('admin'), 1);
});

test('a reset link works once, for one person', async () => {
  const t = await person('teacher', 'Reset Teacher');
  const before = await auth.login('Reset Teacher', PASSWORD);
  const { token } = await auth.createReset(t.id, {});
  assert.equal((await auth.checkReset(token)).name, 'Reset Teacher');
  assert.equal(await auth.checkInvite(token), null, 'a reset link is not a join link');
  await assert.rejects(auth.acceptInvite(token, { name: 'Someone New', password: PASSWORD }), /expired|already used/);
  await auth.acceptReset(token, { password: 'a brand new pass phrase' });
  assert.equal(await auth.userFromToken(before.token), null, 'old sessions end');
  await assert.rejects(auth.login('Reset Teacher', PASSWORD));
  assert.ok((await auth.login('Reset Teacher', 'a brand new pass phrase')).token);
  await assert.rejects(auth.acceptReset(token, { password: 'another pass phrase' }), /expired|already used/);
  const join = await auth.createInvite({ role: 'teacher' });
  await assert.rejects(auth.acceptReset(join.token, { password: 'another pass phrase' }), /expired|already used/);
  const old = await auth.createReset(t.id, { hours: -1 });
  await assert.rejects(auth.acceptReset(old.token, { password: 'another pass phrase' }), /expired|already used/);
  await assert.rejects(auth.acceptReset((await auth.createReset(t.id, {})).token, { password: 'short' }), /at least/);
});

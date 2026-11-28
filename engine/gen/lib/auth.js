// Accounts, invites, sessions and classes.
//
// People join only by invite link: the admin's link comes from first_run.js,
// teachers' links from the admin. A link works once and expires. Passwords are
// stored scrypt-hashed; tokens are stored only as their sha256, so a copy of
// the database can't be used to sign in. Accounts and classes live in the
// database, never in the kit folder, which a school may share.
'use strict';
const crypto = require('crypto');
const DB = require('./db.js');
const kit = require('./kit.js');
const { Refused } = require('../step.js');

const SESSION_COOKIE = 'kit_session';
const SESSION_HOURS = 12;
const MIN_PASSWORD = 10;
const BAD_LOGIN = "That name and password don't match.";
const BAD_INVITE = 'This invite link has expired or was already used. Ask your school admin for a new one.';

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(plain), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(plain, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(plain), Buffer.from(salt, 'base64'), want.length);
  return crypto.timingSafeEqual(got, want);
}

const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

async function createInvite({ role, createdBy = null, days = 7 }) {
  if (!['admin', 'teacher'].includes(role)) throw new Refused('An invite is for an admin or a teacher.');
  const token = newToken();
  await DB.db().query(
    `insert into invites (token_hash, role, created_by, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))`,
    [tokenHash(token), role, createdBy, days]);
  return { token };
}

async function checkInvite(token) {
  const { rows } = await DB.db().query(
    "select role from invites where token_hash = $1 and kind = 'join' and used_at is null and expires_at > now()", [tokenHash(token)]);
  return rows[0] ? { role: rows[0].role } : null;
}

async function acceptInvite(token, { name, password }) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 60) throw new Refused('Your name must be 2 to 60 characters.');
  if (String(password || '').length < MIN_PASSWORD) throw new Refused(`Your password must be at least ${MIN_PASSWORD} characters.`);
  if (!(await checkInvite(token))) throw new Refused(BAD_INVITE);
  const taken = await DB.db().query('select 1 from users where lower(name) = lower($1)', [clean]);
  if (taken.rows.length) throw new Refused(`The name "${clean}" is already taken. Add a surname or initial.`);
  const client = await DB.db().connect();
  try {
    await client.query('begin');
    const claimed = await client.query(
      `update invites set used_at = now() where token_hash = $1 and kind = 'join' and used_at is null and expires_at > now() returning id, role`,
      [tokenHash(token)]);
    if (!claimed.rows.length) throw new Refused(BAD_INVITE);
    const user = await client.query(
      `insert into users (name, role, password_hash, folder) values ($1, $2, $3, 'pending_' || md5(random()::text))
       returning id, name, role`,
      [clean, claimed.rows[0].role, hashPassword(password)]);
    const u = user.rows[0];
    // The folder is the name's slug when that's free; otherwise (a look-alike
    // name, or a name with no Latin letters) it gets the account's number.
    const base = kit.slug(clean);
    const free = base && !(await client.query('select 1 from users where folder = $1', [base])).rows.length;
    u.folder = free ? base : base ? `${base}_${u.id}` : `teacher_${u.id}`;
    await client.query('update users set folder = $1 where id = $2', [u.folder, u.id]);
    await client.query('update invites set used_by = $1 where id = $2', [u.id, claimed.rows[0].id]);
    await client.query('commit');
    return u;
  } catch (e) {
    await client.query('rollback');
    if (e.code === '23505') throw new Refused(`The name "${clean}" is already taken. Add a surname or initial.`);
    throw e;
  } finally { client.release(); }
}

async function login(name, password) {
  const { rows } = await DB.db().query(
    'select id, name, role, folder, password_hash, disabled from users where lower(name) = lower($1)', [String(name || '').trim().replace(/\s+/g, ' ')]);
  const u = rows[0];
  if (!u || u.disabled || !verifyPassword(password, u.password_hash)) throw new Refused(BAD_LOGIN);
  const token = newToken();
  await DB.db().query(
    `insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(hours => $3))`,
    [tokenHash(token), u.id, SESSION_HOURS]);
  return { token, user: { id: u.id, name: u.name, role: u.role, folder: u.folder } };
}

async function userFromToken(token) {
  if (!token) return null;
  const { rows } = await DB.db().query(
    `select u.id, u.name, u.role, u.folder from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now() and not u.disabled`, [tokenHash(token)]);
  return rows[0] || null;
}

async function logout(token) {
  await DB.db().query('delete from sessions where token_hash = $1', [tokenHash(token)]);
}

async function countUsers(role) {
  const { rows } = await DB.db().query('select count(*)::int as n from users where role = $1 and not disabled', [role]);
  return rows[0].n;
}

async function listUsers() {
  const { rows } = await DB.db().query('select id, name, role, disabled, created_at from users order by role, name');
  return rows;
}

// The school must always keep one admin who can sign in.
const KEEP_ADMIN = 'The school must always keep one admin who can sign in. Make someone else an admin first.';
async function isLastAdmin(id) {
  const { rows } = await DB.db().query('select role, disabled from users where id = $1', [id]);
  return rows[0] && rows[0].role === 'admin' && !rows[0].disabled && (await countUsers('admin')) <= 1;
}

async function setDisabled(id, disabled) {
  if (disabled && await isLastAdmin(id)) throw new Refused(KEEP_ADMIN);
  await DB.db().query('update users set disabled = $2 where id = $1', [id, !!disabled]);
  if (disabled) await DB.db().query('delete from sessions where user_id = $1', [id]);
}

async function setRole(id, role) {
  if (!['admin', 'teacher'].includes(role)) throw new Refused('A role is admin or a teacher.');
  if (role === 'teacher' && await isLastAdmin(id)) throw new Refused(KEEP_ADMIN);
  const { rowCount } = await DB.db().query('update users set role = $2 where id = $1', [id, role]);
  if (!rowCount) throw new Refused('There is no such account.');
}

// A one-use link that lets one person choose a new password. Using it signs
// them out everywhere. It can't be used to make a new account.
async function createReset(id, { by = null, hours = 24 } = {}) {
  const { rows } = await DB.db().query('select role from users where id = $1', [id]);
  if (!rows[0]) throw new Refused('There is no such account.');
  const token = newToken();
  await DB.db().query(
    `insert into invites (token_hash, role, created_by, expires_at, kind, user_id)
     values ($1, $2, $3, now() + make_interval(hours => $4), 'reset', $5)`,
    [tokenHash(token), rows[0].role, by, hours, id]);
  return { token };
}

async function checkReset(token) {
  const { rows } = await DB.db().query(
    `select u.name from invites i join users u on u.id = i.user_id
      where i.token_hash = $1 and i.kind = 'reset' and i.used_at is null and i.expires_at > now()`, [tokenHash(token)]);
  return rows[0] ? { name: rows[0].name } : null;
}

async function acceptReset(token, { password }) {
  if (String(password || '').length < MIN_PASSWORD) throw new Refused(`Your password must be at least ${MIN_PASSWORD} characters.`);
  const client = await DB.db().connect();
  try {
    await client.query('begin');
    const claimed = await client.query(
      `update invites set used_at = now() where token_hash = $1 and kind = 'reset' and used_at is null and expires_at > now()
       returning user_id`, [tokenHash(token)]);
    if (!claimed.rows.length) throw new Refused('This reset link has expired or was already used. Ask your school admin for a new one.');
    const id = claimed.rows[0].user_id;
    const u = await client.query('update users set password_hash = $2 where id = $1 returning id, name, role', [id, hashPassword(password)]);
    await client.query('update invites set used_by = $1 where token_hash = $2', [id, tokenHash(token)]);
    await client.query('delete from sessions where user_id = $1', [id]);
    await client.query('commit');
    return u.rows[0];
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally { client.release(); }
}

async function listClasses(userId) {
  const { rows } = await DB.db().query(
    'select id, subject, grade, term, label from classes where user_id = $1 order by label', [userId]);
  return rows;
}

async function addClass(userId, { subject, grade, term, label }) {
  if (!subject || !grade || !label) throw new Refused('A class needs a subject, a grade and a name.');
  const { rows } = await DB.db().query(
    'insert into classes (user_id, subject, grade, term, label) values ($1, $2, $3, $4, $5) returning id, subject, grade, term, label',
    [userId, String(subject), String(grade), term ? Number(term) : null, String(label)]);
  return rows[0];
}

async function deleteClass(userId, id) {
  await DB.db().query('delete from classes where id = $1 and user_id = $2', [id, userId]);
}

module.exports = {
  SESSION_COOKIE, SESSION_HOURS, MIN_PASSWORD,
  hashPassword, verifyPassword, tokenHash,
  createInvite, checkInvite, acceptInvite, login, userFromToken, logout,
  countUsers, listUsers, setDisabled, setRole, createReset, checkReset, acceptReset, listClasses, addClass, deleteClass,
};

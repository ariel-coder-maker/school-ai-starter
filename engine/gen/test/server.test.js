// The two ports: the teacher port (sign-in required) and n8n's internal port.
//   node --test test/server.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The real kit folder must never be touched by these tests: they run against a
// throwaway copy holding only the templates and the engine's settings.
const REAL_KIT = path.resolve(__dirname, '..', '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-server-'));
fs.cpSync(path.join(REAL_KIT, '00_school', '_templates'), path.join(TMP, '00_school', '_templates'), { recursive: true });
fs.cpSync(path.join(REAL_KIT, 'engine', 'config'), path.join(TMP, 'engine', 'config'), { recursive: true });
for (const d of ['01_curriculum/_template', 'tracks', '04_prompts']) {
  fs.cpSync(path.join(REAL_KIT, d), path.join(TMP, d), { recursive: true });
}
fs.mkdirSync(path.join(TMP, '02_sources'), { recursive: true });
fs.writeFileSync(path.join(TMP, '02_sources', 'our_framework.md'),
  '# Our framework\n\n## Objectives\n- K Knowing and explaining: K.1, K.2\n- I Investigating: I.1, I.2\n- C Communicating: C.1\n');
process.env.KIT_DIR = TMP;
process.env.BACKUP_DIR = path.join(TMP, '.backups-outside-kit');
process.env.ENGINE_PRACTICE = '1';

const DB = require('../lib/db.js');
const auth = require('../lib/auth.js');
const { createServers, internalPort, startupNotes } = require('../server.js');

const realVersions = () => { try { return fs.readdirSync(path.join(REAL_KIT, '00_school', '.versions')).length; } catch (e) { return 0; } };
const VERSIONS_BEFORE = realVersions();

const RUN = `s${Date.now().toString(36)}`;
const PASSWORD = 'correct horse battery';
let pub; let internal; let servers;

test.before(async () => {
  await DB.ensureSchema();
  servers = createServers();
  await new Promise(r => servers.public.listen(0, '127.0.0.1', r));
  await new Promise(r => servers.internal.listen(0, '127.0.0.1', r));
  pub = `http://127.0.0.1:${servers.public.address().port}`;
  internal = `http://127.0.0.1:${servers.internal.address().port}`;
});
test.after(async () => {
  servers.public.closeAllConnections(); servers.internal.closeAllConnections();
  servers.public.close(); servers.internal.close();
  const mine = `select id from users where name like '% ${RUN}'`;
  await DB.db().query(`delete from sessions where user_id in (${mine})`);
  await DB.db().query(`delete from classes where user_id in (${mine})`);
  await DB.db().query(`delete from invites where used_by in (${mine}) or created_by in (${mine})`);
  await DB.db().query(`delete from users where name like '% ${RUN}'`);
  await DB.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

async function call(base, method, path, { body, cookie, type = 'application/json' } = {}) {
  const res = await fetch(base + path, {
    method, headers: { ...(body !== undefined ? { 'Content-Type': type } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

async function join(role) {
  const { token } = await auth.createInvite({ role });
  const r = await call(pub, 'POST', '/api/join', { body: { token, name: `${role} ${Math.random().toString(36).slice(2, 6)} ${RUN}`, password: PASSWORD } });
  assert.equal(r.status, 200, r.text);
  return { ...r.json, cookie: r.cookie, token };
}

test('every response forbids inline scripts and content sniffing', async () => {
  for (const path of ['/', '/app.js', '/api/me']) {
    const r = await fetch(pub + path);
    const csp = r.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/, path);
    assert.match(csp, /script-src 'self'(;|$)/, path);
    assert.doesNotMatch(csp, /unsafe-inline/, path);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
  }
});

test('health is open on both ports', async () => {
  assert.equal((await call(pub, 'GET', '/health')).status, 200);
  assert.equal((await call(internal, 'GET', '/health')).status, 200);
});

test('the teacher port needs a session', async () => {
  const r = await call(pub, 'POST', '/api/step', { body: {} });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, 'Please sign in.');
  assert.equal((await call(pub, 'GET', '/api/status')).status, 401);
});

test('a write without JSON is refused', async () => {
  assert.equal((await call(pub, 'POST', '/api/login', { body: 'name=x', type: 'application/x-www-form-urlencoded' })).status, 415);
});

test('joining by invite signs you in, with a safe cookie', async () => {
  const admin = await join('admin');
  assert.equal(admin.role, 'admin');
  const me = await call(pub, 'GET', '/api/me', { cookie: admin.cookie });
  assert.equal(me.json.role, 'admin');
  const raw = await fetch(pub + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: admin.name, password: PASSWORD }) });
  assert.match(raw.headers.get('set-cookie'), /kit_session=.+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200/);
});

test('a used invite link is refused', async () => {
  const t = await join('teacher');
  const again = await call(pub, 'POST', '/api/join', { body: { token: t.token, name: `Again ${RUN}`, password: PASSWORD } });
  assert.notEqual(again.status, 200);
  assert.match(again.json.error, /expired or was already used/);
  assert.equal((await call(pub, 'GET', `/api/invite/${t.token}`)).status, 404);
});

test('a teacher cannot do admin things; the admin can', async () => {
  const admin = await join('admin');
  const teacher = await join('teacher');
  const school = await call(pub, 'GET', '/api/school', { cookie: teacher.cookie });
  assert.equal(school.status, 200);
  const cal = school.json.find(f => f.name === 'calendar.md');
  const put = (who) => call(pub, 'PUT', '/api/school/calendar.md', { cookie: who.cookie, body: { text: cal.text } });
  const t = await put(teacher);
  assert.equal(t.status, 403);
  assert.equal(t.json.error, 'Only the school admin can do that.');
  assert.equal((await put(admin)).status, 200);
  assert.equal((await call(pub, 'POST', '/api/invites', { cookie: teacher.cookie, body: { role: 'teacher' } })).status, 403);
  const inv = await call(pub, 'POST', '/api/invites', { cookie: admin.cookie, body: { role: 'teacher' } });
  assert.match(inv.json.link, /\/#\/join\/[A-Za-z0-9_-]{20,}$/);
  assert.equal((await call(pub, 'GET', '/api/users', { cookie: teacher.cookie })).status, 403);
});

test('a teacher knows their own folder, and a name typed with extra spaces still signs in', async () => {
  const { token } = await auth.createInvite({ role: 'teacher' });
  const r = await call(pub, 'POST', '/api/join', { body: { token, name: `Ana  Smith   ${RUN}`, password: PASSWORD } });
  assert.equal(r.status, 200, r.text);
  const me = await call(pub, 'GET', '/api/me', { cookie: r.cookie });
  assert.match(me.json.folder, /^[a-z0-9_]+$/);
});

test('classes are per teacher', async () => {
  const a = await join('teacher');
  const b = await join('teacher');
  const made = await call(pub, 'POST', '/api/classes', { cookie: a.cookie, body: { subject: 'science', grade: 'Grade 7', term: 1, label: '7B' } });
  assert.equal(made.status, 200);
  assert.equal((await call(pub, 'GET', '/api/classes', { cookie: b.cookie })).json.length, 0);
  assert.equal((await call(pub, 'GET', '/api/classes', { cookie: a.cookie })).json.length, 1);
});

test('the internal port answers n8n without a session, and only its own routes', async () => {
  assert.equal((await call(internal, 'GET', '/api/status')).status, 200);
  assert.equal((await call(internal, 'GET', '/api/users')).status, 404);
  // Marking a framework checked needs a named person: never through n8n.
  assert.equal((await call(internal, 'POST', '/api/curriculum/science/verify', { body: {} })).status, 404);
  assert.equal((await call(internal, 'POST', '/api/users/1/disable', { body: {} })).status, 404);
  const noBy = await call(internal, 'POST', '/api/approve', { body: { file: '01_curriculum/x/1_outline.md' } });
  assert.equal(noBy.status, 409);
  assert.match(noBy.json.error, /who is approving/);
});

test('the internal port starts only when it is switched on', () => {
  assert.equal(internalPort({}), null);
  assert.equal(internalPort({ ENGINE_INTERNAL_PORT: '' }), null);
  assert.equal(internalPort({ ENGINE_INTERNAL_PORT: '3001' }), 3001);
});

test('starting with no admin says how to make one', () => {
  assert.ok(startupNotes(0).some(l => /first_run\.js/.test(l)));
  assert.equal(startupNotes(1).some(l => /first_run\.js/.test(l)), false);
});

const setProgram = (answer) => fs.writeFileSync(path.join(TMP, '00_school', 'school_profile.md'),
  `# School profile\n\n| # | Question | Answer |\n|---|---|---|\n| A8 | Program | ${answer} |\n`);

test('a teacher can read the curriculum list but not change it', async () => {
  setProgram('IGCSE');
  const teacher = await join('teacher');
  const get = await call(pub, 'GET', '/api/curriculum', { cookie: teacher.cookie });
  assert.equal(get.status, 200);
  assert.equal(get.json.program, 'general');
  assert.ok(get.json.sources.includes('our_framework.md'));
  const c = { cookie: teacher.cookie };
  const subj = `chem_${RUN}`;
  assert.equal((await call(pub, 'POST', '/api/curriculum/pack', { ...c, body: { subject: subj, group: 'sciences' } })).status, 403);
  assert.equal((await call(pub, 'POST', '/api/curriculum/load', { ...c, body: { subject: subj, from: '02_sources/our_framework.md' } })).status, 403);
  assert.equal((await call(pub, 'PUT', `/api/curriculum/${subj}/framework`, { ...c, body: { text: 'x' } })).status, 403);
  assert.equal((await call(pub, 'POST', `/api/curriculum/${subj}/verify`, { ...c, body: {} })).status, 403);
});

test('the admin loads, edits and verifies', async () => {
  setProgram('IGCSE');
  const admin = await join('admin');
  const c = { cookie: admin.cookie };
  const subj = `chem_${RUN}`;
  const loaded = await call(pub, 'POST', '/api/curriculum/load', { ...c, body: { subject: subj, from: '02_sources/our_framework.md' } });
  assert.equal(loaded.status, 200, loaded.text);
  const listed = (await call(pub, 'GET', '/api/curriculum', c)).json.subjects.find(s => s.subject === subj);
  assert.equal(listed.status, 'UNVERIFIED');
  const fw = (await call(pub, 'GET', `/api/curriculum/${subj}/framework`, c)).json.text;
  assert.match(fw, /UNVERIFIED/);
  const edited = await call(pub, 'PUT', `/api/curriculum/${subj}/framework`, { ...c, body: { text: fw } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal((await call(pub, 'POST', '/api/curriculum/pack', { ...c, body: { subject: subj, group: 'sciences' } })).status, 409);
  const v = await call(pub, 'POST', `/api/curriculum/${subj}/verify`, { ...c, body: {} });
  assert.equal(v.status, 200, v.text);
  assert.equal(v.json.by, admin.name);
  assert.equal((await call(pub, 'GET', '/api/curriculum', c)).json.subjects.find(s => s.subject === subj).status, 'VERIFIED');
  // Saved as the editor shows it, VERIFIED status line and all: still back to not checked.
  const checked = (await call(pub, 'GET', `/api/curriculum/${subj}/framework`, c)).json.text;
  assert.match(checked, /\*\*Status:\*\* VERIFIED/);
  const again = await call(pub, 'PUT', `/api/curriculum/${subj}/framework`, { ...c, body: { text: checked } });
  assert.equal(again.status, 200);
  assert.equal((await call(pub, 'GET', '/api/curriculum', c)).json.subjects.find(s => s.subject === subj).status, 'UNVERIFIED');
});

test('packGroups only for an IB MYP school', async () => {
  const teacher = await join('teacher');
  setProgram('IGCSE');
  assert.deepEqual((await call(pub, 'GET', '/api/curriculum', { cookie: teacher.cookie })).json.packGroups, []);
  setProgram('IB MYP');
  assert.ok((await call(pub, 'GET', '/api/curriculum', { cookie: teacher.cookie })).json.packGroups.includes('sciences'));
});

test('the real kit folder was not touched', () => {
  assert.equal(realVersions(), VERSIONS_BEFORE);
});

// ── The classroom library ───────────────────────────────────────────────────
const LIB = `lib_${RUN}`;
fs.mkdirSync(path.join(TMP, '01_curriculum', LIB), { recursive: true });
const NOTES = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample_notes.docx')).toString('base64');
const b64 = (s) => Buffer.from(s).toString('base64');
const libRows = async () => (await DB.db().query('select path, added_by from library_files where path like $1', [`%${LIB}%`])).rows;
test.after(async () => { await DB.db().query('delete from library_files where path like $1', [`%${RUN}%`]).catch(() => {}); });

const walkAll = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walkAll(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('a teacher uploads, lists and searches the library', async () => {
  const t = await join('teacher');
  const up = await call(pub, 'POST', '/api/library/upload', { cookie: t.cookie, body: { subject: LIB, name: 'sample_notes.docx', data: NOTES, grades: 'Grade 7, Grade 8' } });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.path, `02_sources/${LIB}/sample_notes.docx`);
  const list = await call(pub, 'GET', `/api/library?subject=${LIB}`, { cookie: t.cookie });
  const row = list.json.find(f => f.path === up.json.path);
  assert.deepEqual(row.grades, ['Grade 7', 'Grade 8']);
  assert.equal(row.addedBy, t.name);
  const s = await call(pub, 'GET', `/api/library/search?q=${encodeURIComponent('balanced forces cancel out')}&subject=${LIB}`, { cookie: t.cookie });
  assert.equal(s.status, 200, s.text);
  assert.equal(s.json.results.find(r => r.path === up.json.path).label, 'p. 2');
});

test('an upload stays inside 02_sources/<subject>/', async () => {
  const t = await join('teacher');
  const before = new Set(walkAll(TMP));
  const up = (name, subject = LIB) => call(pub, 'POST', '/api/library/upload',
    { cookie: t.cookie, body: { subject, name, data: b64(`# Notes\n\nA page about inclined planes and ramps, called ${name}.\n`) } });
  assert.equal((await up('../../00_school/x.md')).json.path, `02_sources/${LIB}/x.md`);
  assert.equal((await up('C:\\temp\\y.txt')).json.path, `02_sources/${LIB}/y.txt`);
  assert.equal((await up('Notes été 1.md')).json.path, `02_sources/${LIB}/Notes_ete_1.md`);
  assert.equal((await up('virus.exe')).status, 409);
  assert.equal((await up('z.md', '../00_school')).status, 409);
  const added = walkAll(TMP).filter(f => !before.has(f)).map(f => path.relative(TMP, f).split(path.sep).join('/'));
  assert.ok(added.length >= 3);
  assert.ok(added.every(f => f.startsWith(`02_sources/${LIB}/`)), added.join(', '));
});

test('a body over the limit is refused plainly', async () => {
  const t = await join('teacher');
  const big = await call(pub, 'POST', '/api/classes', { cookie: t.cookie, body: { label: 'x'.repeat(1.1e6) } });
  assert.equal(big.status, 413);
  const huge = await call(pub, 'POST', '/api/library/upload', { cookie: t.cookie,
    body: { subject: LIB, name: 'huge.txt', data: Buffer.alloc(16 * 1024 * 1024, 'a').toString('base64') } });
  assert.equal(huge.status, 409, huge.text.slice(0, 200));
  assert.match(huge.json.error, /15 MB/);
});

test('only the admin or the person who added a source can remove it', async () => {
  const owner = await join('teacher');
  const other = await join('teacher');
  const admin = await join('admin');
  const up = async (name) => (await call(pub, 'POST', '/api/library/upload', { cookie: owner.cookie,
    body: { subject: LIB, name, data: b64(`# ${name}\n\nA page about pulleys and levers for ${name}.\n`) } })).json;
  const a = await up('mine.md');
  const b = await up('admins.md');
  const del = (who, id) => call(pub, 'DELETE', `/api/library/${id}`, { cookie: who.cookie, body: {} });
  assert.equal((await del(other, a.id)).status, 403);
  assert.equal((await call(internal, 'DELETE', `/api/library/${a.id}`, { body: {} })).status, 404);
  assert.equal((await del(owner, a.id)).status, 200);
  assert.equal((await del(admin, b.id)).status, 200);
  assert.equal((await libRows()).some(r => /mine\.md|admins\.md/.test(r.path)), false);
});

test('n8n can upload and search on the internal port', async () => {
  const up = await call(internal, 'POST', '/api/library/upload',
    { body: { subject: LIB, name: 'from_n8n.md', data: b64('# n8n\n\nA page about hydraulic jacks lifting cars.\n'), by: 'n8n form' } });
  assert.equal(up.status, 200, up.text);
  // A name typed into an n8n form isn't a signed-in person, and says so.
  assert.equal((await libRows()).find(r => r.path.endsWith('from_n8n.md')).added_by, 'n8n form (via n8n)');
  const s = await call(internal, 'GET', '/api/library/search?q=hydraulic%20jacks');
  assert.ok(s.json.results.some(r => r.path.endsWith('from_n8n.md')));
});

test('the command and the API give the same search', async () => {
  const t = await join('teacher');
  await call(pub, 'POST', '/api/library/upload', { cookie: t.cookie, body: { subject: LIB, name: 'parity.md', data: b64('# Parity\n\nA page about balanced seesaws in the playground.\n') } });
  const api = (await call(pub, 'GET', `/api/library/search?q=balanced%20seesaws&subject=${LIB}`, { cookie: t.cookie })).json;
  const out = require('child_process').execFileSync('node', ['library.js', 'search', 'balanced seesaws', '--subject', LIB, '--json'],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, KIT_DIR: TMP }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), api);
  assert.ok(api.results.length > 0);
});

test('a body dropped part way still ends its request', async () => {
  const { readBody } = require('../server.js');
  const { EventEmitter } = require('events');
  const req = new EventEmitter();
  req.destroy = () => req.emit('close');
  const done = readBody(req, 10);
  req.emit('data', Buffer.alloc(40e6));
  req.emit('data', Buffer.alloc(40e6));
  await assert.rejects(Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('still waiting')), 2000))]), /too large/);
});

// ── Student feedback ────────────────────────────────────────────────────────
const FB_SUBJ = `fb_${RUN}`;
const FB_UNIT = 'u1';
const FB_DIR = `01_curriculum/${FB_SUBJ}/units/${FB_UNIT}`;
fs.mkdirSync(path.join(TMP, FB_DIR), { recursive: true });
fs.copyFileSync(path.join(__dirname, '..', 'practice', 'assessment.md'), path.join(TMP, FB_DIR, '3_assessment.md'));
fs.copyFileSync(path.join(__dirname, '..', 'practice', 'rubric.md'), path.join(TMP, FB_DIR, '3_rubric.md'));
const studentWork = (on) => fs.writeFileSync(path.join(TMP, '00_school', 'student_work.md'),
  `# Student work\n\n| Setting | Value |\n|---|---|\n| Feedback on student work | ${on} |\n| Providers that may see student work | local |\n| Keep student work for (days) | 30 |\n`);
const fbq = `subject=${FB_SUBJ}&unit=${FB_UNIT}`;
const fbBody = (code, extra = {}) => ({ subject: FB_SUBJ, unit: FB_UNIT, code, text: 'The cart keeps a steady speed because the forces are balanced.', ...extra });
test.after(async () => {
  await DB.db().query('delete from approvals where file like $1', [`%${FB_SUBJ}%`]).catch(() => {});
  await DB.db().query('delete from runs where target like $1', [`%${FB_SUBJ}%`]).catch(() => {});
  await DB.db().query('delete from ai_calls where target like $1', [`%${FB_SUBJ}%`]).catch(() => {});
});
let fbReady = false;
async function fbSetup() {
  if (fbReady) return;
  const kit = require('../lib/kit.js');
  for (const f of ['3_assessment.md', '3_rubric.md']) await DB.approve(`${FB_DIR}/${f}`, kit.approvalHash(kit.read(`${FB_DIR}/${f}`)), 'T');
  fbReady = true;
}

test('feedback is off until the admin turns it on', async () => {
  await fbSetup();
  studentWork('no');
  const t = await join('teacher');
  assert.equal((await call(pub, 'GET', '/api/feedback/settings', { cookie: t.cookie })).json.enabled, false);
  const r = await call(pub, 'POST', '/api/feedback/submit', { cookie: t.cookie, body: fbBody('7B-01') });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /turned on/);
});

test('a teacher submits and drafts, then approves and exports', async () => {
  await fbSetup();
  studentWork('yes');
  const t = await join('teacher');
  assert.equal((await call(pub, 'POST', '/api/feedback/submit', { cookie: t.cookie, body: fbBody('7B-11') })).status, 200);
  const d = await call(pub, 'POST', '/api/feedback/draft', { cookie: t.cookie, body: fbBody('7B-11') });
  assert.equal(d.status, 200, d.text);
  assert.equal(d.json.failed, 0);
  const list = (await call(pub, 'GET', `/api/feedback?${fbq}`, { cookie: t.cookie })).json;
  assert.equal(list.find(i => i.code === '7B-11').state, 'draft');
  assert.equal((await call(pub, 'POST', '/api/approve', { cookie: t.cookie, body: { file: d.json.file } })).status, 200);
  const ex = await call(pub, 'GET', `/api/feedback/export?${fbq}`, { cookie: t.cookie });
  assert.equal(ex.status, 200);
  assert.match(ex.text, /^code,criterion,level,done well,next step/);
  assert.match(ex.text, /\n7B-11,/);
});

test("a teacher sees only their own students' work", async () => {
  await fbSetup();
  studentWork('yes');
  const owner = await join('teacher');
  const other = await join('teacher');
  const admin = await join('admin');
  await call(pub, 'POST', '/api/feedback/submit', { cookie: owner.cookie, body: fbBody('7B-21') });
  const d = (await call(pub, 'POST', '/api/feedback/draft', { cookie: owner.cookie, body: fbBody('7B-21') })).json;
  assert.equal((await call(pub, 'GET', `/api/feedback?${fbq}`, { cookie: other.cookie })).json.some(i => i.code === '7B-21'), false);
  assert.equal((await call(pub, 'GET', `/api/file?path=${encodeURIComponent(d.file)}`, { cookie: other.cookie })).status, 403);
  assert.equal((await call(pub, 'GET', `/api/file?path=${encodeURIComponent(d.file)}`, { cookie: owner.cookie })).status, 200);
  assert.equal((await call(pub, 'POST', '/api/approve', { cookie: other.cookie, body: { file: d.file } })).status, 403);
  assert.equal((await call(pub, 'POST', '/api/feedback/draft', { cookie: other.cookie, body: fbBody('7B-21') })).status, 403);
  const taken = await call(pub, 'POST', '/api/feedback/submit', { cookie: other.cookie, body: fbBody('7B-21') });
  assert.equal(taken.status, 409);
  assert.match(taken.json.error, /already used/);
  assert.equal((await call(internal, 'POST', '/api/feedback/submit', { body: fbBody('7B-21', { by: 'n8n form' }) })).status, 409);
  assert.equal((await call(pub, 'GET', `/api/file?path=${encodeURIComponent(d.file)}`, { cookie: owner.cookie })).status, 200);
  const all = (await call(pub, 'GET', `/api/feedback?${fbq}`, { cookie: admin.cookie })).json;
  assert.ok(all.some(i => i.code === '7B-21') && all.some(i => i.code === '7B-11'));
});

test('n8n can submit and draft, never export', async () => {
  await fbSetup();
  studentWork('yes');
  assert.equal((await call(internal, 'POST', '/api/feedback/submit', { body: fbBody('7B-31', { by: 'n8n form' }) })).status, 200);
  const d = await call(internal, 'POST', '/api/feedback/draft', { body: fbBody('7B-31') });
  assert.equal(d.status, 200, d.text);
  assert.equal((await call(internal, 'GET', `/api/feedback/export?${fbq}`)).status, 404);
  assert.equal((await call(internal, 'POST', '/api/approve', { body: { file: d.json.file, by: 'x' } })).status, 403);
  assert.equal((await call(internal, 'GET', `/api/file?path=${encodeURIComponent(d.json.file)}`)).status, 403);
  // n8n can't draft work a teacher submitted.
  assert.equal((await call(internal, 'POST', '/api/feedback/draft', { body: fbBody('7B-11') })).status, 403);
});

test('the command and the API list the same work', async () => {
  await fbSetup();
  studentWork('yes');
  const admin = await join('admin');
  const api = (await call(pub, 'GET', `/api/feedback?${fbq}`, { cookie: admin.cookie })).json;
  const out = require('child_process').execFileSync('node', ['feedback.js', 'list', '--subject', FB_SUBJ, '--unit', FB_UNIT, '--json'],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, KIT_DIR: TMP }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), api);
  assert.ok(api.length >= 3);
});

test("a file's page says whether it is a draft or approved, whatever kind of file it is", async () => {
  await fbSetup();
  studentWork('yes');
  const t = await join('teacher');
  await call(pub, 'POST', '/api/feedback/submit', { cookie: t.cookie, body: fbBody('7B-41') });
  const d = (await call(pub, 'POST', '/api/feedback/draft', { cookie: t.cookie, body: fbBody('7B-41') })).json;
  const before = (await call(pub, 'GET', `/api/file?path=${encodeURIComponent(d.file)}`, { cookie: t.cookie })).json;
  assert.equal(before.state.state, 'draft');
  await call(pub, 'POST', '/api/approve', { cookie: t.cookie, body: { file: d.file } });
  const after = (await call(pub, 'GET', `/api/file?path=${encodeURIComponent(d.file)}`, { cookie: t.cookie })).json;
  assert.equal(after.state.state, 'approved');
});

// ── Planner export ──────────────────────────────────────────────────────────
test('a teacher exports an approved lesson as CSV and as text', async () => {
  fs.copyFileSync(path.join(REAL_KIT, 'examples', 'sample_school', '00_school', 'assessment.md'), path.join(TMP, '00_school', 'assessment.md'));
  const kit = require('../lib/kit.js');
  const rel = `06_outputs/t/science_${RUN}/L03_lesson.md`;
  const md = fs.readFileSync(path.join(__dirname, '..', 'practice', 'lesson.md'), 'utf8');
  kit.write(rel, md);
  const t = await join('teacher');
  const q = `/api/export?path=${encodeURIComponent(rel)}`;
  assert.equal((await call(pub, 'GET', `${q}&format=text`, { cookie: t.cookie })).status, 409, 'a draft is refused');
  await DB.approve(rel, kit.approvalHash(md), 'T');
  const text = await call(pub, 'GET', `${q}&format=text`, { cookie: t.cookie });
  assert.equal(text.status, 200, text.text);
  assert.equal(text.json.kind, 'lesson');
  assert.match(text.json.text, /^objective\n\n/);
  const res = await fetch(`${pub}${q}&format=csv`, { headers: { Cookie: t.cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="L03_lesson_planner\.csv"/);
  assert.match(await res.text(), /^field,value\nobjective,/);
  const viaN8n = await call(internal, 'GET', `${q}&format=text`);
  assert.equal(viaN8n.status, 200, 'n8n can export for its form');
  // n8n's form sends the fields; the engine makes the path, as it does for every step.
  fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
  const byFields = await call(internal, 'GET', `/api/export?subject=science&unit=${RUN}&lesson=3&teacher=T&format=text`);
  assert.equal(byFields.status, 200, byFields.text);
  assert.equal(byFields.json.file, rel);
  assert.equal((await call(pub, 'GET', `/api/export?subject=science&unit=${RUN}&lesson=3&teacher=someone_else&format=text`, { cookie: t.cookie })).status, 409,
    "on the teacher port it is always the signed-in teacher's own folder");
  await DB.db().query('delete from approvals where file = $1', [rel]);
});

test("a lesson's page says which lesson it is, whether it has a practical, and whether it can be exported", async () => {
  const kit = require('../lib/kit.js');
  fs.mkdirSync(path.join(TMP, '01_curriculum', 'science'), { recursive: true });
  const md = fs.readFileSync(path.join(__dirname, '..', 'practice', 'lesson.md'), 'utf8');
  const rel = `06_outputs/t/science_${RUN}_u/L05_lesson.md`;
  kit.write(rel, md);
  kit.write(rel.replace('L05', 'L06'), md.replace(/## Equipment and set-up\n[^\n]+/, '## Equipment and set-up\nNone.'));
  const t = await join('teacher');
  const page = async (p) => (await call(pub, 'GET', `/api/file?path=${encodeURIComponent(p)}`, { cookie: t.cookie })).json;
  const a = await page(rel);
  assert.deepEqual(a.lesson, { subject: 'science', unit: `${RUN.toLowerCase()}_u`, lesson: 5, practical: true });
  assert.equal(a.exportable, true);
  assert.equal((await page(rel.replace('L05', 'L06'))).lesson.practical, false);
  kit.write(rel.replace('_lesson', '_worksheet'), '# W\n');
  const w = await page(rel.replace('_lesson', '_worksheet'));
  assert.equal(w.lesson, null);
  assert.equal(w.exportable, false);
});

test('export never opens student work', async () => {
  const t = await join('admin');
  const r = await call(pub, 'GET', `/api/export?path=${encodeURIComponent('07_student_work/science/u/7B-41/work.md')}`, { cookie: t.cookie });
  assert.equal(r.status, 403);
  assert.equal((await call(internal, 'GET', `/api/export?path=${encodeURIComponent('07_student_work/science/u/7B-41/work.md')}`)).status, 403);
});

// ── What n8n needs ──────────────────────────────────────────────────────────
test('a teacher checks a file through the API', async () => {
  const kit = require('../lib/kit.js');
  const rel = `06_outputs/t/science_${RUN}c/L03_lesson.md`;
  kit.write(rel, fs.readFileSync(path.join(__dirname, '..', 'practice', 'lesson.md'), 'utf8'));
  const t = await join('teacher');
  const r = await call(pub, 'POST', '/api/check', { cookie: t.cookie, body: { file: rel } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.kind, 'lesson');
  assert.ok(r.json.checks.some(c => c.check === 'The objective is observable' && c.pass));
  const viaN8n = await call(internal, 'POST', '/api/check', { body: { file: rel } });
  assert.deepEqual(viaN8n.json.checks, r.json.checks, 'n8n gets the same checks');
});

test('checking a file follows the same rules as opening it', async () => {
  const work = '07_student_work/science/u/7B-41/feedback.md';
  assert.equal((await call(internal, 'POST', '/api/check', { body: { file: work } })).status, 403);
  const t = await join('teacher');
  assert.equal((await call(pub, 'POST', '/api/check', { cookie: t.cookie, body: { file: work } })).status, 403);
  assert.equal((await call(pub, 'POST', '/api/check', { cookie: t.cookie, body: { file: '../../etc/passwd' } })).status, 409);
});

test("n8n can do the admin's school work; a teacher still can't", async () => {
  const t = await join('teacher');
  assert.equal((await call(pub, 'POST', '/api/invites', { cookie: t.cookie, body: { role: 'teacher' } })).status, 403);
  assert.equal((await call(pub, 'PUT', '/api/school/house_style.md', { cookie: t.cookie, body: { text: '# x\n' } })).status, 403);
  const inv = await call(internal, 'POST', '/api/invites', { body: { role: 'teacher' } });
  assert.equal(inv.status, 200, inv.text);
  assert.match(inv.json.link, /^http:\/\/localhost:\d+\/#\/join\/[A-Za-z0-9_-]+$/);
  const token = inv.json.link.split('/join/')[1];
  assert.equal((await call(pub, 'GET', `/api/invite/${token}`)).json.role, 'teacher');
  assert.equal((await call(internal, 'POST', '/api/invites', { body: { role: 'owner' } })).status, 409);
  const text = `# House style\n\nWritten by n8n ${RUN}.\n`;
  const saved = await call(internal, 'PUT', '/api/school/house_style.md', { body: { text } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.by, 'n8n');
  const list = await call(internal, 'GET', '/api/school');
  assert.equal(list.json.find(f => f.name === 'house_style.md').text, text);
  const hash = require('crypto').createHash('sha256').update(token).digest('hex');
  await DB.db().query('delete from invites where token_hash = $1', [hash]);
});

// ── People ──────────────────────────────────────────────────────────────────
test('only the admin manages people', async () => {
  const t = await join('teacher');
  const other = await join('teacher');
  const id = (await call(pub, 'GET', '/api/users', { cookie: (await join('admin')).cookie })).json.find(u => u.name === other.name).id;
  for (const [p, b] of [[`/api/users/${id}/role`, { role: 'admin' }], [`/api/users/${id}/enable`, {}], [`/api/users/${id}/reset`, {}]]) {
    assert.equal((await call(pub, 'POST', p, { cookie: t.cookie, body: b })).status, 403, p);
  }
});

test('a reset link from the admin lets one person choose a new password', async () => {
  const admin = await join('admin');
  const t = await join('teacher');
  const id = (await call(pub, 'GET', '/api/users', { cookie: admin.cookie })).json.find(u => u.name === t.name).id;
  const link = (await call(pub, 'POST', `/api/users/${id}/reset`, { cookie: admin.cookie, body: {} })).json.link;
  const token = link.split('#/reset/')[1];
  assert.equal((await call(pub, 'GET', `/api/reset/${token}`)).json.name, t.name);
  const r = await call(pub, 'POST', '/api/reset', { body: { token, password: 'a new long pass phrase' } });
  assert.equal(r.status, 200, r.text);
  assert.equal((await call(pub, 'GET', '/api/me', { cookie: t.cookie })).status, 401, 'old sessions end');
  assert.equal((await call(pub, 'GET', `/api/reset/${token}`)).status, 404);
});

// ── Admin and health ────────────────────────────────────────────────────────
test("the admin sees health; a teacher can't", async () => {
  const admin = await join('admin');
  const t = await join('teacher');
  const h = await call(pub, 'GET', '/api/admin/health', { cookie: admin.cookie });
  assert.equal(h.status, 200, h.text);
  assert.ok(Array.isArray(h.json.problems));
  assert.equal(h.json.database.ok, true);
  assert.equal((await call(pub, 'GET', '/api/admin/health', { cookie: t.cookie })).status, 403);
  assert.equal((await call(pub, 'POST', '/api/admin/backup', { cookie: t.cookie, body: {} })).status, 403);
});

test('the command and the API give the same health', async () => {
  const admin = await join('admin');
  const api = (await call(pub, 'GET', '/api/admin/health', { cookie: admin.cookie })).json;
  const out = JSON.parse(require('child_process').execFileSync('node', ['admin.js', 'health', '--json'],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, KIT_DIR: TMP }, encoding: 'utf8' }));
  // Spend, counts and times can move while other tests run; what the engine is set up to do can't.
  const steady = (h) => ({ models: h.models, embeddings: h.embeddings, feedback: { enabled: h.feedback.enabled, providers: h.feedback.providers, retentionDays: h.feedback.retentionDays } });
  assert.deepEqual(steady(out), steady(api));
  assert.deepEqual(Object.keys(out).sort(), Object.keys(api).sort());
});

test('n8n can make the report and the backup, not restore', async () => {
  const r = await call(internal, 'POST', '/api/admin/report', { body: {} });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.file, /^06_outputs\/reports\//);
  const b = await call(internal, 'POST', '/api/admin/backup', { body: {} });
  assert.equal(b.status, 200, b.text);
  assert.match(b.json.file, /^school_ai_/);
  assert.equal((await call(internal, 'POST', '/api/admin/restore', { body: { file: b.json.file } })).status, 404);
  const admin = await join('admin');
  assert.equal((await call(pub, 'POST', '/api/admin/restore', { cookie: admin.cookie, body: { file: b.json.file } })).status, 404);
  assert.ok((await call(pub, 'GET', '/api/admin/backups', { cookie: admin.cookie })).json.some(x => x.file === b.json.file));
});

// ── From the Phase 7 review: n8n is not a second admin ─────────────────────
test("n8n can't make an admin or decide who sees student work", async () => {
  const admin = await call(internal, 'POST', '/api/invites', { body: { role: 'admin' } });
  assert.equal(admin.status, 409);
  assert.match(admin.json.error, /teacher page/);
  const sw = await call(internal, 'PUT', '/api/school/student_work.md', { body: { text: '# x\n' } });
  assert.equal(sw.status, 409);
  assert.match(sw.json.error, /student work/i);
});

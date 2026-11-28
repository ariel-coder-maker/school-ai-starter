// The engine's web server: two ports, one set of routes.
//
// TEACHER PORT (ENGINE_PORT, published on 127.0.0.1 by docker-compose):
// the teacher app and its API. Everything needs a signed-in session except the
// page itself, sign-in, and joining by invite. Admin routes need the admin role.
//
// INTERNAL PORT (ENGINE_INTERNAL_PORT, never published): for n8n only, on the
// Docker network. It answers a handful of routes without a session, because
// n8n can't hold one; what it makes is recorded as "(via n8n)".
//
// docker-compose keeps both off the open internet. Reaching the teacher port
// from elsewhere needs the proxy or VPN in docs/HOSTING.md.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const kit = require('./lib/kit.js');
const DB = require('./lib/db.js');
const models = require('./lib/models.js');
const auth = require('./lib/auth.js');
const { build, Refused, hasPractical, unitPaths } = require('./step.js');
const { approve } = require('./approve.js');
const { gather } = require('./status.js');
const curriculum = require('./curriculum.js');
const library = require('./lib/library.js');
const adminLib = require('./lib/admin.js');
const backup = require('./lib/backup.js');
const feedback = require('./lib/feedback.js');
const { stateOf } = require('./lib/state.js');
const planner = require('./lib/planner.js');
const { checkFile } = require('./lib/checkfile.js');
const studentWork = require('./lib/student_work.js');

const NOT_YOURS = "That student work isn't yours: only the teacher who submitted it, or the admin, can open it.";

// A lesson plan's subject, unit and number, read from its path
// (06_outputs/<teacher>/<subject>_<unit>/Lnn_lesson.md), and whether it has a
// practical. Anything else is null.
function lessonOf(rel, text) {
  const m = String(rel).match(/^06_outputs\/[^/]+\/([^/]+)\/L(\d+)_lesson\.md$/);
  if (!m) return null;
  const subject = kit.subjects().filter(s => m[1].startsWith(`${s}_`)).sort((a, b) => b.length - a.length)[0];
  return subject ? { subject, unit: m[1].slice(subject.length + 1), lesson: Number(m[2]), practical: hasPractical(text) } : null;
}
const { listSchoolFiles, saveSchoolFile } = require('./school.js');

const PUBLIC_DIR = path.join(__dirname, 'public');

// On every response: the page may run only its own script file (no inline
// script, so injected markup can't run code), and browsers must not guess
// file types.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };

// One step at a time: two teachers pressing "make" at once would race on the same files.
let busy = Promise.resolve();
const oneAtATime = (fn) => { const run = busy.then(fn, fn); busy = run.catch(() => {}); return run; };

const cookieValue = (req, name) => {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
};
const sessionCookie = (req, token, maxAge) => {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${auth.SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
};
const joinLinkFor = (req, token) => {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${req.headers.host}/#/join/${token}`;
};

async function signIn(req, name, password) {
  const { token, user } = await auth.login(name, password);
  return { status: 200, body: { name: user.name, role: user.role, folder: user.folder }, headers: { 'Set-Cookie': sessionCookie(req, token, auth.SESSION_HOURS * 3600) } };
}

// Each route: method, path (string, or RegExp with groups), where it answers
// (teacher port unless internal-only; internal: true also opens it on the
// internal port), whether it's open (no session) or admin-only, and a handler
// returning { status, body, headers } or nothing when it wrote the response itself.
const ROUTES = [
  ...Object.keys(STATIC).map(p => ({ method: 'GET', path: p, open: true, handler: ({ res }) => {
    const [file, type] = STATIC[p];
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, file)));
  } })),
  { method: 'GET', path: '/health', open: true, internal: true, handler: () => ({ body: { ok: true } }) },

  { method: 'POST', path: '/api/login', open: true, handler: async ({ req, body }) => {
    try { return await signIn(req, body.name, body.password); }
    catch (e) { if (e instanceof Refused) return { status: 401, body: { error: e.message } }; throw e; }
  } },
  { method: 'GET', path: /^\/api\/invite\/([A-Za-z0-9_-]+)$/, open: true, handler: async ({ params }) => {
    const inv = await auth.checkInvite(params[0]);
    return inv ? { body: inv } : { status: 404, body: { error: 'This invite link has expired or was already used. Ask your school admin for a new one.' } };
  } },
  { method: 'POST', path: '/api/join', open: true, handler: async ({ req, body }) => {
    const user = await auth.acceptInvite(body.token, { name: body.name, password: body.password });
    return signIn(req, user.name, body.password);
  } },
  { method: 'POST', path: '/api/logout', handler: async ({ req }) => {
    await auth.logout(cookieValue(req, auth.SESSION_COOKIE));
    return { body: { ok: true }, headers: { 'Set-Cookie': sessionCookie(req, '', 0) } };
  } },
  { method: 'GET', path: '/api/me', handler: ({ user }) => ({ body: { name: user.name, role: user.role, folder: user.folder } }) },

  { method: 'GET', path: '/api/classes', handler: async ({ user }) => ({ body: await auth.listClasses(user.id) }) },
  { method: 'POST', path: '/api/classes', handler: async ({ user, body }) => ({ body: await auth.addClass(user.id, body) }) },
  { method: 'DELETE', path: /^\/api\/classes\/(\d+)$/, handler: async ({ user, params }) => {
    await auth.deleteClass(user.id, Number(params[0]));
    return { body: { ok: true } };
  } },

  // The school layer and invites are the admin's. n8n (any workflow, so anyone
  // with an n8n account) may do the everyday part from its editor: invite a
  // teacher, edit a school file. Making another admin, and deciding who may see
  // student work, stay with a signed-in admin on the teacher page.
  { method: 'GET', path: '/api/school', internal: true, handler: () => ({ body: listSchoolFiles() }) },
  { method: 'PUT', path: /^\/api\/school\/([^/]+)$/, admin: true, internal: true, handler: ({ user, params, body }) => {
    const name = decodeURIComponent(params[0]);
    if (!user && name === 'student_work.md') {
      throw new Refused('Who may see student work is decided by a signed-in admin on the teacher page, never through n8n.');
    }
    return { body: saveSchoolFile(name, body.text, user ? user.name : 'n8n') };
  } },
  { method: 'POST', path: '/api/invites', admin: true, internal: true, handler: async ({ req, user, body }) => {
    if (!user && body.role === 'admin') throw new Refused('A new admin is invited by a signed-in admin on the teacher page, or with users.js, never through n8n.');
    const { token } = await auth.createInvite({ role: body.role || 'teacher', createdBy: user ? user.id : null });
    // n8n reaches the engine by its Docker name, so its link uses the teacher page's address.
    return { body: { link: user ? joinLinkFor(req, token) : `http://localhost:${process.env.ENGINE_PORT_HOST || 3000}/#/join/${token}` } };
  } },
  { method: 'GET', path: '/api/users', admin: true, handler: async () => ({ body: await auth.listUsers() }) },
  { method: 'POST', path: /^\/api\/users\/(\d+)\/disable$/, admin: true, handler: async ({ user, params, body }) => {
    if (Number(params[0]) === user.id) throw new Refused("You can't disable your own account.");
    await auth.setDisabled(Number(params[0]), body.disabled !== false);
    return { body: { ok: true } };
  } },
  { method: 'POST', path: /^\/api\/users\/(\d+)\/enable$/, admin: true, handler: async ({ params }) => {
    await auth.setDisabled(Number(params[0]), false);
    return { body: { ok: true } };
  } },
  { method: 'POST', path: /^\/api\/users\/(\d+)\/role$/, admin: true, handler: async ({ params, body }) => {
    await auth.setRole(Number(params[0]), String(body.role || ''));
    return { body: { ok: true } };
  } },
  // A one-use link the admin hands to someone who forgot their password.
  { method: 'POST', path: /^\/api\/users\/(\d+)\/reset$/, admin: true, handler: async ({ req, user, params }) => {
    const { token } = await auth.createReset(Number(params[0]), { by: user.id });
    return { body: { link: joinLinkFor(req, token).replace('/#/join/', '/#/reset/') } };
  } },
  { method: 'GET', path: /^\/api\/reset\/([A-Za-z0-9_-]+)$/, open: true, handler: async ({ params }) => {
    const r = await auth.checkReset(params[0]);
    return r ? { body: r } : { status: 404, body: { error: 'This reset link has expired or was already used. Ask your school admin for a new one.' } };
  } },
  { method: 'POST', path: '/api/reset', open: true, handler: async ({ req, body }) => {
    const u = await auth.acceptReset(body.token, { password: body.password });
    return signIn(req, u.name, body.password);
  } },

  { method: 'GET', path: '/api/curriculum', handler: () => ({ body: curriculum.overview() }) },
  { method: 'POST', path: '/api/curriculum/pack', admin: true, internal: true, handler: async ({ body }) =>
    ({ body: await oneAtATime(() => curriculum.pack({ subject: body.subject, group: body.group })) }) },
  { method: 'POST', path: '/api/curriculum/load', admin: true, internal: true, handler: async ({ body }) => {
    const r = await oneAtATime(() => curriculum.load({ subject: body.subject, from: body.from }));
    return { body: { file: r.file, model: r.model, cost: r.cost, failed: r.failed, checks: r.checks } };
  } },
  { method: 'GET', path: /^\/api\/curriculum\/([a-z0-9_]+)\/framework$/, handler: ({ params }) => {
    const text = kit.read(`01_curriculum/${params[0]}/framework.md`);
    return text == null ? { status: 404, body: { error: 'not found' } } : { body: { subject: params[0], text } };
  } },
  { method: 'PUT', path: /^\/api\/curriculum\/([a-z0-9_]+)\/framework$/, admin: true, handler: ({ params, body }) =>
    ({ body: curriculum.saveFramework({ subject: params[0], text: body.text }) }) },
  { method: 'POST', path: /^\/api\/curriculum\/([a-z0-9_]+)\/verify$/, admin: true, handler: async ({ user, params }) =>
    ({ body: await curriculum.verify({ subject: params[0], by: user.name }) }) },

  // The classroom library. Anyone signed in can add and search; only the admin
  // or the person who added a source can remove it. n8n (the internal port)
  // can add and search, never remove. A web address is never read here.
  { method: 'GET', path: '/api/library', internal: true, handler: async ({ url }) =>
    ({ body: await library.list({ subject: url.searchParams.get('subject') || undefined }) }) },
  { method: 'GET', path: '/api/library/search', internal: true, handler: async ({ url }) => {
    const q = url.searchParams;
    return { body: await library.search(q.get('q'), { subject: q.get('subject') || undefined, grade: q.get('grade') || undefined, limit: q.get('limit') || undefined }) };
  } },
  { method: 'POST', path: '/api/library/upload', internal: true, maxBody: 23e6, handler: async ({ user, body }) =>
    ({ body: await library.saveUpload({ subject: body.subject, name: body.name, data: body.data, grades: body.grades,
      by: user ? user.name : viaN8n(body.by), byId: user ? user.id : null }) }) },
  { method: 'POST', path: '/api/library/add', internal: true, handler: async ({ user, body }) =>
    ({ body: await library.add({ path: body.path, subject: body.subject, grades: body.grades,
      by: user ? user.name : viaN8n(body.by), byId: user ? user.id : null }) }) },
  { method: 'POST', path: '/api/library/reindex', admin: true, internal: true, handler: async ({ user, body }) =>
    ({ body: await library.reindex({ by: user ? user.name : 'n8n', force: !!body.force }) }) },
  { method: 'DELETE', path: /^\/api\/library\/(\d+)$/, handler: async ({ user, params }) => {
    const row = (await library.list()).find(f => f.id === Number(params[0]));
    if (!row) throw new Refused("That source isn't in the library.");
    if (user.role !== 'admin' && row.addedById !== user.id) {
      return { status: 403, body: { error: 'Only the admin or the person who added it can remove it.' } };
    }
    return { body: await library.remove({ id: row.id }) };
  } },

  // Feedback on student work: off until the school turns it on. Each teacher
  // sees and drafts only the work they submitted; the admin sees all. n8n can
  // submit and draft its own submissions, never open, approve or export.
  { method: 'GET', path: '/api/feedback/settings', internal: true, handler: () => ({ body: studentWork.settings() }) },
  { method: 'GET', path: '/api/feedback/units', internal: true, handler: async () => ({ body: await feedback.units() }) },
  { method: 'GET', path: '/api/feedback', handler: async ({ url, user }) =>
    ({ body: await feedback.list({ subject: url.searchParams.get('subject'), unit: url.searchParams.get('unit'), byId: user.id, admin: user.role === 'admin' }) }) },
  { method: 'POST', path: '/api/feedback/submit', internal: true, handler: async ({ user, body }) =>
    ({ body: await feedback.submit({ subject: body.subject, unit: body.unit, code: body.code, text: body.text,
      by: user ? user.name : viaN8n(body.by), byId: user ? user.id : null, admin: !!user && user.role === 'admin' }) }) },
  { method: 'POST', path: '/api/feedback/draft', internal: true, handler: async ({ user, body, internal }) => {
    const owner = feedback.ownerOf({ subject: body.subject, unit: body.unit, code: body.code });
    const mine = internal ? owner === '-' : user.role === 'admin' || owner === String(user.id);
    if (owner != null && !mine) return { status: 403, body: { error: NOT_YOURS } };
    const r = await oneAtATime(() => feedback.draft({ subject: body.subject, unit: body.unit, code: body.code, feedback: body.feedback,
      confirmed: !internal && body.confirmed === true, by: user ? user.name : viaN8n(body.by), byId: user ? user.id : null }));
    return { body: { ...r, text: kit.read(r.file) } };
  } },
  { method: 'POST', path: '/api/feedback/batch', internal: true, handler: async ({ user, body }) =>
    ({ body: await oneAtATime(() => feedback.batch({ subject: body.subject, unit: body.unit,
      by: user ? user.name : viaN8n(body.by), byId: user ? user.id : null, admin: !!user && user.role === 'admin' })) }) },
  { method: 'GET', path: '/api/feedback/export', handler: async ({ res, url, user }) => {
    const r = await feedback.exportUnit({ subject: url.searchParams.get('subject'), unit: url.searchParams.get('unit'), byId: user.id, admin: user.role === 'admin' });
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="feedback_${String(url.searchParams.get('unit') || 'unit').replace(/[^a-z0-9_]/gi, '')}.csv"` });
    res.end(r.csv);
  } },
  { method: 'POST', path: '/api/feedback/purge', admin: true, internal: true, handler: async () => ({ body: await feedback.purge({}) }) },

  // Admin and health. n8n can make the weekly report and the nightly backup;
  // nobody restores through the web: that is a command, with --yes.
  { method: 'GET', path: '/api/admin/health', admin: true, internal: true, handler: async () => ({ body: await adminLib.health() }) },
  { method: 'POST', path: '/api/admin/report', admin: true, internal: true, handler: async () => ({ body: await adminLib.report({}) }) },
  { method: 'POST', path: '/api/admin/check-models', admin: true, handler: async () => ({ body: await models.checkModels() }) },
  { method: 'POST', path: '/api/admin/backup', admin: true, internal: true, handler: async () => ({ body: await backup.create({}) }) },
  { method: 'GET', path: '/api/admin/backups', admin: true, handler: () => ({ body: backup.list() }) },

  { method: 'GET', path: '/api/status', internal: true, handler: async () => {
    const s = await gather();
    s.chain = s.chain.map(({ model, label, usable, why }) => ({ model, label, usable, why }));
    return { body: s };
  } },
  { method: 'GET', path: '/api/chain', handler: () => ({ body: models.chain() }) },
  { method: 'GET', path: '/api/file', internal: true, handler: async ({ url, user, internal }) => {
    const rel = kit.safeRel(url.searchParams.get('path'));
    if (!feedback.mayOpen(rel, user, internal)) return { status: 403, body: { error: NOT_YOURS } };
    const text = kit.read(rel);
    // Every file says whether it is a draft, approved or out of date.
    return text == null ? { status: 404, body: { error: 'not found' } }
      : { body: { file: rel, text, checks: kit.read(rel.replace(/\.md$/, '.checks.md')), state: await stateOf(rel),
        lesson: lessonOf(rel, text), exportable: /(^01_curriculum\/.*\/1_outline|^06_outputs\/.*_lesson)\.md$/.test(rel) } };
  } },
  // The automatic checks on one file, as check.js gives them. Student work
  // only for its own teacher, never for n8n.
  { method: 'POST', path: '/api/check', internal: true, handler: ({ user, body, internal }) => {
    let rel;
    try { rel = kit.safeRel(body.file); } catch (e) { throw new Refused(e.message); }
    if (!feedback.mayOpen(rel, user, internal)) return { status: 403, body: { error: NOT_YOURS } };
    return { body: checkFile(rel, { kind: body.kind || undefined, subject: body.subject || undefined }) };
  } },
  // An approved unit or lesson as the school's planner fields. Signed in, or
  // n8n's form; never student work. Give the path, or the subject, unit (and
  // lesson) and teacher: the engine makes the path as it does for every step,
  // and on the teacher port it is always the signed-in teacher's own folder.
  { method: 'GET', path: '/api/export', internal: true, handler: async ({ res, url, user, internal }) => {
    const q = (k) => String(url.searchParams.get(k) || '').trim();
    let raw = q('path').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!raw && q('subject') && q('unit')) {
      const p = unitPaths({ subject: q('subject'), unit: q('unit'), lesson: q('lesson') || undefined, teacher: user ? user.folder : q('teacher') });
      raw = q('lesson') ? p.lesson : p.outline;
    }
    if (raw.startsWith(`${feedback.ROOT}/`) || !feedback.mayOpen(raw, user, internal)) return { status: 403, body: { error: NOT_YOURS } };
    const r = await planner.exportFile(raw);
    if (url.searchParams.get('format') !== 'csv') {
      const { csv, ...rest } = r;
      return { body: rest };
    }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${r.name.replace(/[^A-Za-z0-9_]/g, '')}.csv"` });
    res.end(r.csv);
  } },
  { method: 'GET', path: '/download', handler: ({ res, url, user }) => {
    const rel = kit.safeRel(url.searchParams.get('path'));
    if (!feedback.mayOpen(rel, user, false)) return { status: 403, body: { error: NOT_YOURS } };
    if (!/\.(docx|pptx)$/.test(rel) || !kit.exists(rel)) return { status: 404, body: { error: 'not found' } };
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': rel.endsWith('.pptx') ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${path.basename(rel)}"`,
    });
    fs.createReadStream(kit.abs(rel)).pipe(res);
  } },
  { method: 'POST', path: '/api/step', internal: true, handler: async ({ user, body }) => {
    // On the teacher port, work is always filed in the signed-in teacher's own folder.
    const args = { ...body, teacher: user ? user.folder : body.teacher };
    const r = await oneAtATime(() => build(String(body.kind || ''), args));
    return { body: { ...r, text: kit.read(r.file) } };
  } },
  { method: 'POST', path: '/api/approve', internal: true, handler: async ({ user, body, internal }) => {
    // Feedback on student work is approved by the teacher who submitted it, in
    // person: never through n8n.
    if (!feedback.mayOpen(kit.safeRel(body.file), user, internal)) return { status: 403, body: { error: NOT_YOURS } };
    const by = internal ? (body.by ? `${body.by} (via n8n)` : null) : user.name;
    return { body: await oneAtATime(() => approve(body.file, by)) };
  } },
];

function match(route, pathname) {
  if (typeof route.path === 'string') return route.path === pathname ? [] : null;
  const m = pathname.match(route.path);
  return m ? m.slice(1) : null;
}

// A request body, up to the route's limit (1 MB unless the route says more).
// Over the limit: a plain 413, after reading on up to 2 MB more so the sender
// hears it; beyond that the connection is dropped. Either way the request
// ends: a dropped connection never leaves it waiting.
class TooLarge extends Error {}
const READ_ON = 2e6;
const readBody = (req, max = 1e6) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0; let over = false; let ended = false;
  const tooLarge = () => new TooLarge(`That request is too large (over ${Math.round(max / 1e6)} MB).`);
  req.on('data', d => {
    size += d.length;
    if (over) { if (size > max + READ_ON) req.destroy(); return; }
    if (size > max) { over = true; chunks.length = 0; return; }
    chunks.push(d);
  });
  req.on('end', () => {
    ended = true;
    if (over) return reject(tooLarge());
    const s = Buffer.concat(chunks).toString('utf8');
    try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(new Refused('The request was not valid JSON.')); }
  });
  req.on('close', () => { if (!ended) reject(over ? tooLarge() : new Refused('The request ended before it was all sent.')); });
  req.on('error', reject);
});

// Who added something through n8n: the name typed into its form is not a
// signed-in person, and the record says so.
const viaN8n = (name) => `${String(name || 'n8n').replace(/\s+/g, ' ').trim().slice(0, 60) || 'n8n'} (via n8n)`;

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};

async function handle(req, res, internal) {
  const url = new URL(req.url, 'http://localhost');
  let params = null;
  const route = ROUTES.find(r => r.method === req.method && (!internal || r.internal) && (params = match(r, url.pathname)) !== null);
  if (!route) return send(res, 404, { error: 'not found' });
  const writes = ['POST', 'PUT', 'DELETE'].includes(req.method);
  if (writes && !/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'Send the request as JSON.' });
  let user = null;
  if (!internal) {
    user = await auth.userFromToken(cookieValue(req, auth.SESSION_COOKIE));
    if (!route.open && !user) return send(res, 401, { error: 'Please sign in.' });
    if (route.admin && user.role !== 'admin') return send(res, 403, { error: 'Only the school admin can do that.' });
  }
  const body = writes ? await readBody(req, route.maxBody) : {};
  const out = await route.handler({ req, res, url, params, user, body, internal });
  if (out) send(res, out.status || 200, out.body, out.headers);
}

function serve(internal) {
  return http.createServer((req, res) => {
    handle(req, res, internal).catch(e => {
      if (res.headersSent) return res.end();
      if (e instanceof TooLarge) return send(res, 413, { error: e.message, refused: true });
      send(res, e instanceof Refused ? 409 : 500,
        { error: e instanceof Refused ? e.message : `Something went wrong: ${e.message}`, refused: e instanceof Refused });
    });
  });
}

function createServers() {
  return { public: serve(false), internal: serve(true) };
}

// The internal port answers without a session, so it starts only when
// switched on (docker-compose sets ENGINE_INTERNAL_PORT, on its own network).
function internalPort(env) {
  const p = Number(env.ENGINE_INTERNAL_PORT);
  return env.ENGINE_INTERNAL_PORT && p > 0 ? p : null;
}

function startupNotes(adminCount) {
  return adminCount ? [] : ['No admin account yet. For the admin\'s one-use link, run: '
    + 'docker compose -f engine/docker-compose.yml exec engine node first_run.js'];
}

async function start() {
  await DB.ensureSchema();
  const s = createServers();
  const port = Number(process.env.ENGINE_PORT || 3000);
  const inner = internalPort(process.env);
  s.public.listen(port, async () => {
    console.log(`Engine ready. Teacher page: http://localhost:${process.env.ENGINE_PORT_HOST || port}`);
    const live = models.chain().filter(c => c.usable);
    console.log(live.length ? `AI models: ${live.map(c => c.model).join(' → ')}` : 'No AI key yet: see engine/PROVIDERS.md');
    startupNotes(await auth.countUsers('admin')).forEach(n => console.log(n));
    // Student work past the school's retention period goes first: when the
    // engine starts, and before every use of feedback.
    try {
      const p = await feedback.purge({});
      if (p.deleted.length) console.log(`Deleted ${p.deleted.length} piece(s) of student work past the school's retention period.`);
    } catch (e) { console.log(`Couldn't check student work for deletion: ${e.message}`); }
  });
  if (inner) s.internal.listen(inner, () => console.log(`Internal port for n8n: ${inner} (Docker network only)`));
}

if (require.main === module) start().catch(e => { console.error(`The engine could not start: ${e.message}`); process.exit(1); });
module.exports = { createServers, ROUTES, internalPort, startupNotes, readBody };

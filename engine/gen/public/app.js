// The teacher app. Hash routes:
//   #/signin  #/join/<token>  #/  #/class/<id>  #/unit/<subject>/<unit>
//   #/file/<path>  #/admin  #/curriculum  #/library  #/feedback  #/reset/<token>
// Everything comes from the engine's API; this file holds no school data.
'use strict';
const $app = document.getElementById('app');
let me = null;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const go = (hash) => { location.hash = hash; };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/join')) { me = null; go('#/signin'); throw new Error(j.error || 'Please sign in.'); }
  if (!r.ok) throw new Error(j.error || `Something went wrong (HTTP ${r.status}).`);
  return j;
}

// A file's state, in words as well as color.
const STATE_WORDS = { approved: 'Approved', draft: 'Draft: waiting for approval', 'changed since approval': 'Changed since approval: approve again', 'out of date': 'Out of date: built on an older version', 'not made': 'Not made yet' };
const stateBadge = (st) => {
  const s = st && st.state || 'not made';
  const cls = s === 'approved' ? 'approved' : s === 'out of date' ? 'out' : '';
  return `<span class="state ${cls}">${esc(STATE_WORDS[s] || s)}</span>${st && st.failedChecks ? ` <span class="fail">· ${st.failedChecks} check(s) failed</span>` : ''}`;
};
const msg = (text, bad) => `<div class="msg${bad ? ' bad' : ''}">${esc(text)}</div>`;
const fileLink = (path, label) => `<a class="file" href="#/file/${encodeURIComponent(path)}">${esc(label || path.split('/').pop())}</a>`;

function header() {
  const nav = document.getElementById('nav');
  const who = document.getElementById('who');
  if (!me) { nav.innerHTML = ''; who.innerHTML = ''; return; }
  nav.innerHTML = `<a href="#/">My classes</a><a href="#/library">Library</a><a href="#/feedback">Feedback</a><a href="#/curriculum">Curriculum</a>${me.role === 'admin' ? '<a href="#/admin">Admin</a>' : ''}`;
  who.innerHTML = `${esc(me.name)} · ${me.role === 'admin' ? 'school admin' : 'teacher'} <button id="signout">Sign out</button>`;
  document.getElementById('signout').onclick = async () => { await api('/api/logout', { method: 'POST', body: {} }); me = null; go('#/signin'); };
}

// Disable a button while its work runs, and show the result or the error.
async function busy(button, out, work, label) {
  const was = button.textContent;
  button.disabled = true; button.textContent = label || 'Working…';
  try { return await work(); }
  catch (e) { if (out) out.innerHTML = msg(e.message, true); return null; }
  finally { button.disabled = false; button.textContent = was; }
}

// ── sign in and join ───────────────────────────────────────────────────────
function signinPage() {
  $app.innerHTML = `<div class="narrow"><h1>Sign in</h1>
    <label for="n">Your name</label><input id="n" autocomplete="username">
    <label for="p">Password</label><input id="p" type="password" autocomplete="current-password">
    <button id="go">Sign in</button><div id="out"></div>
    <p class="hint">New here? Ask your school admin for an invite link.</p></div>`;
  const submit = () => busy(document.getElementById('go'), document.getElementById('out'), async () => {
    me = await api('/api/login', { method: 'POST', body: { name: document.getElementById('n').value, password: document.getElementById('p').value } });
    go('#/');
  });
  document.getElementById('go').onclick = submit;
  document.getElementById('p').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
}

async function joinPage(token) {
  let invite;
  try { invite = await api(`/api/invite/${encodeURIComponent(token)}`); }
  catch (e) { $app.innerHTML = `<div class="narrow"><h1>Join</h1>${msg(e.message, true)}</div>`; return; }
  const forWhat = invite.role === 'admin'
    ? 'This makes the <b>school admin</b> account: you can edit the school layer and invite teachers.'
    : 'This makes your <b>teacher</b> account: you can add your classes and make units, lessons and materials.';
  $app.innerHTML = `<div class="narrow"><h1>Make your account</h1><p>${forWhat} The link works once.</p>
    <label for="n">Your name, as colleagues know you</label><input id="n" autocomplete="name">
    <label for="p">Password (at least 10 characters)</label><input id="p" type="password" autocomplete="new-password">
    <label for="p2">Password again</label><input id="p2" type="password" autocomplete="new-password">
    <button id="go">Make my account</button><div id="out"></div></div>`;
  document.getElementById('go').onclick = () => busy(document.getElementById('go'), document.getElementById('out'), async () => {
    const p = document.getElementById('p').value;
    if (p !== document.getElementById('p2').value) throw new Error("The two passwords don't match.");
    me = await api('/api/join', { method: 'POST', body: { token, name: document.getElementById('n').value, password: p } });
    go(me.role === 'admin' ? '#/admin' : '#/');
  });
}

// A one-use link from the admin, to choose a new password.
async function resetPage(token) {
  let who;
  try { who = await api(`/api/reset/${encodeURIComponent(token)}`); }
  catch (e) { $app.innerHTML = `<div class="narrow"><h1>New password</h1>${msg(e.message, true)}</div>`; return; }
  $app.innerHTML = `<div class="narrow"><h1>New password for ${esc(who.name)}</h1><p>The link works once. Choosing a new password signs you out everywhere else.</p>
    <label for="p">New password (at least 10 characters)</label><input id="p" type="password" autocomplete="new-password">
    <label for="p2">New password again</label><input id="p2" type="password" autocomplete="new-password">
    <button id="go">Save my new password</button><div id="out"></div></div>`;
  document.getElementById('go').onclick = () => busy(document.getElementById('go'), document.getElementById('out'), async () => {
    const p = document.getElementById('p').value;
    if (p !== document.getElementById('p2').value) throw new Error("The two passwords don't match.");
    me = await api('/api/reset', { method: 'POST', body: { token, password: p } });
    go(me.role === 'admin' ? '#/admin' : '#/');
  });
}

// ── home: my classes, and what's waiting for me ───────────────────────────
function myWaiting(status, classes) {
  const out = [];
  for (const s of status.subjects) for (const u of s.units) {
    const mine = classes.some(c => c.subject === s.subject && c.grade === u.meta.grade && String(c.term || '') === String(u.meta.term || ''));
    if (!mine) continue;
    for (const [k, f] of [['outline', '1_outline.md'], ['sequence', '2_sequence.md'], ['assessment', '3_assessment.md'], ['rubric', '3_rubric.md']]) {
      const st = u.steps[k];
      if (st && !['approved', 'not made'].includes(st.state)) out.push({ path: `01_curriculum/${s.subject}/units/${u.unit}/${f}`, st, where: `${s.subject} · ${u.meta.topic || u.unit}` });
    }
  }
  const myFolder = `06_outputs/${me.folder}/`;
  for (const l of status.lessons) if (l.file.startsWith(myFolder) && l.state !== 'approved') out.push({ path: l.file, st: l, where: l.file.split('/')[2] });
  return out;
}

async function homePage() {
  const [classes, status] = await Promise.all([api('/api/classes'), api('/api/status')]);
  const waiting = myWaiting(status, classes);
  const subjects = status.subjects.map(s => s.subject);
  $app.innerHTML = `<h1>My classes</h1>
    ${!status.school ? msg('The school layer is not set up yet. ' + (me.role === 'admin' ? 'Start in Admin.' : 'Ask your school admin.'), true) : ''}
    ${waiting.length ? `<h2>Waiting for your approval</h2><div class="scroll"><table>${waiting.map(w =>
      `<tr><td>${fileLink(w.path)}</td><td class="meta">${esc(w.where)}</td><td>${stateBadge(w.st)}</td></tr>`).join('')}</table></div>` : ''}
    ${classes.length ? `<div class="cards">${classes.map(c => `<a class="card" href="#/class/${c.id}">
        <div class="title">${esc(c.label)}</div><div class="meta">${esc(c.subject)} · ${esc(c.grade)}${c.term ? ` · Term ${esc(c.term)}` : ''}</div></a>`).join('')}</div>`
      : `<div class="card"><b>Add your classes to start.</b><p class="meta">One for each class you teach: its subject, grade and term. Your units, lessons and materials are kept under each one.</p></div>`}
    <h2>Add a class</h2>
    ${subjects.length ? `<div class="row">
      <div><label for="cs">Subject</label><select id="cs">${subjects.map(s => `<option>${esc(s)}</option>`).join('')}</select></div>
      <div><label for="cg">Grade</label><input id="cg" placeholder="e.g. Grade 7"></div>
      <div><label for="ct">Term</label><input id="ct" inputmode="numeric" placeholder="1"></div>
      <div><label for="cl">Class name</label><input id="cl" placeholder="e.g. 7B Science"></div>
      <button id="add">Add class</button></div><div id="out"></div>`
    : msg('No subject is set up yet. A subject is added in setup (Block C), or by the school admin.', true)}`;
  const add = document.getElementById('add');
  if (add) add.onclick = () => busy(add, document.getElementById('out'), async () => {
    await api('/api/classes', { method: 'POST', body: { subject: document.getElementById('cs').value, grade: document.getElementById('cg').value.trim(),
      term: document.getElementById('ct').value.trim() || null, label: document.getElementById('cl').value.trim() } });
    homePage();
  });
}

// ── a class, and its units ─────────────────────────────────────────────────
async function classPage(id) {
  const [classes, status] = await Promise.all([api('/api/classes'), api('/api/status')]);
  const c = classes.find(x => String(x.id) === String(id));
  if (!c) { $app.innerHTML = msg('That class is not one of yours.', true); return; }
  const subject = status.subjects.find(s => s.subject === c.subject) || { units: [], framework: 'MISSING' };
  const units = subject.units.filter(u => u.meta.grade === c.grade && String(u.meta.term || '') === String(c.term || ''));
  $app.innerHTML = `<div class="crumbs"><a href="#/">My classes</a> ›</div><h1>${esc(c.label)}</h1>
    <p class="meta">${esc(c.subject)} · ${esc(c.grade)}${c.term ? ` · Term ${esc(c.term)}` : ''} · framework ${esc(subject.framework)}</p>
    <h2>Units</h2>
    ${units.length ? `<div class="scroll"><table><tr><th>Unit</th><th>Outline</th><th>Sequence</th><th>Assessment</th></tr>${units.map(u =>
      `<tr><td><a href="#/unit/${encodeURIComponent(c.subject)}/${encodeURIComponent(u.unit)}">${esc(u.meta.topic || u.unit)}</a></td>
       <td>${stateBadge(u.steps.outline)}</td><td>${stateBadge(u.steps.sequence)}</td><td>${stateBadge(u.steps.assessment)}</td></tr>`).join('')}</table></div>`
      : '<p class="meta">No units for this class yet.</p>'}
    <h2>Start a new unit</h2>
    <div class="row"><div><label for="tp">Topic</label><input id="tp" placeholder="e.g. Forces and motion"></div>
    <button id="mk">Make the outline</button></div>
    <p class="hint">The outline is step 1 of 3. It usually takes one to three minutes.</p><div id="out"></div>
    <p><button class="quiet" id="rm">Remove this class</button></p>`;
  document.getElementById('mk').onclick = (e) => busy(e.target, document.getElementById('out'), async () => {
    const r = await api('/api/step', { method: 'POST', body: { kind: 'outline', subject: c.subject, grade: c.grade, term: c.term, topic: document.getElementById('tp').value.trim() } });
    go(`#/file/${encodeURIComponent(r.file)}`);
  }, 'Making the outline… (one to three minutes)');
  document.getElementById('rm').onclick = async () => {
    if (!window.confirm('Remove this class from your list? Its units and files stay.')) return;
    await api(`/api/classes/${c.id}`, { method: 'DELETE', body: {} }); go('#/');
  };
}

// ── a unit: its steps and lessons ──────────────────────────────────────────
async function unitPage(subject, unit) {
  const status = await api('/api/status');
  const u = ((status.subjects.find(s => s.subject === subject) || {}).units || []).find(x => x.unit === unit);
  if (!u) { $app.innerHTML = msg('That unit was not found.', true); return; }
  const dir = `01_curriculum/${subject}/units/${unit}`;
  const steps = [['outline', '1_outline.md', '1 · Outline'], ['sequence', '2_sequence.md', '2 · Lesson sequence'], ['assessment', '3_assessment.md', '3 · Assessment'], ['rubric', '3_rubric.md', 'Rubric']];
  const lessons = status.lessons.filter(l => l.file.includes(`/${subject}_${unit}/`)).sort((a, b) => a.file.localeCompare(b.file));
  $app.innerHTML = `<div class="crumbs"><a href="#/">My classes</a> ›</div><h1>${esc(u.meta.topic || unit)}</h1>
    <p class="meta">${esc(subject)} · ${esc(u.meta.grade || '')}${u.meta.term ? ` · Term ${esc(u.meta.term)}` : ''}</p>
    <h2>The unit</h2><div class="scroll"><table>${steps.map(([k, f, name]) => {
      const st = u.steps[k];
      return `<tr><td><b>${name}</b><br>${st.state === 'not made' ? '' : fileLink(`${dir}/${f}`, 'Open')}</td><td>${stateBadge(st)}</td>
        <td><button class="${st.state === 'not made' ? '' : 'quiet'}" data-kind="${k}">${st.state === 'not made' ? 'Make it' : 'Make it again'}</button></td></tr>`;
    }).join('')}</table></div>
    <label for="fb">What to change (when making a step again)</label><textarea id="fb" placeholder="Leave empty for a first version"></textarea>
    <div id="out"></div>
    <h2>Lessons</h2>
    ${lessons.length ? `<div class="scroll"><table>${lessons.map(l => `<tr><td>${fileLink(l.file)}</td><td>${stateBadge(l)}</td></tr>`).join('')}</table></div>` : '<p class="meta">No lessons yet.</p>'}
    <div class="row"><div><label for="ln">Lesson number</label><input id="ln" inputmode="numeric" placeholder="3"></div>
      <button data-lesson="lesson">Make the lesson plan</button><button class="quiet" data-lesson="worksheet">Worksheet</button><button class="quiet" data-lesson="slides">Slides</button><button class="quiet" data-lesson="notes">Teacher notes</button><button class="quiet" data-lesson="setup">Set-up sheet</button></div>
    <p class="hint">Each step waits until the steps it builds on are approved.</p><div id="out2"></div>`;
  document.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => busy(b, document.getElementById('out'), async () => {
    const r = await api('/api/step', { method: 'POST', body: { kind: b.dataset.kind, subject, unit, feedback: document.getElementById('fb').value.trim() || undefined } });
    go(`#/file/${encodeURIComponent(r.file)}`);
  }, 'Making it… (one to three minutes)'));
  document.querySelectorAll('[data-lesson]').forEach(b => b.onclick = () => busy(b, document.getElementById('out2'), async () => {
    const r = await api('/api/step', { method: 'POST', body: { kind: b.dataset.lesson, subject, unit, lesson: document.getElementById('ln').value.trim() } });
    go(`#/file/${encodeURIComponent(r.file)}`);
  }, 'Making it…'));
}

// ── one file: its checks, its text, approve, download ─────────────────────
const parseChecks = (md) => (md || '').split('\n').filter(l => /^\| (pass|\*\*FAIL\*\*) \|/.test(l))
  .map(l => { const c = l.split('|').map(x => x.trim()); return { pass: c[1] === 'pass', check: c[2], why: c[3] }; });

async function filePage(path) {
  const [f, status] = await Promise.all([api(`/api/file?path=${encodeURIComponent(path)}`), api('/api/status')]);
  let st = status.lessons.find(l => l.file === path);
  if (!st) for (const s of status.subjects) for (const u of s.units) for (const [k, v] of Object.entries(u.steps)) {
    if (path === `01_curriculum/${s.subject}/units/${u.unit}/${{ outline: '1_outline.md', sequence: '2_sequence.md', assessment: '3_assessment.md', rubric: '3_rubric.md' }[k]}`) st = v;
  }
  if (!st) st = f.state;
  const checks = parseChecks(f.checks);
  // Built from the server's cleaned path, never from the address bar, and escaped.
  const unitMatch = String(f.file).match(/^01_curriculum\/([^/]+)\/units\/([^/]+)\//);
  const unitHref = unitMatch ? `#/unit/${encodeURIComponent(unitMatch[1])}/${encodeURIComponent(unitMatch[2])}` : '';
  const isFeedback = String(f.file).startsWith('07_student_work/');
  $app.innerHTML = `<div class="crumbs">${isFeedback ? '<a href="#/feedback">Feedback</a> ›' : `<a href="#/">My classes</a> ›${unitMatch ? ` <a href="${esc(unitHref)}">the unit</a> ›` : ''}`}</div>
    <h1>${esc(String(f.file).split('/').pop())}</h1><p>${stateBadge(st)}</p>
    ${checks.length ? `<h2>Checks</h2><div class="scroll"><table>${checks.map(c => `<tr><td class="${c.pass ? 'pass' : 'fail'}">${c.pass ? 'pass' : 'FAIL'}</td><td>${esc(c.check)}${c.pass || !c.why ? '' : `<br><span class="meta">${esc(c.why)}</span>`}</td></tr>`).join('')}</table></div>` : ''}
    <pre>${esc(String(f.text).replace(/^<!-- engine:.*-->\n?/m, ''))}</pre>
    <button class="secondary" id="ap">Approve this version</button>
    <p class="hint">Approve only what you have read. It's recorded in your name, and makes the Word or PowerPoint file.</p><div id="out"></div>
    ${f.lesson ? `<h2>For this lesson</h2><div class="row"><button class="quiet" data-make="notes">Make teacher notes</button>${f.lesson.practical ? '<button class="quiet" data-make="setup">Make the set-up sheet</button>' : ''}</div>
      <p class="hint">Each waits until this lesson is approved.${f.lesson.practical ? '' : ' This lesson has no practical, so it needs no set-up sheet.'}</p><div id="mout"></div>` : ''}
    ${f.exportable && st.state === 'approved' ? `<h2>Planner</h2><button class="quiet" id="ex">Export to planner</button><div id="xout"></div>` : ''}`;
  document.querySelectorAll('[data-make]').forEach(b => b.onclick = () => busy(b, document.getElementById('mout'), async () => {
    const r = await api('/api/step', { method: 'POST', body: { kind: b.dataset.make, subject: f.lesson.subject, unit: f.lesson.unit, lesson: f.lesson.lesson } });
    go(`#/file/${encodeURIComponent(r.file)}`);
  }, 'Making it…'));
  const ex = document.getElementById('ex');
  if (ex) ex.onclick = () => busy(ex, document.getElementById('xout'), async () => {
    const q = `/api/export?path=${encodeURIComponent(f.file)}`;
    const r = await api(`${q}&format=text`);
    document.getElementById('xout').innerHTML = `<p class="meta">${r.platform ? `For ${esc(r.platform)}: ` : ''}copy each field into the planner.
      <a href="${q}&format=csv">Download as a spreadsheet (CSV)</a></p>
      ${r.missing.length ? msg(`Not found in this file, so left blank: ${r.missing.join(', ')}.`, true) : ''}
      ${r.close.map(c => msg(`Check "${c.field}": taken from the closest heading, ${c.from}.`, true)).join('')}
      ${r.rows.map(x => `<label>${esc(x.field)}</label><pre>${esc(x.text)}</pre>`).join('')}`;
  }, 'Exporting…');
  document.getElementById('ap').onclick = (e) => busy(e.target, document.getElementById('out'), async () => {
    const r = await api('/api/approve', { method: 'POST', body: { file: path } });
    const dl = r.rendered && !/kept\)$/.test(r.rendered) ? ` <a href="/download?path=${encodeURIComponent(r.rendered)}">Download ${esc(r.rendered.split('/').pop())}</a>` : (r.rendered ? ` ${esc(r.rendered)}` : '');
    document.getElementById('out').innerHTML = `<div class="msg">Approved by ${esc(r.by)}.${dl}</div>`;
  }, 'Approving…');
}

// ── admin: the school layer, people, spend ────────────────────────────────
async function adminPage() {
  if (me.role !== 'admin') { $app.innerHTML = `<h1>Admin</h1>${msg('This area is for the school admin.')}`; return; }
  const [files, users, h] = await Promise.all([api('/api/school'), api('/api/users'), api('/api/admin/health')]);
  const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
  const facts = [
    `AI models ready: <b>${h.models.ready.map(esc).join(' → ') || 'none'}</b>${h.models.practice ? ' (practice mode: no AI, no cost)' : ''}.`,
    `Spent this month: <b>${usd(h.spend.monthUsd)}</b>${h.spend.limitUsd ? ` of a ${usd(h.spend.limitUsd)} limit` : ''}.`,
    `Waiting for approval: ${h.work.drafts} draft(s), ${h.work.changed} changed since approval, ${h.work.outOfDate} out of date.`,
    `Library: ${h.library.files} source(s). Search by meaning is ${h.embeddings.usable ? 'on' : 'off'}.`,
    `Feedback on student work: ${h.feedback.enabled ? `on, ${h.feedback.pieces} piece(s) kept, deleted after ${h.feedback.retentionDays} days` : 'off'}.`,
    `Backups: ${h.backups.count}${h.backups.latestAt ? `, the latest on ${esc(h.backups.latestAt.slice(0, 16).replace('T', ' '))}` : ''}.`,
  ];
  $app.innerHTML = `<h1>Admin</h1>
    <h2>Health</h2>
    ${h.problems.length ? h.problems.map(p => msg(p, true)).join('') : msg('Nothing needs attention.')}
    <ul class="facts">${facts.map(f => `<li>${f}</li>`).join('')}</ul>
    <div class="row"><button class="quiet" id="chk">Check keys and models</button><button class="quiet" id="rep">Make this week's report</button><button class="quiet" id="bak">Back up now</button></div>
    <div id="hout"></div>
    <h2>People</h2><div class="scroll"><table><tr><th>Name</th><th>Role</th><th>Account</th><th></th></tr>${users.map(u => `<tr><td>${esc(u.name)}</td>
      <td>${u.name === me.name ? esc(u.role) : `<select data-role="${u.id}"><option value="teacher"${u.role === 'teacher' ? ' selected' : ''}>teacher</option><option value="admin"${u.role === 'admin' ? ' selected' : ''}>admin</option></select>`}</td>
      <td>${u.disabled ? 'disabled' : 'active'}</td>
      <td>${u.name === me.name ? '' : `<button class="quiet" data-user="${u.id}" data-disabled="${u.disabled}">${u.disabled ? 'Enable' : 'Disable'}</button>
        <button class="quiet" data-reset="${u.id}" data-name="${esc(u.name)}">Reset password</button>`}</td></tr>`).join('')}</table></div>
    <div id="pout"></div>
    <h2>Invite a teacher</h2>
    <div class="row"><div><label for="ir">Role</label><select id="ir"><option value="teacher">Teacher</option><option value="admin">Another admin</option></select></div>
      <button id="inv">Make an invite link</button></div><div id="iout"></div>
    <h2>The school layer</h2><p class="meta">Every teacher's work reads these. Each save keeps the earlier version in 00_school/.versions/.</p>
    ${files.map((f, i) => `<label for="sf${i}">${esc(f.name)}${f.missing ? ' (not filled in yet: showing the template)' : ''}</label>
      <textarea class="file" id="sf${i}">${esc(f.text)}</textarea><button class="quiet" data-save="${i}">Save ${esc(f.name)}</button><div id="so${i}"></div>`).join('')}`;
  const hout = document.getElementById('hout');
  document.getElementById('chk').onclick = (e) => busy(e.target, hout, async () => {
    const r = await api('/api/admin/check-models', { method: 'POST', body: {} });
    hout.innerHTML = `<div class="scroll"><table>${r.map(s => `<tr><td>${s.position}.</td><td>${esc(s.model || s.provider)}</td><td>${esc(s.check || (s.usable ? 'ready' : s.why))}</td></tr>`).join('')}</table></div>`;
  }, 'Checking…');
  document.getElementById('rep').onclick = (e) => busy(e.target, hout, async () => {
    const r = await api('/api/admin/report', { method: 'POST', body: {} });
    hout.innerHTML = `${msg(`Saved as ${r.file}.`)}<pre>${esc(r.text)}</pre>`;
  }, 'Writing…');
  document.getElementById('bak').onclick = (e) => busy(e.target, hout, async () => {
    const r = await api('/api/admin/backup', { method: 'POST', body: {} });
    hout.innerHTML = msg(`Backed up to ${r.file}. Backups stay in the engine's own private storage. To keep copies elsewhere, see docs/HOSTING.md: they hold password hashes, so keep them private.`);
  }, 'Backing up…');
  const pout = document.getElementById('pout');
  document.getElementById('inv').onclick = (e) => busy(e.target, document.getElementById('iout'), async () => {
    const r = await api('/api/invites', { method: 'POST', body: { role: document.getElementById('ir').value } });
    document.getElementById('iout').innerHTML = `<div class="msg">Send this link to the person (it works once, for 7 days):<br><b>${esc(r.link)}</b></div>`;
  });
  document.querySelectorAll('[data-user]').forEach(b => b.onclick = () => busy(b, pout, async () => {
    await api(`/api/users/${b.dataset.user}/${b.dataset.disabled === 'true' ? 'enable' : 'disable'}`, { method: 'POST', body: { disabled: true } });
    adminPage();
  }));
  document.querySelectorAll('[data-role]').forEach(sel => sel.onchange = () => busy(sel, pout, async () => {
    try { await api(`/api/users/${sel.dataset.role}/role`, { method: 'POST', body: { role: sel.value } }); } finally { adminPage(); }
  }));
  document.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => busy(b, pout, async () => {
    const r = await api(`/api/users/${b.dataset.reset}/reset`, { method: 'POST', body: {} });
    pout.innerHTML = `<div class="msg">Give this link to ${esc(b.dataset.name)} (it works once, for 24 hours):<br><b>${esc(r.link)}</b></div>`;
  }));
  document.querySelectorAll('[data-save]').forEach(b => b.onclick = () => busy(b, document.getElementById(`so${b.dataset.save}`), async () => {
    const f = files[Number(b.dataset.save)];
    await api(`/api/school/${encodeURIComponent(f.name)}`, { method: 'PUT', body: { text: document.getElementById(`sf${b.dataset.save}`).value } });
    document.getElementById(`so${b.dataset.save}`).innerHTML = msg(`Saved ${f.name}.`);
  }, 'Saving…'));
}

// ── curriculum: what each subject is assessed against ─────────────────────
const FW_WORDS = { VERIFIED: 'Checked by a person', UNVERIFIED: 'Not checked yet: nothing assessed is made until it is', MISSING: 'Not loaded yet' };
async function curriculumPage() {
  const c = await api('/api/curriculum');
  const admin = me.role === 'admin';
  const ib = c.program === 'ib-myp';
  const list = c.subjects.length
    ? `<div class="scroll"><table><tr><th>Subject</th><th>Status</th><th>Codes</th>${admin ? '<th></th>' : ''}</tr>${c.subjects.map(s => `<tr><td>${esc(s.subject)}</td>
        <td>${esc(FW_WORDS[s.status] || s.status)}</td><td>${s.codes}</td>${admin ? `<td><button class="quiet" data-edit="${esc(s.subject)}">Open</button></td>` : ''}</tr>`).join('')}</table></div>`
    : msg('No subject has a framework yet.', true);
  const loader = !admin ? '' : ib
    ? `<h2>Load the IB pack</h2><p class="meta">Gives the criteria names and codes. You then paste the strand wording from your school's own guide.</p>
      <div class="row"><div><label for="ps">Subject name</label><input id="ps" placeholder="science"></div>
        <div><label for="pg">Subject group</label><select id="pg">${c.packGroups.map(g => `<option>${esc(g)}</option>`).join('')}</select></div>
        <button id="pack">Load the IB pack</button></div><div id="pout"></div>`
    : `<h2>Load from a document or page</h2>
      <p class="meta">Use the official document for your program. Find it with the advice in tracks/general/FINDING_YOUR_CURRICULUM.md. If your school has its own framework, write it down in 02_sources/our_framework.md, then load that file.</p>
      <div class="row"><div><label for="ls">Subject name</label><input id="ls" placeholder="science"></div>
        <div><label for="lf">A file in 02_sources/</label><select id="lf"><option value="">(none)</option>${c.sources.map(f => `<option value="02_sources/${esc(f)}">${esc(f)}</option>`).join('')}</select></div>
        <div><label for="lu">or a web address</label><input id="lu" placeholder="https://"></div>
        <button id="load">Load</button></div><div id="lout"></div>`;
  $app.innerHTML = `<h1>Curriculum</h1><p>Program: <b>${ib ? 'IB MYP' : c.program === 'general' ? 'another program' : 'not set yet (A8 in 00_school/school_profile.md)'}</b>.</p>
    ${list}${loader}<div id="eout"></div>`;
  if (!admin) return;
  const again = () => curriculumPage();
  const pack = document.getElementById('pack');
  if (pack) pack.onclick = () => busy(pack, document.getElementById('pout'), async () => {
    await api('/api/curriculum/pack', { method: 'POST', body: { subject: document.getElementById('ps').value.trim(), group: document.getElementById('pg').value } });
    again();
  }, 'Loading…');
  const load = document.getElementById('load');
  if (load) load.onclick = () => busy(load, document.getElementById('lout'), async () => {
    const from = document.getElementById('lu').value.trim() || document.getElementById('lf').value;
    const r = await api('/api/curriculum/load', { method: 'POST', body: { subject: document.getElementById('ls').value.trim(), from } });
    document.getElementById('lout').innerHTML = msg(`Loaded as ${r.file}. It is not checked yet: read it next to the document, row by row.`);
    editFramework(document.getElementById('ls').value.trim());
  }, 'Reading the document…');
  document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editFramework(b.dataset.edit));
}

async function editFramework(subject) {
  const f = await api(`/api/curriculum/${encodeURIComponent(subject)}/framework`);
  const box = document.getElementById('eout');
  box.innerHTML = `<h2>${esc(subject)}: framework</h2><p class="meta">Paste strand wording from your guide where it says TODO. Each save keeps the earlier version and sets the status back to not checked.</p>
    <label for="ft">framework.md</label><textarea class="file" id="ft">${esc(f.text)}</textarea>
    <div class="row"><button class="quiet" id="fsave">Save</button><button id="fverify">Mark as checked</button></div><div id="fout"></div>`;
  const out = document.getElementById('fout');
  document.getElementById('fsave').onclick = (e) => busy(e.target, out, async () => {
    await api(`/api/curriculum/${encodeURIComponent(subject)}/framework`, { method: 'PUT', body: { text: document.getElementById('ft').value } });
    out.innerHTML = msg('Saved. The status is back to not checked.');
  }, 'Saving…');
  document.getElementById('fverify').onclick = (e) => busy(e.target, out, async () => {
    await api(`/api/curriculum/${encodeURIComponent(subject)}/framework`, { method: 'PUT', body: { text: document.getElementById('ft').value } });
    const r = await api(`/api/curriculum/${encodeURIComponent(subject)}/verify`, { method: 'POST', body: {} });
    out.innerHTML = msg(`Marked as checked by ${r.by}.`);
  }, 'Checking…');
  box.scrollIntoView({ behavior: 'smooth' });
}

// ── feedback on student work ───────────────────────────────────────────────
const FB_STATE = { 'no feedback': 'No feedback yet', draft: 'Draft: read it, then approve', approved: 'Approved',
  'changed since approval': 'Changed since approval: approve again', 'out of date': 'Out of date: the task or rubric changed' };
async function feedbackPage(sel) {
  const s = await api('/api/feedback/settings');
  if (!s.enabled) {
    $app.innerHTML = `<h1>Feedback</h1>${msg(s.why)}${me.role === 'admin'
      ? '<p>Turn it on in <a href="#/admin">Admin</a>: edit <b>student_work.md</b> after recording the school\'s policy on student data and AI.</p>' : '<p>Ask your school admin.</p>'}`;
    return;
  }
  const units = await api('/api/feedback/units');
  const ready = units.filter(u => u.ready);
  const key = (u) => `${u.subject}/${u.unit}`;
  const cur = ready.find(u => key(u) === sel) || ready[0];
  $app.innerHTML = `<h1>Feedback</h1>
    <div class="msg">Student codes only, like 7B-04: never names. Work is deleted after ${s.retentionDays} days. Only ${esc(s.providers.join(', ') || 'no provider')} may see it.</div>
    ${ready.length ? '' : msg('No unit has an approved assessment and rubric yet. Feedback is written against them.', true)}
    <div class="row"><div><label for="fu">Unit</label><select id="fu">${ready.map(u => `<option value="${esc(key(u))}"${u === cur ? ' selected' : ''}>${esc(u.subject)} · ${esc(u.grade)} · ${esc(u.topic)}</option>`).join('')}</select></div></div>
    ${cur ? `<h2>Add a student's work</h2>
    <div class="row"><div><label for="fc">Student code</label><input id="fc" placeholder="7B-04"></div>
      <div><label for="ff">Or a text file</label><input id="ff" type="file" accept=".txt,.md"></div></div>
    <label for="fw">The work</label><textarea id="fw" placeholder="Paste the student's work here. Leave their name out."></textarea>
    <button id="fgo">Save and draft feedback</button><div id="fout"></div>
    <h2>This unit</h2><div id="flist"></div>
    <a class="file" id="fexp" href="/api/feedback/export?subject=${encodeURIComponent(cur.subject)}&unit=${encodeURIComponent(cur.unit)}">Export approved feedback (CSV)</a>` : ''}`;
  if (!cur) return;
  document.getElementById('fu').onchange = (e) => feedbackPage(e.target.value);
  document.getElementById('ff').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { document.getElementById('fw').value = String(r.result); if (!document.getElementById('fc').value) document.getElementById('fc').value = f.name.replace(/\.[^.]+$/, ''); };
    r.readAsText(f);
  };
  const out = document.getElementById('fout');
  const body = (extra) => ({ subject: cur.subject, unit: cur.unit, code: document.getElementById('fc').value.trim(), ...extra });
  // Drafting sends the work to the allowed model. If the work may still hold a
  // name, the engine refuses; the teacher reads the lines and confirms first.
  const draftFor = async (code, extra = {}) => {
    const req = { subject: cur.subject, unit: cur.unit, code, ...extra };
    try { return await api('/api/feedback/draft', { method: 'POST', body: req }); } catch (e) {
      if (!/may contain a name/.test(e.message)) throw e;
      if (!confirm(`${e.message}

OK only if none of these lines is a name.`)) throw new Error('Not drafted: remove the name from the work, then save it again.');
      return api('/api/feedback/draft', { method: 'POST', body: { ...req, confirmed: true } });
    }
  };
  const showList = async () => {
    const items = await api(`/api/feedback?subject=${encodeURIComponent(cur.subject)}&unit=${encodeURIComponent(cur.unit)}`);
    document.getElementById('flist').innerHTML = items.length
      ? `<div class="scroll"><table><tr><th>Code</th><th>Feedback</th><th></th></tr>${items.map(i => `<tr><td>${esc(i.code)}</td>
        <td>${esc(FB_STATE[i.state] || i.state)}${i.failedChecks ? ` <span class="fail">· ${i.failedChecks} check(s) failed</span>` : ''}</td>
        <td>${i.feedback ? fileLink(i.feedback, 'Open') : ''} <button class="quiet" data-redo="${esc(i.code)}">Redo with notes</button></td></tr>`).join('')}</table></div>`
      : msg('No work in this unit yet.');
    document.querySelectorAll('[data-redo]').forEach(b => b.onclick = () => {
      const notes = prompt(`What should change in ${b.dataset.redo}'s feedback?`);
      if (!notes) return;
      busy(b, out, async () => {
        await draftFor(b.dataset.redo, { feedback: notes });
        out.innerHTML = msg(`Drafted ${b.dataset.redo} again. Read it before approving.`);
        await showList();
      }, 'Drafting…');
    });
  };
  document.getElementById('fgo').onclick = (e) => busy(e.target, out, async () => {
    const s1 = await api('/api/feedback/submit', { method: 'POST', body: body({ text: document.getElementById('fw').value }) });
    const d = await draftFor(body({}).code);
    out.innerHTML = msg([`Drafted feedback for ${d.file.split('/').slice(-2, -1)[0]}.`,
      s1.removed.length ? `Removed from the work: ${s1.removed.join('; ')}.` : '',
      ...s1.warnings, d.failed ? `${d.failed} check(s) failed: open it to see them.` : 'Every check passed. Read it, then approve it.'].filter(Boolean).join('\n'));
    document.getElementById('fw').value = ''; document.getElementById('fc').value = '';
    await showList();
  }, 'Drafting…');
  await showList();
}

// ── the classroom library ──────────────────────────────────────────────────
const LIB_TYPES = '.pdf,.docx,.txt,.md,.html,.htm';
async function libraryPage() {
  const [files, c] = await Promise.all([api('/api/library'), api('/api/curriculum')]);
  const subjects = c.subjects.map(s => s.subject);
  const subjectSelect = (id, any) => `<select id="${id}"><option value="">${any}</option>${subjects.map(s => `<option>${esc(s)}</option>`).join('')}</select>`;
  const mayRemove = (f) => me.role === 'admin' || f.addedBy === me.name;
  const table = files.length
    ? `<div class="scroll"><table><tr><th>Source</th><th>Subject</th><th>Grades</th><th>Pages</th><th>Added by</th><th>Added</th><th></th></tr>
      ${files.map(f => `<tr><td>${esc(f.title)}<div class="hint">${esc(f.path.replace(/^02_sources\//, ''))}</div></td>
        <td>${esc(f.subject || 'any')}</td><td>${esc(f.grades.join(', ') || 'all')}</td><td>${f.pages}</td>
        <td>${esc(f.addedBy || '')}</td><td>${esc(String(f.addedAt).slice(0, 10))}</td>
        <td>${mayRemove(f) ? `<button class="quiet" data-remove="${f.id}" data-name="${esc(f.title)}">Remove</button>` : ''}</td></tr>`).join('')}</table></div>`
    : msg('The library is empty. Add the first source below.');
  $app.innerHTML = `<h1>Library</h1>
    <p class="meta">Sources your lessons may quote. Every quote names its file and page.</p>
    <h2>Search</h2>
    <div class="row"><div><label for="q">Words</label><input id="q" placeholder="balanced forces"></div>
      <div><label for="qs">Subject</label>${subjectSelect('qs', 'Any subject')}</div>
      <div><label for="qg">Grade</label><input id="qg" placeholder="any grade"></div>
      <button id="find">Search</button></div>
    <div id="hits"></div>
    <h2>Add a source</h2>
    <div class="msg">Only add sources your school is licensed to use. They stay on your school's computer and are never published.</div>
    <div class="row"><div><label for="uf">File (PDF, Word or text, up to 15 MB)</label><input id="uf" type="file" accept="${LIB_TYPES}"></div>
      <div><label for="us">Subject</label>${subjectSelect('us', 'No subject')}</div>
      <div><label for="ug">Grades</label><input id="ug" placeholder="Grade 7, Grade 8"></div>
      <button id="upload">Add to the library</button></div>
    <div id="uout"></div>
    <h2>The sources</h2>${table}<div id="rout"></div>`;

  const find = document.getElementById('find');
  const hits = document.getElementById('hits');
  const runSearch = () => busy(find, hits, async () => {
    const q = new URLSearchParams({ q: document.getElementById('q').value, subject: document.getElementById('qs').value, grade: document.getElementById('qg').value.trim() });
    const r = await api(`/api/library/search?${q}`);
    hits.innerHTML = (r.results.length ? r.results.map(h => `<div class="card hit"><div class="title">${esc(h.path.replace(/^02_sources\//, ''))} · ${esc(h.label)}</div>
      <div class="passage">${esc(h.text)}</div></div>`).join('') : '') + (r.note ? msg(r.note) : '');
  }, 'Searching…');
  find.onclick = runSearch;
  document.getElementById('q').onkeydown = (e) => { if (e.key === 'Enter') runSearch(); };

  const upload = document.getElementById('upload');
  const uout = document.getElementById('uout');
  upload.onclick = () => busy(upload, uout, async () => {
    const file = document.getElementById('uf').files[0];
    if (!file) throw new Error('Choose a file first.');
    if (file.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB. Save just the pages you need as a smaller file.');
    const data = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(new Error("The file couldn't be read."));
      r.readAsDataURL(file);
    });
    const r = await api('/api/library/upload', { method: 'POST', body: { name: file.name, subject: document.getElementById('us').value,
      grades: document.getElementById('ug').value, data } });
    await libraryPage();
    document.getElementById('uout').innerHTML = msg(`Added ${r.path.replace(/^02_sources\//, '')}: ${r.pages} page(s), ${r.passages} passage(s).`);
  }, 'Reading the file…');

  const rout = document.getElementById('rout');
  document.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
    if (!confirm(`Remove "${b.dataset.name}" from the library? The file is kept in 02_sources/.removed/ in case you need it back.`)) return;
    busy(b, rout, async () => {
      await api(`/api/library/${b.dataset.remove}`, { method: 'DELETE', body: {} });
      await libraryPage();
    }, 'Removing…');
  });
}

// ── router ─────────────────────────────────────────────────────────────────
async function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const join = h.match(/^\/join\/(.+)$/);
  try {
    if (join) { me = null; header(); return await joinPage(decodeURIComponent(join[1])); }
    const reset = h.match(/^\/reset\/(.+)$/);
    if (reset) { me = null; header(); return await resetPage(decodeURIComponent(reset[1])); }
    if (h === '/signin') { me = null; header(); return signinPage(); }
    if (!me) me = await api('/api/me');
    header();
    let m;
    if ((m = h.match(/^\/class\/(\d+)$/))) return await classPage(m[1]);
    if ((m = h.match(/^\/unit\/([^/]+)\/([^/]+)$/))) return await unitPage(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
    if ((m = h.match(/^\/file\/(.+)$/))) return await filePage(decodeURIComponent(m[1]));
    if (h === '/admin') return await adminPage();
    if (h === '/curriculum') return await curriculumPage();
    if (h === '/library') return await libraryPage();
    if (h === '/feedback') return await feedbackPage();
    return await homePage();
  } catch (e) {
    if (me) $app.innerHTML = msg(e.message, true);
  }
}

window.addEventListener('hashchange', route);
route();

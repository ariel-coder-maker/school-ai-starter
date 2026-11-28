// Feedback on student work.
//
// Off until the school turns it on (00_school/student_work.md). Each piece of
// work is saved under its student code in 07_student_work/, which is never
// published. Feedback is drafted only by the providers the school allows for
// student work, never by the general model order. It is checked against the
// task's approved rubric, approved by the teacher like any other file,
// exported only once approved, and deleted with the work when the school's
// retention period ends.
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./kit.js');
const DB = require('./db.js');
const models = require('./models.js');
const checks = require('./checks.js');
const { stateOf } = require('./state.js');
const { settings, checkCode, anonymize } = require('./student_work.js');
const { approved, unitPaths, reportMd, Refused } = require('../step.js');

const ROOT = '07_student_work';
const MAX_WORK = 100000;

function where({ subject, unit }) {
  const paths = unitPaths({ subject, unit });
  return { paths, dir: `${ROOT}/${subject}/${paths.unit}` };
}

function mustBeOn() {
  const s = settings();
  if (!s.enabled) throw new Refused(`Feedback on student work isn't turned on. ${s.why}`);
  return s;
}

const body = (md) => String(md || '').replace(/^<!-- engine:[^\n]*\n/, '').replace(/^# Work[^\n]*\n+/, '').trim();

// Saves one student's work. A student's folder belongs to whoever first saved
// work there (a teacher's id, or '-' for n8n and the command line): nobody
// else can replace it, except the admin. New work replaces the old feedback,
// which described work that is no longer there.
async function submit({ subject, unit, code, text, by = '', byId = null, admin = false }) {
  mustBeOn();
  await purge({});
  const c = checkCode(code);
  const { dir } = where({ subject, unit });
  const a = anonymize(String(text || '').slice(0, MAX_WORK));
  if (!a.text) throw new Refused('There is no work to give feedback on.');
  const rel = `${dir}/${c}/work.md`;
  const me = byId == null ? '-' : String(byId);
  const existing = kit.read(rel);
  if (existing != null && !admin && String(kit.header(existing).by_id) !== me) {
    throw new Refused(`${c} is already used in this unit by another teacher. Use a different student code, or ask the admin.`);
  }
  for (const f of ['feedback.md', 'feedback.checks.md']) fs.rmSync(kit.abs(`${dir}/${c}/${f}`), { force: true });
  const owner = existing != null ? String(kit.header(existing).by_id) : me;
  kit.write(rel, `<!-- engine: kind=work by_id=${owner} added=${new Date().toISOString()} -->\n# Work · ${c}\n\n${a.text}\n`);
  return { file: rel, removed: a.removed, warnings: a.warnings, by };
}

// The model's answer as a feedback file: its own heading and any preamble are
// dropped (a heading could carry a name), the code goes in the heading, and
// the status is always DRAFT: only the teacher's approval makes it approved.
function normalizeFeedback(text, code, title) {
  const md = String(text || '').trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i, '$1').trim();
  const start = md.search(/^##\s*Criterion\s/m);
  const sections = start >= 0 ? md.slice(start) : md.replace(/^#\s[^\n]*\n?/m, '').replace(/^\s*Status:[^\n]*\n?/mi, '');
  return `# Feedback · ${code} · ${title}\nStatus: DRAFT\n\n${sections.trim()}\n`;
}

function systemPrompt() {
  return [
    "You draft feedback on one student's work, inside a school's curriculum engine.",
    `# The prompt (04_prompts/feedback.md)\n\n${kit.read('04_prompts/feedback.md') || ''}`,
    '# ENGINE MODE',
    'You are running inside the engine, not in a chat. Produce exactly one document, feedback.md, in the format the prompt gives, and nothing else: no preamble, no code fence around it.',
    'Use only the task, the rubric and the work in the user message. Never use or invent a name.',
    'Write "Status: DRAFT". The teacher reads, edits and approves it.',
  ].join('\n\n');
}

async function draft({ subject, unit, code, by = '', byId = null, feedback: notes, confirmed = false }) {
  const s = mustBeOn();
  await purge({});
  const c = checkCode(code);
  const { paths, dir } = where({ subject, unit });
  const workRel = `${dir}/${c}/work.md`;
  const work = kit.read(workRel);
  if (work == null) throw new Refused(`There is no work saved for ${c} in this unit yet.`);
  const up = {};
  for (const k of ['assessment', 'rubric']) {
    const ap = await approved(paths[k]);
    if (!ap.ok) throw new Refused(`Waiting: ${ap.why}. Feedback is written against the approved task and rubric.`);
    up[k] = ap;
  }
  const anon = anonymize(body(work));
  // A line that may be a name holds the draft: nothing is sent until the
  // teacher has checked it and confirmed it isn't one.
  if (anon.warnings.length && !confirmed) {
    throw new Refused(`This work may contain a name, so nothing was sent:\n${anon.warnings.join('\n')}\nRemove it and save the work again, or confirm it isn't a name.`);
  }
  const target = `${dir}/${c}/feedback.md`;
  const user = [
    `# Request\n\n- student code: ${c}\n- subject: ${subject}\n- unit: ${paths.unit}`,
    `# The task (approved ${path.posix.basename(paths.assessment)})\n\n${up.assessment.md.trim()}`,
    `# The rubric (approved ${path.posix.basename(paths.rubric)})\n\n${up.rubric.md.trim()}`,
    `# The student's work (${c})\n\n${anon.text}`,
    notes ? `# Redo with the teacher's notes\n\n${String(notes).slice(0, 4000)}` : '',
  ].filter(Boolean).join('\n\n---\n\n');
  const out = await models.callChain({ kind: 'feedback', target, system: systemPrompt(), user }, { only: s.providers });
  const title = ((up.rubric.md.match(/^#\s*(?:Rubric\s*·\s*)?([^\n]+)/m) || [])[1] || 'the task').trim();
  let md = normalizeFeedback(out.text, c, title);
  const builtOn = [`${paths.assessment}@${up.assessment.hash.slice(0, 12)}`, `${paths.rubric}@${up.rubric.hash.slice(0, 12)}`].join(',');
  md = `<!-- engine: kind=feedback built_on=${builtOn} model=${out.model} at=${new Date().toISOString()} -->\n${md}\n`;
  kit.write(target, md);
  // Automatic checks only: an AI review would send the work through the
  // general model order, which may include providers the school didn't allow.
  const all = checks.automatic('feedback', md, { rubric: up.rubric.md, warnings: anon.warnings, program: kit.program(), ownText: kit.ownText(subject) })
    .map(x => ({ ...x, by: 'automatic' }));
  if (out.truncated) all.push({ check: 'The answer is complete', pass: false, why: 'it was cut off at max_tokens', by: 'automatic' });
  const failed = all.filter(x => !x.pass);
  kit.write(target.replace(/\.md$/, '.checks.md'), reportMd(target, out, all, out.cost));
  await DB.logRun({ kind: 'feedback', target, model: out.model, cost: out.cost, passed: all.length - failed.length,
    failed: failed.length, problems: failed.map(f => `${f.check}: ${f.why}`) });
  return { file: target, model: out.model, cost: out.cost, checks: all, failed: failed.length, by };
}

// The work in a unit this teacher submitted (the admin sees all).
async function list({ subject, unit, byId = null, admin = false }) {
  await purge({});
  const { dir } = where({ subject, unit });
  const out = [];
  for (const code of kit.listDirs(dir)) {
    const workRel = `${dir}/${code}/work.md`;
    const work = kit.read(workRel);
    if (work == null) continue;
    const owner = kit.header(work).by_id;
    if (!admin && String(owner) !== String(byId)) continue;
    const fbRel = `${dir}/${code}/feedback.md`;
    const st = kit.exists(fbRel) ? await stateOf(fbRel) : { state: 'not made' };
    out.push({ code, work: workRel, feedback: kit.exists(fbRel) ? fbRel : null,
      state: st.state === 'not made' ? 'no feedback' : st.state, failedChecks: st.failedChecks || 0 });
  }
  return out;
}

// One row per criterion of each approved piece of feedback.
function rowsOf(code, md) {
  const text = String(md || '').replace(/<!--[\s\S]*?-->/g, '');
  return text.split(/^(?=##\s*Criterion\s)/m).slice(1).map(p => {
    const line = (label) => ((p.match(new RegExp(`^${label}:\\s*(.*)$`, 'm')) || [])[1] || '').trim();
    return { code, criterion: (p.match(/^##\s*Criterion\s+([^\n]+)/) || [])[1].trim(), level: line('Level'),
      done: line('Done well'), next: line('Next step') };
  });
}
// A cell a spreadsheet would run as a formula (=, +, -, @, tab) starts with
// an apostrophe, so it shows as text.
const csvCell = (v) => {
  let t = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

// The export is handed to the teacher, never kept on disk: a file there would
// outlive the work it holds.
async function exportUnit({ subject, unit, byId = null, admin = false }) {
  const items = (await list({ subject, unit, byId, admin })).filter(i => i.state === 'approved');
  const rows = items.flatMap(i => rowsOf(i.code, kit.read(i.feedback)));
  const csv = `code,criterion,level,done well,next step\n${rows.map(r => [r.code, r.criterion, r.level, r.done, r.next].map(csvCell).join(',')).join('\n')}\n`;
  const text = items.map(i => `${i.code}\n${rowsOf(i.code, kit.read(i.feedback)).map(r => `  ${r.criterion}\n    Done well: ${r.done}\n    Level: ${r.level}\n    Next step: ${r.next}`).join('\n')}`).join('\n\n');
  return { csv, text, count: items.length };
}

// Delete everything older than the school's retention period: each student's
// folder (work, feedback, checks) and files waiting in the inbox. A date that
// can't be read counts as old. It runs whether or not feedback is switched on,
// and before every use of feedback.
async function purge({ now = new Date() } = {}) {
  const days = settings().retentionDays;
  const old = (date) => {
    const t = date ? new Date(date).getTime() : NaN;
    return !Number.isFinite(t) || (now - t) / 864e5 > days;
  };
  const deleted = [];
  const rm = (rel) => { fs.rmSync(kit.abs(rel), { recursive: true, force: true }); deleted.push(rel); };
  for (const subject of kit.listDirs(ROOT)) {
    if (subject === 'inbox') continue;
    for (const unit of kit.listDirs(`${ROOT}/${subject}`)) {
      const udir = `${ROOT}/${subject}/${unit}`;
      for (const code of kit.listDirs(udir)) {
        const work = kit.read(`${udir}/${code}/work.md`);
        if (old(work && kit.header(work).added)) rm(`${udir}/${code}`);
      }
      // Exports are never kept (an earlier version wrote them here).
      for (const f of ['export.csv', 'export.txt']) if (fs.existsSync(kit.abs(`${udir}/${f}`))) rm(`${udir}/${f}`);
      if (!fs.readdirSync(kit.abs(udir)).length) fs.rmdirSync(kit.abs(udir));
    }
    if (!fs.readdirSync(kit.abs(`${ROOT}/${subject}`)).length) fs.rmdirSync(kit.abs(`${ROOT}/${subject}`));
  }
  const walk = (rel) => {
    let entries = [];
    try { entries = fs.readdirSync(kit.abs(rel), { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(child);
      else if (old(fs.statSync(kit.abs(child)).mtime)) rm(child);
    }
  };
  walk(`${ROOT}/inbox`);
  return { deleted };
}

// Who may open a file in 07_student_work/: the admin, or the teacher who
// submitted that student's work. Never n8n (it has no person behind it), and
// nobody for a file outside a student's folder (exports go through exportUnit).
function mayOpen(rel, user, internal) {
  const clean = String(rel || '');
  if (!clean.startsWith(`${ROOT}/`)) return true;
  if (internal || !user) return false;
  if (user.role === 'admin') return true;
  const parts = clean.split('/');
  if (parts.length < 5) return false;
  const work = kit.read(`${parts.slice(0, 4).join('/')}/work.md`);
  return !!work && String(kit.header(work).by_id) === String(user.id);
}

// The owner of one student's work in a unit: a user id, or '-' when n8n sent it.
function ownerOf({ subject, unit, code }) {
  const { dir } = where({ subject, unit });
  const work = kit.read(`${dir}/${checkCode(code)}/work.md`);
  return work == null ? null : String(kit.header(work).by_id);
}

// Every file waiting in 07_student_work/inbox/<subject>/<unit>/, named by its
// student code (7B-04.md, .txt or .docx): submitted, drafted, and taken out
// of the inbox once saved.
async function batch({ subject, unit, by = '', byId = null, admin = false }) {
  mustBeOn();
  const { paths } = where({ subject, unit });
  const inbox = `${ROOT}/inbox/${subject}/${paths.unit}`;
  const { decodeText } = require('./sources.js');
  const { readDocx } = require('./docx.js');
  const results = [];
  for (const f of kit.listFiles(inbox).filter(n => /\.(md|txt|docx)$/i.test(n)).sort()) {
    const code = f.replace(/\.[^.]+$/, '');
    try {
      const buf = fs.readFileSync(kit.abs(`${inbox}/${f}`));
      const text = /\.docx$/i.test(f) ? readDocx(buf).pages.map(p => p.text).join('\n\n') : decodeText(buf);
      const s = await submit({ subject, unit, code, text, by, byId, admin });
      fs.rmSync(kit.abs(`${inbox}/${f}`), { force: true });
      if (s.warnings.length) {
        results.push({ code: checkCode(code), removed: s.removed, warnings: s.warnings, held: true,
          error: 'held: this work may contain a name. Check it on the Feedback page, then draft it.' });
        continue;
      }
      const d = await draft({ subject, unit, code, by, byId });
      results.push({ code: checkCode(code), removed: s.removed, warnings: s.warnings, file: d.file, failed: d.failed });
    } catch (e) {
      results.push({ code, error: e.message });
    }
  }
  if (!results.length) throw new Refused(`There is nothing waiting in ${inbox}/. Put each student's work there as <code>.md, .txt or .docx.`);
  return { inbox, results };
}

// The units whose assessment and rubric are approved, so feedback can be drafted.
async function units() {
  const out = [];
  for (const subject of kit.subjects()) {
    for (const unit of kit.listDirs(`01_curriculum/${subject}/units`)) {
      let paths;
      try { paths = unitPaths({ subject, unit }); } catch (e) { continue; }
      const meta = JSON.parse(kit.read(`${paths.dir}/unit.json`) || '{}');
      const ready = (await approved(paths.assessment)).ok && (await approved(paths.rubric)).ok;
      out.push({ subject, unit, topic: meta.topic || unit, grade: meta.grade || '', ready });
    }
  }
  return out;
}

module.exports = { csvCell, submit, draft, list, exportUnit, purge, batch, units, mayOpen, ownerOf, normalizeFeedback, ROOT };

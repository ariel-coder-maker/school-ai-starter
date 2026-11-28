// The school admin's view: is the engine healthy, what does it cost, what is
// waiting, and what needs attention. And a weekly report of the same.
//
// Nothing here shows a key or student work: models are "ready" or say why
// not, and student work is only ever counted.
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./kit.js');
const DB = require('./db.js');
const models = require('./models.js');
const studentWork = require('./student_work.js');
const { gather } = require('../status.js');
const backup = require('./backup.js');

const STARTED = new Date().toISOString();

const backupFiles = () => backup.list();

// How much student work there is, and how old the oldest piece is: counts only.
function studentWorkCounts(now) {
  let pieces = 0; let oldest = null;
  const walk = (rel, depth) => {
    for (const d of kit.listDirs(rel)) {
      const child = `${rel}/${d}`;
      if (depth === 2) {
        const w = kit.read(`${child}/work.md`);
        if (w == null) continue;
        pieces++;
        const t = new Date(kit.header(w).added || 0).getTime();
        if (Number.isFinite(t)) oldest = oldest == null ? t : Math.min(oldest, t);
      } else if (!(depth === 0 && d === 'inbox')) walk(child, depth + 1);
    }
  };
  walk('07_student_work', 0);
  return { pieces, oldestDays: oldest == null ? null : Math.floor((now - oldest) / 864e5) };
}

async function health({ now = new Date() } = {}) {
  const out = { engine: { node: process.version, startedAt: STARTED }, problems: [] };
  try { await DB.db().query('select 1'); out.database = { ok: true, why: 'connected' }; } catch (e) {
    out.database = { ok: false, why: 'the engine can\'t reach its database' };
    out.problems.push('The engine can\'t reach its database. Restart it: docker compose -f engine/docker-compose.yml restart.');
    return out;
  }
  const s = await gather();
  const chain = models.chain();
  out.models = { practice: chain.some(c => c.provider === 'practice'), ready: chain.filter(c => c.usable).map(c => c.model),
    skipped: chain.filter(c => !c.usable).map(c => ({ model: c.model || c.provider, why: c.why })) };
  const e = models.embedding();
  out.embeddings = { usable: e.usable, why: e.why };
  const limit = Number(process.env.MONTHLY_LIMIT_USD || 0);
  out.spend = { monthUsd: s.spend.usd, calls: s.spend.calls, limitUsd: limit,
    byModel: (await DB.spendByModel()).map(r => ({ model: r.model, usd: r.usd, calls: r.calls })) };
  const steps = s.subjects.flatMap(sub => sub.units.flatMap(u => Object.values(u.steps))).concat(s.lessons);
  const count = (st) => steps.filter(x => x.state === st).length;
  out.work = { drafts: count('draft'), changed: count('changed since approval'), outOfDate: count('out of date'),
    failedChecks: steps.reduce((n, x) => n + (x.failedChecks || 0), 0) };
  const { rows: [lib] } = await DB.db().query(
    'select (select count(*) from library_files)::int as files, (select count(*) from library_passages)::int as passages');
  out.library = lib;
  const sw = studentWork.settings();
  out.feedback = { enabled: sw.enabled, providers: sw.providers, retentionDays: sw.retentionDays, ...studentWorkCounts(now) };
  const b = backupFiles();
  out.backups = { count: b.length, latest: b[0] ? path.posix.basename(b[0].file) : null, latestAt: b[0] ? b[0].at : null };

  const p = out.problems;
  if (!out.models.ready.length) p.push('No AI model can run: add a key to engine/.env (engine/PROVIDERS.md says where to get one).');
  if (limit > 0 && s.spend.usd >= 0.8 * limit) {
    p.push(`This month's spend ($${s.spend.usd.toFixed(2)}) is ${Math.round((100 * s.spend.usd) / limit)}% of the monthly limit ($${limit}).`);
  }
  for (const sub of s.subjects) {
    if (sub.framework !== 'VERIFIED') p.push(`${sub.subject}: its framework is ${sub.framework}, so nothing assessed can be made until a person checks it.`);
  }
  if (!b.length || now - new Date(b[0].at) > 2 * 864e5) p.push('No backup in the last two days: back up now, and import the nightly backup job into n8n.');
  if (sw.enabled && !out.models.practice) {
    const allowed = new Set(sw.providers);
    const ready = chain.some(c => c.usable && allowed.has(c.provider)) || (allowed.has('local') && process.env.LOCAL_AI_URL && process.env.LOCAL_AI_MODEL);
    if (!ready) p.push('Feedback on student work is on, but no provider the school allows for it is ready.');
  }
  if (out.feedback.oldestDays != null && out.feedback.oldestDays > sw.retentionDays) {
    p.push('Some student work is older than the school\'s retention period: run the clearing job (node feedback.js purge).');
  }
  return out;
}

const money = (n) => `$${Number(n || 0).toFixed(2)}`;

// The weekly status and spend report, written to 06_outputs/reports/.
async function report({ now = new Date() } = {}) {
  const h = await health({ now });
  const { rows: [week] } = await DB.db().query(
    "select coalesce(sum(cost_usd),0)::float as usd, count(*)::int as calls from ai_calls where at >= now() - interval '7 days'");
  const s = await gather();
  const waiting = s.subjects.flatMap(sub => sub.units.flatMap(u => Object.entries(u.steps)
    .filter(([, v]) => v.state !== 'approved' && v.state !== 'not made').map(([k, v]) => `${sub.subject} · ${u.unit} · ${k}: ${v.state}`)))
    .concat(s.lessons.filter(l => l.state !== 'approved').map(l => `${l.file}: ${l.state}`));
  const date = now.toISOString().slice(0, 10);
  const lines = [
    `# Weekly report · ${date}`, '',
    '## Needs attention', '',
    ...(h.problems.length ? h.problems.map(x => `- ${x}`) : ['- Nothing.']), '',
    '## Spend', '',
    `- Last 7 days: ${money(week.usd)} in ${week.calls} call(s).`,
    `- This month: ${money(h.spend.monthUsd)}${h.spend.limitUsd ? ` of a ${money(h.spend.limitUsd)} limit` : ''}.`,
    ...h.spend.byModel.map(m => `- ${m.model}: ${money(m.usd)} in ${m.calls} call(s) this month.`), '',
    '## Waiting for approval', '',
    ...(waiting.length ? waiting.slice(0, 30).map(x => `- ${x}`) : ['- Nothing is waiting.']),
    ...(waiting.length > 30 ? [`- …and ${waiting.length - 30} more.`] : []), '',
    '## The rest', '',
    `- AI models ready: ${h.models.ready.join(' → ') || 'none'}.`,
    `- Library: ${h.library.files} source(s), ${h.library.passages} passage(s).`,
    `- Feedback on student work: ${h.feedback.enabled ? `on, ${h.feedback.pieces} piece(s) of work kept, deleted after ${h.feedback.retentionDays} days` : 'off'}.`,
    `- Backups: ${h.backups.count}${h.backups.latestAt ? `, the latest on ${h.backups.latestAt.slice(0, 10)}` : ''}.`,
    '',
  ];
  const text = lines.join('\n');
  const file = `06_outputs/reports/${date}.md`;
  kit.write(file, text);
  return { file, text };
}

module.exports = { health, report };

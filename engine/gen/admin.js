// The school admin's tools, from the command line. The Admin page and n8n do
// the same through the engine's API; --json prints what the API sends.
//
//   node admin.js health [--json]       is everything working, and what needs attention
//   node admin.js report                this week's status and spend, to 06_outputs/reports/
//   node admin.js check-models          does each key work, and is each model still offered (free)
//   node admin.js backup                the database to the engine's private backups volume (never student work)
//   node admin.js backups               the backups, newest first
//   node admin.js restore <file> --yes  replace the database with a backup (everyone signs in again)
//
// Keys are never shown, and student work is only ever counted.
'use strict';
const fs = require('fs');
const DB = require('./lib/db.js');
const models = require('./lib/models.js');
const admin = require('./lib/admin.js');
const backup = require('./lib/backup.js');
const { Refused, parseArgs } = require('./step.js');

function healthText(h) {
  const lines = [h.problems.length ? 'Needs attention:' : 'Nothing needs attention.', ...h.problems.map(p => `  ! ${p}`), ''];
  if (h.models) {
    lines.push(`AI models ready: ${h.models.ready.join(' → ') || 'none'}${h.models.practice ? ' (practice mode: no AI, no cost)' : ''}`);
    lines.push(`Library search by meaning: ${h.embeddings.usable ? 'on' : 'off'}`);
    lines.push(`Spent this month: $${h.spend.monthUsd.toFixed(2)}${h.spend.limitUsd ? ` of a $${h.spend.limitUsd} limit` : ''}`);
    lines.push(`Waiting: ${h.work.drafts} draft(s), ${h.work.changed} changed since approval, ${h.work.outOfDate} out of date`);
    lines.push(`Library: ${h.library.files} source(s), ${h.library.passages} passage(s)`);
    lines.push(`Feedback on student work: ${h.feedback.enabled ? `on, ${h.feedback.pieces} piece(s) kept, deleted after ${h.feedback.retentionDays} days` : 'off'}`);
    lines.push(`Backups: ${h.backups.count}${h.backups.latestAt ? `, the latest on ${h.backups.latestAt.slice(0, 16).replace('T', ' ')}` : ''}`);
  }
  return lines.join('\n');
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const [cmd, arg] = a._;
  const usage = fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 10).map(l => l.replace(/^\/\/ ?/, '')).join('\n');
  const print = (obj, plain) => console.log(a.json ? JSON.stringify(obj) : plain(obj));
  try {
    await DB.ensureSchema();
    if (cmd === 'health') print(await admin.health(), healthText);
    else if (cmd === 'report') print(await admin.report({}), r => `Wrote ${r.file}.\n\n${r.text}`);
    else if (cmd === 'check-models') {
      print(await models.checkModels(), xs => xs.map(s => `${String(s.position).padStart(2)}. ${(s.model || s.provider).padEnd(24)} ${s.check || (s.usable ? 'ready' : s.why)}`).join('\n'));
    } else if (cmd === 'backup') {
      print(await backup.create({}), b => `Wrote ${b.file}: ${Object.entries(b.tables).map(([t, n]) => `${n} ${t}`).join(', ')}. Left out ${b.skipped} row(s) about student work.`);
    } else if (cmd === 'backups') {
      print(backup.list(), xs => (xs.length ? xs.map(x => `${x.file}  ${x.at.slice(0, 16).replace('T', ' ')}  ${Math.round(x.bytes / 1024)} KB`).join('\n') : 'No backups yet. Run: node admin.js backup'));
    } else if (cmd === 'restore') {
      const r = await backup.restore({ file: arg, yes: a.yes === true });
      print(r, x => `Restored ${x.file}: ${Object.entries(x.tables).map(([t, n]) => `${n} ${t}`).join(', ')}.\nEveryone signs in again. Rebuild library search with: node library.js reindex --force`);
    } else console.log(usage);
  } catch (e) {
    console.error(e instanceof Refused ? `Not done. ${e.message}` : `Something went wrong: ${e.message}`);
    process.exitCode = 1;
  } finally { await DB.close(); }
}

main();

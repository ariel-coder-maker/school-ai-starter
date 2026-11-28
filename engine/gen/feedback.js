// Feedback on student work, from the command line. The teacher page and n8n do
// the same through the engine's API; --json prints what the API sends.
//
//   node feedback.js settings
//   node feedback.js submit --subject science --unit grade_7_t1_forces --code 7B-04 --file 07_student_work/inbox/7B-04.md
//   node feedback.js draft  --subject science --unit grade_7_t1_forces --code 7B-04 [--feedback "what to change"] [--confirmed]
//   node feedback.js batch  --subject science --unit grade_7_t1_forces   (every file in 07_student_work/inbox/<subject>/<unit>/)
//   node feedback.js list   --subject science --unit grade_7_t1_forces [--json]
//   node feedback.js export --subject science --unit grade_7_t1_forces > feedback.csv
//   node feedback.js purge
//
// Off until 00_school/student_work.md says yes. Student codes, never names.
// Approve feedback like any other file: node approve.js <feedback.md> --by "Your name"
'use strict';
const fs = require('fs');
const DB = require('./lib/db.js');
const kit = require('./lib/kit.js');
const feedback = require('./lib/feedback.js');
const { settings } = require('./lib/student_work.js');
const { Refused, parseArgs } = require('./step.js');

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0];
  const usage = fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 12).map(l => l.replace(/^\/\/ ?/, '')).join('\n');
  const print = (obj, plain) => console.log(a.json ? JSON.stringify(obj) : plain(obj));
  const unit = { subject: a.subject, unit: a.unit };
  try {
    await DB.ensureSchema();
    if (cmd === 'settings') {
      print(settings(), s => `${s.enabled ? 'On' : 'Off'}. Providers that may see student work: ${s.providers.join(', ') || 'none'}. Kept for ${s.retentionDays} days.${s.enabled ? '' : `\n${s.why}`}`);
    } else if (cmd === 'submit') {
      const rel = typeof a.file === 'string' ? kit.safeRel(a.file) : null;
      if (!rel || !rel.startsWith('07_student_work/')) throw new Refused('Give the work as a file in 07_student_work/ (--file).');
      const text = kit.read(rel);
      if (text == null) throw new Refused(`${rel} isn't there.`);
      const r = await feedback.submit({ ...unit, code: a.code, text, by: 'command line', admin: true });
      print(r, x => `Saved ${x.file}.${x.removed.length ? `\nRemoved: ${x.removed.join('; ')}` : ''}${x.warnings.map(w => `\nCheck: ${w}`).join('')}`);
    } else if (cmd === 'draft') {
      const r = await feedback.draft({ ...unit, code: a.code, feedback: typeof a.feedback === 'string' ? a.feedback : undefined, by: 'command line', confirmed: a.confirmed === true });
      print(r, x => `Drafted ${x.file} with ${x.model} for $${x.cost.toFixed(4)}.\n${x.checks.map(c => `  ${c.pass ? 'pass' : 'FAIL'}  ${c.check}${c.pass ? '' : `: ${c.why}`}`).join('\n')}\nRead it, then: node approve.js ${x.file} --by "Your name"`);
    } else if (cmd === 'batch') {
      const r = await feedback.batch({ ...unit, by: 'command line', admin: true });
      print(r, x => x.results.map(i => (i.error ? `${i.code}: not done. ${i.error}` : `${i.code}: drafted${i.failed ? `, ${i.failed} check(s) failed` : ''}${i.removed.length ? ' (a name line was removed)' : ''}`)).join('\n'));
    } else if (cmd === 'list') {
      const r = await feedback.list({ ...unit, admin: true });
      print(r, xs => (xs.length ? xs.map(i => `${i.code}  ${i.state}${i.failedChecks ? ` (${i.failedChecks} check(s) failed)` : ''}`).join('\n') : 'No work in this unit yet.'));
    } else if (cmd === 'export') {
      // The CSV goes to the screen (or a file you choose), never into 07_student_work/.
      const r = await feedback.exportUnit({ ...unit, admin: true });
      if (a.json) console.log(JSON.stringify(r));
      else { process.stdout.write(r.csv); console.error(`${r.count} approved piece(s) of feedback.`); }
    } else if (cmd === 'purge') {
      const r = await feedback.purge({});
      print(r, x => (x.deleted.length ? `Deleted (past the school's retention period):\n${x.deleted.map(d => `  ${d}`).join('\n')}` : 'Nothing is past the retention period.'));
    } else {
      console.log(usage);
    }
  } catch (e) {
    console.error(e instanceof Refused ? `Not done. ${e.message}` : `Something went wrong: ${e.message}`);
    process.exitCode = 1;
  } finally { await DB.close(); }
}

main();

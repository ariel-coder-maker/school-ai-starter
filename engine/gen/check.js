// Run the automatic checks on any file: one the engine made, one you edited
// by hand, or one you made somewhere else and copied in.
//
//   node check.js 01_curriculum/science/units/grade_7_t1_forces/2_sequence.md
//   node check.js my_lesson.md --kind lesson --subject science
//
// The kind is read from the file's engine header, or from its name
// (1_outline, 2_sequence, 3_assessment, 3_rubric, _lesson, _worksheet,
// _slides, _notes, _setup, order_lists/), or given with --kind.
'use strict';
const { checkFile } = require('./lib/checkfile.js');
const { parseArgs, Refused } = require('./step.js');

const a = parseArgs(process.argv.slice(2));
const rel = a._[0];
if (!rel) { console.error('Usage: node check.js <file.md> [--kind k] [--subject s]'); process.exit(1); }
try {
  const r = checkFile(rel, { kind: a.kind, subject: a.subject });
  for (const c of r.checks) console.log(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.check}${c.pass ? '' : `: ${c.why}`}`);
  console.log(r.failed ? `\n${r.failed} check(s) failed.` : '\nEvery automatic check passed. (The AI review runs only when the engine makes a file.)');
  process.exitCode = r.failed ? 2 : 0;
} catch (e) {
  console.error(e instanceof Refused ? e.message : `Something went wrong: ${e.message}`);
  process.exitCode = 1;
}

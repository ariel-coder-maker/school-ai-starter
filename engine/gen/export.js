// Export an approved unit or lesson to the school's planner: exactly the
// fields B6 in 00_school/assessment.md lists, ready to copy one by one.
//
//   node export.js 01_curriculum/science/units/grade_7_t1_forces/1_outline.md
//   node export.js 06_outputs/<teacher>/science_<unit>/L03_lesson.md --csv
//
// Only approved work exports. --csv prints a spreadsheet (field,value) instead.
'use strict';
const fs = require('fs');
const DB = require('./lib/db.js');
const planner = require('./lib/planner.js');
const { Refused, parseArgs } = require('./step.js');

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const rel = a._[0];
  if (!rel) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(0, 7).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); return; }
  try {
    await DB.ensureSchema();
    const r = await planner.exportFile(rel);
    if (a.csv) process.stdout.write(r.csv);
    else {
      console.log(r.text);
      if (r.missing.length) console.error(`\nNot found in the file, so left blank: ${r.missing.join(', ')}.`);
      for (const c of r.close) console.error(`Check "${c.field}": taken from the closest heading, ${c.from}.`);
    }
  } catch (e) {
    console.error(e instanceof Refused ? e.message : `Something went wrong: ${e.message}`);
    process.exitCode = 1;
  } finally { await DB.close(); }
}

if (require.main === module) main();

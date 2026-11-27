// The classroom library, from the command line. The teacher page and n8n do
// the same through the engine's API; --json prints exactly what the API sends.
//
//   node library.js add 02_sources/science/reader.pdf --subject science --grades "Grade 7, Grade 8"
//   node library.js search "balanced forces" [--subject science] [--grade "Grade 7"] [--limit 5] [--json]
//   node library.js list [--subject science] [--json]
//   node library.js remove <id>
//   node library.js reindex [--force] [--under 02_sources/science]
//
// Only add sources your school is licensed to use. 02_sources/ is never published.
'use strict';
const fs = require('fs');
const DB = require('./lib/db.js');
const library = require('./lib/library.js');
const { Refused, parseArgs } = require('./step.js');

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const [cmd, arg] = a._;
  const usage = fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 9).map(l => l.replace(/^\/\/ ?/, '')).join('\n');
  const print = (obj, plain) => console.log(a.json ? JSON.stringify(obj) : plain(obj));
  try {
    await DB.ensureSchema();
    if (cmd === 'add') {
      const r = await library.add({ path: arg, subject: a.subject === true ? '' : a.subject || '', grades: a.grades === true ? [] : a.grades || [], by: 'command line' });
      print(r, x => `Added ${x.path}: ${x.pages} page(s), ${x.passages} passage(s). Search by meaning: ${x.meaning}.`);
    } else if (cmd === 'search') {
      const r = await library.search(arg, { subject: a.subject, grade: a.grade, limit: a.limit });
      print(r, x => (x.results.length ? x.results.map(h => `${h.path.replace(/^02_sources\//, '')} · ${h.label}\n  ${h.text.replace(/\s+/g, ' ').slice(0, 220)}`).join('\n\n') : '')
        + (x.note ? `${x.results.length ? '\n\n' : ''}${x.note}` : ''));
    } else if (cmd === 'list') {
      const r = await library.list({ subject: a.subject });
      print(r, xs => (xs.length ? xs.map(f => `${String(f.id).padStart(4)}  ${f.path}  ${f.subject || '(no subject)'}  ${f.grades.join(', ') || '(all grades)'}  ${f.pages} page(s)`).join('\n')
        : 'The library is empty. Add a file from 02_sources/ with: node library.js add <file> --subject <subject>'));
    } else if (cmd === 'remove') {
      const r = await library.remove({ id: arg });
      print(r, x => `Removed ${x.removed}. The file is in 02_sources/.removed/ if you need it back.`);
    } else if (cmd === 'reindex') {
      const r = await library.reindex({ by: 'command line', force: !!a.force, under: typeof a.under === 'string' ? a.under : undefined });
      print(r, x => `added ${x.added}, updated ${x.updated}, removed ${x.removed}, unchanged ${x.unchanged}`
        + (x.failed.length ? `\nCould not read:\n${x.failed.map(f => `  ${f.path}: ${f.why}`).join('\n')}` : ''));
    } else {
      console.log(usage);
    }
  } catch (e) {
    console.error(e instanceof Refused ? `Not done. ${e.message}` : `Something went wrong: ${e.message}`);
    process.exitCode = 1;
  } finally { await DB.close(); }
}

main();

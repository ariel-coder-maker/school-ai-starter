// Check before sharing: what in this folder must never leave the school, and
// what is fine inside the school but not outside it.
//
//   node share_check.js                (the kit folder; in the engine, or with any Node)
//   node share_check.js <folder>       any other folder, such as a copy you are about to send
//
// It changes nothing, and never shows the text it found: only where, and what kind.
// Exit 0: nothing that must never be shared. 1: something that must not be shared.
'use strict';
const path = require('path');
const share = require('./lib/share.js');

const dir = path.resolve(process.argv[2] || process.env.KIT_DIR || path.join(__dirname, '..', '..'));
const r = share.check(dir);
const group = (level) => r.findings.filter(f => f.level === level);
const print = (title, list) => {
  if (!list.length) return;
  console.log(`\n${title}`);
  for (const kind of [...new Set(list.map(f => f.kind))]) {
    console.log(`  ${kind}: ${share.ADVICE[kind] || ''}`);
    for (const f of list.filter(x => x.kind === kind)) console.log(`    ${f.where}`);
  }
};

console.log(`Checked ${r.filesScanned} file(s) in ${dir}.`);
for (const n of r.notes) console.log(`Note: ${n}`);
const never = group('never');
print('Never share these:', never);
print('Only inside your school:', group('inside'));
print('Check these yourself:', group('check'));
console.log('');
if (never.length) {
  console.log(`Don't share yet: fix the ${never.length} thing(s) under "Never share these".`);
  process.exitCode = 1;
} else if (group('inside').length) {
  console.log('Safe to share inside your school. Before sharing outside it, take out what is listed under "Only inside your school".');
} else {
  console.log('Nothing found: safe to share.');
}

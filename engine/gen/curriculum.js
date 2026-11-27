// Load a subject's curriculum framework: the criteria and their strands that
// everything assessed is built and checked against.
//
//   node curriculum.js pack   --subject sciences --group sciences            (IB MYP schools)
//   node curriculum.js load   --subject science  --from 02_sources/guide.pdf (everyone else; or a web address)
//   node curriculum.js verify --subject science  --by "Your name"
//
// The program answer (A8 in 00_school/school_profile.md) decides which: an IB
// MYP school loads the IB pack, and any other school loads its own document.
// Either way the framework stays UNVERIFIED, and nothing assessed is made,
// until a person has read it line by line and marked it checked.
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./lib/kit.js');
const DB = require('./lib/db.js');
const models = require('./lib/models.js');
const checks = require('./lib/checks.js');
const { readSource, selectPages } = require('./lib/sources.js');
const { PACK_GROUPS } = require('./lib/programs.js');
const { Refused, reportMd, parseArgs } = require('./step.js');

const SUBJECT = /^[a-z0-9_]{1,40}$/;

function subjectDir(subject, create = true) {
  if (!SUBJECT.test(String(subject || ''))) {
    throw new Refused(`"${subject}" is not a subject name. Use lowercase letters, numbers and _ (for example "science").`);
  }
  const dir = `01_curriculum/${subject}`;
  if (create && !kit.exists(`${dir}/README.md`)) kit.write(`${dir}/README.md`, kit.read('01_curriculum/_template/README.md') || `# ${subject}\n`);
  return dir;
}

// Keep the version being replaced, so nothing a person wrote is lost.
function keepOld(rel) {
  const old = kit.read(rel);
  if (old == null) return;
  kit.write(`${path.posix.dirname(rel)}/.versions/${path.posix.basename(rel, '.md')}.${Date.now()}.md`, old);
}

function setLine(md, label, value) {
  const re = new RegExp(`^\\s*(?:\\*\\*)?${label}:?(?:\\*\\*)?:?.*$`, 'mi');
  const line = `**${label}:** ${value}`;
  if (re.test(md)) return md.replace(re, line);
  return md.replace(/^(#[^\n]*\n)/, `$1\n${line}\n`);
}

async function pack({ subject, group }) {
  if (kit.program() !== 'ib-myp') {
    throw new Refused('The IB pack is only for an IB MYP school (A8 in 00_school/school_profile.md). Load your own curriculum with: node curriculum.js load --subject <subject> --from <document>.');
  }
  if (!PACK_GROUPS.includes(group)) throw new Refused(`"${group}" is not an IB MYP subject group. Groups: ${PACK_GROUPS.join(', ')}.`);
  const dir = subjectDir(subject);
  const framework = `${dir}/framework.md`;
  keepOld(framework);
  kit.write(framework, kit.read(`tracks/ib/criteria/${group}.md`));
  const programFile = '00_school/program.md';
  const checksFile = '05_checks/program_checks.md';
  if (!kit.exists(programFile)) kit.write(programFile, kit.read('tracks/ib/program.md'));
  if (!kit.exists(checksFile)) kit.write(checksFile, kit.read('tracks/ib/checks.md'));
  return { framework, programFile, checksFile };
}

function systemPrompt() {
  return [
    'You are the curriculum loader inside a school\'s curriculum engine.',
    `# The prompt (04_prompts/curriculum_loader.md)\n\n${kit.read('04_prompts/curriculum_loader.md') || ''}`,
    `# The format to fill (tracks/general/framework_template.md)\n\n${kit.read('tracks/general/framework_template.md') || ''}`,
    '# ENGINE MODE',
    'You are running inside the engine, not in a chat. Produce exactly one document, framework.md, in the format above, and nothing else: no preamble, no code fence around it.',
    'Use only the pages in the user message. Every row cites the page or section it came from. Never add a row the pages do not contain.',
    'Do not ask questions and do not wait. List anything unclear under a final heading "## Questions for the teacher".',
    'Write "**Status:** UNVERIFIED". A person checks it later.',
  ].join('\n\n');
}

async function load({ subject, from }) {
  if (kit.program() === 'ib-myp') {
    throw new Refused('This is an IB MYP school: use the IB pack (node curriculum.js pack --subject <subject> --group <group>), then paste the strand wording from your guide.');
  }
  if (!from) throw new Refused('Say where the document is (--from): a file in 02_sources/ or a web address.');
  const dir = subjectDir(subject);
  const target = `${dir}/framework.md`;
  const source = await readSource(from);
  const pages = selectPages(source.pages);
  if (!pages.length) throw new Refused('No part of that document could be read in one go. Save just the assessment pages in 02_sources/ and load that.');
  const school = kit.read('00_school/school_profile.md') || '';
  const user = [
    `# Request\n\n- subject: ${subject}\n- document: ${source.origin}\n- pages given: ${pages.map(p => p.n).join(', ')} of ${source.pages.length}`,
    `# The school's program (00_school/)\n\n${school.trim()}\n\n${(kit.read('00_school/program.md') || '').trim()}`,
    `# The document\n\n${pages.map(p => `[page ${p.n}]\n${p.text}`).join('\n\n')}`,
  ].join('\n\n---\n\n');

  const out = await models.callChain({ kind: 'framework', target, system: systemPrompt(), user });
  let md = out.text.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i, '$1').trim();
  md = setLine(md, 'Status', 'UNVERIFIED');
  md = setLine(md, 'Source document', source.origin);
  md = setLine(md, 'Checked by', 'not yet');
  keepOld(target);
  kit.write(target, `${md}\n`);

  const ctx = { subject, fw: kit.framework(subject), cal: kit.calendar(), program: kit.program(), ownText: kit.ownText(subject) };
  const all = checks.automatic('framework', md, ctx).map(c => ({ ...c, by: 'automatic' }));
  if (out.truncated) all.push({ check: 'The answer is complete', pass: false, why: 'it was cut off at max_tokens: load fewer pages, or raise max_tokens in model_chain.json', by: 'automatic' });
  const failed = all.filter(c => !c.pass);
  kit.write(`${dir}/framework.checks.md`, reportMd(target, out, all, out.cost));
  await DB.logRun({ kind: 'framework', target, model: out.model, cost: out.cost, passed: all.length - failed.length,
    failed: failed.length, problems: failed.map(f => `${f.check}: ${f.why}`) });
  return { file: target, model: out.model, cost: out.cost, checks: all, failed: failed.length };
}

async function verify({ subject, by }) {
  const name = String(by || '').replace(/[\r\n|<>*`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) throw new Refused('Say who checked it (--by "Your name").');
  const dir = subjectDir(subject, false);
  const rel = `${dir}/framework.md`;
  const md = kit.read(rel);
  if (md == null) throw new Refused(`There is no ${rel} yet. Load the curriculum first.`);
  const coded = kit.tables(md).filter(t => t.headers.some(h => /^code$/i.test(h)));
  const rows = coded.flatMap(t => t.rows.filter(r => Object.values(r).some(v => String(v).trim())));
  if (!rows.some(r => String(kit.col(r, 'Code') || '').trim())) {
    throw new Refused(`${rel} has no criteria yet. Load the curriculum first.`);
  }
  const todo = [];
  for (const r of rows) {
    for (const [h, v] of Object.entries(r)) {
      if (!/^(wording|strands)$/i.test(h)) continue;
      const cell = String(v || '').replace(/<!--[\s\S]*?-->/g, '').trim();
      if (!cell || /^todo\b/i.test(cell)) todo.push(kit.col(r, 'Code') || '?');
    }
  }
  if (todo.length) {
    throw new Refused(`Not checked: the wording is still TODO or empty for ${todo.slice(0, 10).join(', ')}${todo.length > 10 ? '…' : ''}. Paste it from your guide first.`);
  }
  const date = new Date().toISOString().slice(0, 10);
  kit.write(rel, setLine(setLine(md, 'Status', 'VERIFIED'), 'Checked by', `${name} · ${date}`));
  return { subject, by: name };
}

// What the Admin page shows: the program, each subject's framework status, and
// what can be loaded from where.
const SOURCE_EXT = /\.(pdf|html?|txt|md)$/i;
function overview() {
  const program = kit.program();
  const subjects = kit.subjects().filter(s => !s.startsWith('_')).map(subject => {
    const fw = kit.framework(subject);
    return { subject, status: fw.status, codes: [...fw.codes].length };
  });
  let sources = [];
  try { sources = fs.readdirSync(kit.abs('02_sources')).filter(f => SOURCE_EXT.test(f)).sort(); } catch (e) { /* no folder yet */ }
  return { program, subjects, packGroups: program === 'ib-myp' ? PACK_GROUPS : [], sources };
}

// A person's edit (for example pasted strand wording). The older version is
// kept, and the status goes back to UNVERIFIED unless the text sets it itself.
function saveFramework({ subject, text }) {
  const dir = subjectDir(subject, false);
  const rel = `${dir}/framework.md`;
  const t = String(text == null ? '' : text);
  if (!t.trim()) throw new Refused('The framework is empty. Nothing was saved.');
  if (t.length > 200000) throw new Refused('That is too long to be a framework (over 200,000 characters).');
  if (kit.read(rel) == null) throw new Refused(`There is no ${rel} yet. Load the curriculum first.`);
  keepOld(rel);
  // Any edit needs checking again. Only verify() marks a framework VERIFIED,
  // so a saved text can't keep, or claim, a check nobody made.
  kit.write(rel, setLine(setLine(t, 'Status', 'UNVERIFIED'), 'Checked by', 'not yet'));
  return { file: rel };
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0];
  const usage = fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 6).map(l => l.replace(/^\/\/ ?/, '')).join('\n');
  try {
    if (cmd === 'pack') {
      const r = await pack(a);
      console.log(`Wrote ${r.framework} (UNVERIFIED). Paste the strand wording from your school's guide, then: node curriculum.js verify --subject ${a.subject} --by "Your name"`);
    } else if (cmd === 'load') {
      await DB.ensureSchema();
      const r = await load(a);
      console.log(`Wrote ${r.file} (UNVERIFIED) with ${r.model} for $${r.cost.toFixed(4)}.`);
      for (const c of r.checks) console.log(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.check}${c.pass ? '' : `: ${c.why}`}`);
      console.log(`\nRead it next to the document, row by row. Then: node curriculum.js verify --subject ${a.subject} --by "Your name"`);
    } else if (cmd === 'verify') {
      const r = await verify(a);
      console.log(`01_curriculum/${r.subject}/framework.md is VERIFIED, checked by ${r.by}.`);
    } else {
      console.log(usage);
    }
  } catch (e) {
    console.error(e instanceof Refused ? `Not done. ${e.message}` : `Something went wrong: ${e.message}`);
    process.exitCode = 1;
  } finally { await DB.close(); }
}

if (require.main === module) main();
module.exports = { pack, load, verify, overview, saveFramework };

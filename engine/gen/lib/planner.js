// The planner export: an approved unit outline or lesson as exactly the fields
// the school's planner asks for (B6 in 00_school/assessment.md), as CSV and as
// text ready to copy field by field. Nothing is kept on disk.
'use strict';
const path = require('path');
const kit = require('./kit.js');
const { stateOf } = require('./state.js');
const { csvCell, ROOT: STUDENT_WORK } = require('./feedback.js');

const refuse = (msg) => { const { Refused } = require('../step.js'); return new Refused(msg); };

// B6: the platform, and the comma-separated fields each kind of plan must fill.
function requiredFields() {
  const md = kit.read('00_school/assessment.md') || '';
  const line = (re) => ((md.match(re) || [])[1] || '').trim();
  const list = (v) => (/^(TODO\b.*)?$/i.test(v) ? [] : v.split(',').map(s => s.trim().replace(/\.$/, '')).filter(Boolean));
  const platform = line(/^-\s*Platform[^:\n]*:[ \t]*([^\n]*)$/mi);
  return {
    platform: /^(TODO\b.*)?$/i.test(platform) ? '' : platform,
    unit: list(line(/^-\s*Fields every \*\*unit\*\* plan must fill:[ \t]*([^\n]*)$/mi)),
    lesson: list(line(/^-\s*Fields every \*\*lesson\*\* plan must fill:[ \t]*([^\n]*)$/mi)),
  };
}

const STOP = new Set(['with', 'and', 'the', 'a', 'of', 'for']);
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/)
  .filter(w => w && !STOP.has(w)).map(w => (w.length > 3 ? w.replace(/s$/, '') : w));
const within = (a, b) => a.length > 0 && a.every(w => b.includes(w));
// Same words, or one heading's words all in the other's.
const matches = (heading, field) => {
  const h = words(heading); const f = words(field);
  return within(h, f) || within(f, h);
};
const exact = (heading, field) => words(heading).join(' ') === words(field).join(' ');

// The file's headings at one level, each with the text under it.
function sections(md, level) {
  const hashes = '#'.repeat(level);
  const out = [];
  let cur = null;
  for (const ln of String(md).replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const m = ln.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (m && m[1].length <= level) {
      if (cur) out.push(cur);
      cur = m[1].length === level ? { heading: m[2], lines: [] } : null;
    } else if (cur) cur.lines.push(ln);
  }
  if (cur) out.push(cur);
  return out.map(s => ({ heading: s.heading, text: s.lines.join('\n').trim() }));
}

// "As above.", "See above.", "Same as above (see the table)." and the like:
// the field's own section says it, so the export looks there instead.
const SAYS_NOTHING = /^$|^(see|same as|as|all)?\s*(the\s+)?(section\s+)?above\b[^\n]{0,40}$/i;
// The model's own sections are never matched loosely to a planner field.
const OWN_SECTIONS = /^(questions for the teacher|connects to|every required planner field)\b/i;
// The heading with the field's exact words, or failing that the closest one.
// It is flagged close, for the teacher to check, when one of the field's words
// is in neither the heading nor its text ("success criteria" under
// "## Objective"); "plan with minutes" under "## Plan" says its minutes.
function pick(list, field) {
  const same = list.find(s => exact(s.heading, field));
  if (same) return { ...same, close: false };
  const near = list.find(s => !OWN_SECTIONS.test(s.heading) && matches(s.heading, field));
  if (!near) return null;
  const said = words(`${near.heading} ${near.text}`);
  return { ...near, close: words(field).some(w => !said.includes(w)) };
}

function fieldsFrom(md, fields) {
  const top = sections(md, 2);
  const listed = top.find(s => /^every required planner field/i.test(s.heading));
  const own = listed ? sections(`## x\n${listed.text}`, 3) : [];
  const body = top.filter(s => s !== listed);
  return fields.map(field => {
    const mine = pick(own, field);
    if (mine && !SAYS_NOTHING.test(mine.text.trim())) return { field, text: mine.text, from: `### ${mine.heading}`, close: mine.close };
    const s = pick(body, field);
    return s ? { field, text: s.text, from: `## ${s.heading}`, close: s.close } : { field, text: '', from: null, close: false };
  });
}

async function exportFile(rel) {
  if (!String(rel || '').trim()) throw refuse('Say which file to export.');
  let file;
  try { file = kit.safeRel(rel); } catch (e) { throw refuse(e.message); }
  if (file === STUDENT_WORK || file.startsWith(`${STUDENT_WORK}/`)) throw refuse('Student work is never exported to a planner.');
  const kind = /(^|\/)1_outline\.md$/.test(file) ? 'unit' : /_lesson\.md$/.test(file) ? 'lesson' : null;
  if (!kind) throw refuse(`${file} is not a unit outline or a lesson. Export a unit's 1_outline.md or a lesson's Lnn_lesson.md.`);
  const st = await stateOf(file);
  if (st.state === 'not made') throw refuse(`${file} has not been made yet.`);
  if (st.state !== 'approved') throw refuse(`${file} is ${st.state}. Only approved work goes to the planner: approve it first.`);
  const req = requiredFields();
  const fields = req[kind];
  if (!fields.length) throw refuse(`B6 in 00_school/assessment.md doesn't list the fields every ${kind} plan must fill. Fill it in first.`);
  const rows = fieldsFrom(kit.read(file), fields);
  const csv = `field,value\n${rows.map(r => [r.field, r.text].map(csvCell).join(',')).join('\n')}\n`;
  const text = rows.map(r => `${r.field}\n\n${r.text}`).join('\n\n');
  return { file, platform: req.platform, kind, rows, missing: rows.filter(r => !r.from).map(r => r.field),
    close: rows.filter(r => r.close).map(r => ({ field: r.field, from: r.from })), csv, text,
    name: `${path.basename(file, '.md')}_planner` };
}

module.exports = { requiredFields, fieldsFrom, exportFile };

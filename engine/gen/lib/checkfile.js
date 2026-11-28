// The automatic checks on any one file: one the engine made, one a teacher
// edited by hand, or one made somewhere else and copied in. The command
// (check.js), the teacher page and n8n all use this.
'use strict';
const path = require('path');
const kit = require('./kit.js');
const checks = require('./checks.js');

const refuse = (msg) => { const { Refused } = require('../step.js'); return new Refused(msg); };

const KINDS = 'outline, sequence, assessment, rubric, lesson, worksheet, slides, notes, setup, order_list';

// The kind from the file's engine header, or else from its name.
function kindOf(rel, md) {
  const h = kit.header(md);
  if (h.kind) return h.kind;
  const n = path.basename(rel);
  return [[/1_outline\.md$/, 'outline'], [/2_sequence\.md$/, 'sequence'], [/3_assessment\.md$/, 'assessment'],
    [/3_rubric\.md$/, 'rubric'], [/_lesson\.md$/, 'lesson'], [/_worksheet\.md$/, 'worksheet'], [/_slides\.md$/, 'slides'],
    [/_notes\.md$/, 'notes'], [/_setup\.md$/, 'setup'], [/order_lists\//, 'order_list']].find(([re]) => re.test(rel) || re.test(n))?.[1] || null;
}

function checkFile(rel, { kind: givenKind, subject: givenSubject } = {}) {
  const md = rel ? kit.read(rel) : null;
  if (!md) throw refuse(rel ? `Can't read ${rel}.` : 'Say which file to check.');
  const kind = givenKind || kindOf(rel, md);
  if (!kind) throw refuse(`Say what kind of file this is (${KINDS}).`);
  // A kind with no checks of its own would "pass" having checked almost nothing.
  if (!checks.KNOWN_KINDS.includes(kind)) throw refuse(`"${kind}" isn't a kind of file the checks know. Kinds: ${KINDS}.`);
  const subject = givenSubject || (rel.match(/01_curriculum\/([^/]+)\//) || [])[1] || (rel.match(/06_outputs\/[^/]+\/([^_/]+)_/) || [])[1];
  const result = checks.automatic(kind, md, {
    subject, fw: subject ? kit.framework(subject) : { status: 'MISSING', codes: new Set(), strands: [] }, cal: kit.calendar(),
    program: kit.program(), ownText: kit.ownText(subject),
    // Teacher notes and set-up sheets are checked against the Lnn_lesson.md beside them.
    lesson: kind === 'notes' || kind === 'setup' ? kit.read(rel.replace(/_(notes|setup)\.md$/, '_lesson.md')) : undefined,
  });
  return { file: rel, kind, subject: subject || null, checks: result, failed: result.filter(c => !c.pass).length };
}

module.exports = { checkFile, kindOf, KINDS };

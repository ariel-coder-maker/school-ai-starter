// Student work: what the school has decided, student codes, and taking names
// out of the work before it is saved or sent anywhere.
//
// Feedback on student work is off until 00_school/student_work.md says yes and
// names the providers that may see it. That list is the school's, separate
// from the general model order, and empty by default.
'use strict';
const kit = require('./kit.js');
const { Refused } = require('../step.js');

const FILE = '00_school/student_work.md';

function settings() {
  const md = kit.read(FILE);
  const off = (why) => ({ enabled: false, providers: [], retentionDays: 30, why });
  if (md == null) return off(`Feedback on student work is off: the school hasn't set it up in ${FILE} yet (the admin does this, after recording the school's policy).`);
  const rows = kit.tables(md).flatMap(t => t.rows);
  const value = (re) => {
    const row = rows.find(r => re.test(String(kit.col(r, 'Setting') || '')));
    const v = row ? String(kit.col(row, 'Value') || '').trim() : '';
    return /^todo\b/i.test(v) ? '' : v;
  };
  const enabled = /^yes\b/i.test(value(/feedback on student work/i));
  const providers = value(/providers that may see/i).split(/[,;]/).map(s => s.trim().toLowerCase()).filter(Boolean);
  // A retention period that can't be read never means "keep it longer": the
  // feature stays off, and work is deleted after a day.
  const raw = value(/keep student work/i);
  let retentionDays = 30;
  if (raw) {
    const m = raw.match(/^(\d+)\s*(?:days?)?$/i);
    if (!m || Number(m[1]) < 1) {
      return { ...off(`Feedback on student work is off: "Keep student work for (days)" in ${FILE} must be a whole number of days, at least 1 (it says "${raw}").`), retentionDays: 1 };
    }
    retentionDays = Math.min(Number(m[1]), 3650);
  }
  if (!enabled) return { ...off(`Feedback on student work is off: ${FILE} doesn't say yes.`), retentionDays };
  return { enabled, providers, retentionDays, why: providers.length ? 'on' : `On, but no provider may see student work yet: name one in ${FILE}.` };
}

// A code like 7B-04: letters and digits, a dash, letters and digits, with at
// least one digit, so a name ("Mary-Smith") can never pass as a code.
function checkCode(code) {
  const c = String(code || '').trim();
  if (!/^(?=[A-Za-z0-9-]*\d)[A-Za-z0-9]{1,8}-[A-Za-z0-9]{1,8}$/.test(c)) throw new Refused('A student code looks like 7B-04: no names.');
  return c.toUpperCase();
}

// Lines that name the student are removed: a label (name, student name, full
// name, student, by), however it is written (bold, a list item, a table cell),
// followed by ":", " - " or "|". Lines that only look like a name are flagged
// for the teacher to check, never guessed at.
const LIST = String.raw`(?:[-*>]\s+|\|\s*)?`;
const NAME_LINE = new RegExp(String.raw`^\s*${LIST}(?:\*\*|__)?\s*(?:student(?:['’]s)?\s+name|full\s+name|names?|student|by)\s*(?:\*\*|__)?\s*(?::|\s[-–]\s|\|)\s*(?:\*\*|__)?\s*\S`, 'i');
const BY_LINE = /^\s*(?:[-*>]\s+)?(?:[Ww]ritten\s+)?[Bb]y\s+\p{Lu}/u;
const SIGNATURE = /^\s*(?:[-*>]\s+)?\p{Lu}[\p{Ll}'’]+(?:[-\s]\p{Lu}[\p{Ll}'’]+){1,3}(?:\s*,\s*[\p{L}\p{N}]{1,6})?\s*$/u;
const CAPITALS = /^\s*(?:[-*>]\s+)?\p{Lu}{2,}(?:\s+\p{Lu}{2,}){1,3}\s*$/u;
const MY_NAME = /\bmy name is\s+\p{Lu}/iu;
function anonymize(text) {
  const removed = []; const warnings = []; const kept = [];
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    if (NAME_LINE.test(line)) { removed.push(line.trim()); continue; }
    if (BY_LINE.test(line) || SIGNATURE.test(line) || CAPITALS.test(line)) {
      warnings.push(`This line may be a name: "${line.trim().slice(0, 80)}". Check it, and remove it if it is.`);
    } else if (MY_NAME.test(line)) warnings.push(`This line may give a name: "${line.trim().slice(0, 80)}". Check it.`);
    kept.push(line);
  }
  return { text: kept.join('\n').trim(), removed, warnings };
}

module.exports = { settings, checkCode, anonymize, FILE };

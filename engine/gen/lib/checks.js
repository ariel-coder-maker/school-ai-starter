// Checks run on everything the engine makes, before a teacher sees it.
//
// Two kinds:
//   automatic: the rules in 05_checks/starter_checks.md that a script can test
//              exactly: lesson counts, minutes that add up, codes that exist
//              in the framework, strands practised before they're assessed.
//   review:    one AI read of the output against the school's own
//              05_checks/checks.md, for the rules only a reader can judge.
//
// A failed check never sends the work to another model. It is listed on the
// output, so the teacher can read it and regenerate with feedback.
'use strict';
const kit = require('./kit.js');
const { IB_ONLY_TERMS, KEY_CONCEPTS, GLOBAL_CONTEXTS } = require('./programs.js');

const KINDS_OF_WORK = ['hook', 'retrieval', 'bridge', 'explain', 'i-do', 'we-do', 'practice', 'investigate',
  'discuss', 'apply-new-context', 'evaluate', 'create', 'formative', 'summative', 'self-check', 'exit'];
const NOT_REAL_WORK = new Set(['hook', 'retrieval', 'bridge', 'self-check', 'exit']);
const LESSON_KINDS = ['concept', 'practice', 'formative', 'summative', 'low-load', 'reflection', 'flex'];
const SLIDE_PURPOSES = ['agenda', 'hook', 'retrieval', 'bridge', 'explain', 'i-do', 'we-do', 'check', 'practice',
  'instructions', 'summary', 'exit'];

const ok = (check, why) => ({ check, pass: true, why: why || '' });
const no = (check, why) => ({ check, pass: false, why });
const norm = (s) => String(s || '').toLowerCase().replace(/[`*]/g, '').trim();

// Codes in a cell, with a bare criterion letter ("C") expanded to its strands.
function expand(codes, fw) {
  const out = new Set();
  for (const c of codes) {
    if (/^[A-Z]$/.test(c) && fw.strands.some(s => s.startsWith(`${c}.`))) {
      fw.strands.filter(s => s.startsWith(`${c}.`)).forEach(s => out.add(s));
    } else out.add(c);
  }
  return out;
}

function unknownCodes(codes, fw) {
  if (!fw.codes.size) return [];
  return [...codes].filter(c => !fw.codes.has(c));
}

function codesExist(name, cells, fw) {
  if (fw.status === 'MISSING') return no(name, 'the subject has no framework.md, so codes cannot be checked');
  const all = new Set(cells.flatMap(c => kit.codesIn(c)));
  const bad = unknownCodes(all, fw);
  return bad.length ? no(name, `not in framework.md: ${bad.join(', ')}`) : ok(name, `${all.size} code(s), all in framework.md`);
}

function frameworkVerified(fw) {
  return fw.status === 'VERIFIED'
    ? ok('The framework has been checked by a person (VERIFIED)')
    : no('The framework has been checked by a person (VERIFIED)', `framework.md is ${fw.status}: nothing assessed may be built on it yet`);
}

function outline(md, ctx) {
  const r = [];
  const iq = kit.tableWith(md, 'Type', 'Question');
  const types = iq ? iq.rows.map(x => norm(kit.col(x, 'Type'))) : [];
  r.push(['factual', 'conceptual', 'debatable'].every(t => types.includes(t))
    ? ok('Inquiry questions: factual, conceptual and debatable')
    : no('Inquiry questions: factual, conceptual and debatable', `found: ${types.join(', ') || 'no inquiry question table'}`));
  const assessed = kit.tableWith(md, 'Criterion', 'Strands');
  r.push(assessed
    ? codesExist('Every criterion and strand exists in framework.md', assessed.rows.flatMap(x => [kit.col(x, 'Criterion'), kit.col(x, 'Strands')]), ctx.fw)
    : no('Every criterion and strand exists in framework.md', 'no "What is assessed" table with Criterion and Strands columns'));
  const std = kit.read(`01_curriculum/${ctx.subject}/standards.md`);
  const used = kit.tableWith(md, 'Code', 'Wording');
  if (std && used) {
    const known = new Set(kit.tables(std).flatMap(t => t.rows.map(x => norm(kit.col(x, 'Code')))).filter(Boolean));
    const bad = used.rows.map(x => norm(kit.col(x, 'Code'))).filter(c => c && !known.has(c));
    r.push(bad.length ? no('Every standard code exists in standards.md', `not found: ${bad.join(', ')}`)
      : ok('Every standard code exists in standards.md'));
  }
  return r;
}

function sequence(md, ctx) {
  const r = [];
  const t = kit.tableWith(md, 'Lesson', 'Kind');
  if (!t) return [no('Has the lesson sequence table', 'no table with Lesson and Kind columns')];
  const rows = t.rows;
  const want = ctx.cal.lessonsPerUnit;
  r.push(!want ? no('Exactly the number of lessons in calendar.md (B4)', 'B4 (lessons per unit) is TODO in 00_school/calendar.md')
    : rows.length === want ? ok('Exactly the number of lessons in calendar.md (B4)', `${want} lessons`)
      : no('Exactly the number of lessons in calendar.md (B4)', `${rows.length} lessons, calendar.md says ${want}. Rejected: redo it, don't pad or trim`));
  const nums = rows.map(x => Number(kit.col(x, 'Lesson')));
  r.push(nums.every((n, i) => n === i + 1) ? ok('Lessons numbered 1, 2, 3… in order')
    : no('Lessons numbered 1, 2, 3… in order', `found ${nums.join(', ')}`));
  const kinds = rows.map(x => norm(kit.col(x, 'Kind')));
  const badKinds = [...new Set(kinds.filter(k => !LESSON_KINDS.includes(k)))];
  r.push(badKinds.length ? no('Every lesson has a known kind', `unknown: ${badKinds.join(', ')} (allowed: ${LESSON_KINDS.join(', ')})`)
    : ok('Every lesson has a known kind'));
  const practisedCol = (x) => kit.col(x, 'Criteria');
  r.push(codesExist('Every criterion and strand practised exists in framework.md', rows.map(practisedCol), ctx.fw));
  const summatives = rows.map((x, i) => ({ x, i })).filter(o => norm(kit.col(o.x, 'Kind')) === 'summative');
  if (!summatives.length) r.push(no('Has a summative', 'no lesson of kind "summative"'));
  else {
    const missing = [];
    for (const s of summatives) {
      const assessed = expand(kit.codesIn(practisedCol(s.x)), ctx.fw);
      const before = new Set(rows.slice(0, s.i).filter(x => norm(kit.col(x, 'Kind')) !== 'summative')
        .flatMap(x => [...expand(kit.codesIn(practisedCol(x)), ctx.fw)]));
      for (const c of assessed) if (c.includes('.') && !before.has(c)) missing.push(`${c} (lesson ${s.i + 1})`);
    }
    r.push(missing.length ? no('Every strand a summative assesses is practised in an earlier lesson', `never practised first: ${[...new Set(missing)].join(', ')}`)
      : ok('Every strand a summative assesses is practised in an earlier lesson'));
    const last = summatives[summatives.length - 1].i;
    const after = rows[last + 1] ? norm(kit.col(rows[last + 1], 'Kind')) : null;
    r.push(!after || ['low-load', 'reflection'].includes(after) ? ok('The lesson after the last summative is low-load')
      : no('The lesson after the last summative is low-load', `lesson ${last + 2} is "${after}": the teacher is grading`));
  }
  const formatives = rows.filter(x => norm(kit.col(x, 'Kind')) === 'formative');
  const partial = [];
  for (const f of formatives) {
    const codes = kit.codesIn(practisedCol(f));
    const crits = [...new Set(codes.map(c => c.split('.')[0]))];
    for (const c of crits) {
      const all = ctx.fw.strands.filter(s => s.startsWith(`${c}.`));
      const has = expand(codes, ctx.fw);
      const miss = all.filter(s => !has.has(s));
      if (all.length && miss.length) partial.push(`lesson ${kit.col(f, 'Lesson')} misses ${miss.join(', ')}`);
    }
  }
  r.push(partial.length ? no('A formative task covers every strand of its criterion', partial.join('; '))
    : ok('A formative task covers every strand of its criterion'));
  return r;
}

function assessment(md, ctx) {
  const r = [frameworkVerified(ctx.fw)];
  const q = kit.tableWith(md, '#', 'Criterion');
  if (!q) return r.concat(no('Has the questions table', 'no table with # and Criterion columns'));
  r.push(codesExist('Every question names a criterion and strand in framework.md', q.rows.map(x => kit.col(x, 'Criterion')), ctx.fw));
  const assessed = new Set(q.rows.flatMap(x => kit.codesIn(kit.col(x, 'Criterion'))).filter(c => c.includes('.')));
  const where = kit.tableWith(md, 'Strand', 'Practised');
  const listed = new Set(where ? where.rows.map(x => kit.codesIn(kit.col(x, 'Strand'))).flat() : []);
  const miss = [...assessed].filter(c => !listed.has(c));
  r.push(miss.length ? no('"Where it was practised" covers every assessed strand', `missing: ${miss.join(', ')}`)
    : ok('"Where it was practised" covers every assessed strand'));
  return r;
}

function lesson(md, ctx) {
  const r = [];
  const t = kit.tableWith(md, '#', 'Section', 'Minutes');
  if (!t) return [no('Has the lesson plan table', 'no table with #, Section and Minutes columns')];
  const total = t.rows.reduce((s, x) => s + (Number(String(kit.col(x, 'Minutes')).replace(/[^\d.]/g, '')) || 0), 0);
  const want = ctx.cal.taughtMinutes;
  r.push(!want ? no('Minutes add up to the taught minutes (B3)', 'B3 (minutes taught) is TODO in 00_school/calendar.md')
    : total === want ? ok('Minutes add up to the taught minutes (B3)', `${total} minutes`)
      : no('Minutes add up to the taught minutes (B3)', `${total} minutes planned, ${want} taught`));
  const kinds = t.rows.map(x => norm(kit.col(x, 'Kind')));
  const bad = [...new Set(kinds.filter(k => k && !KINDS_OF_WORK.includes(k)))];
  if (bad.length) r.push(no('Every section names a known kind of work', `unknown: ${bad.join(', ')}`));
  const isSummative = kinds.includes('summative');
  if (!isSummative) {
    const real = new Set(kinds.filter(k => k && !NOT_REAL_WORK.has(k)));
    r.push(real.size >= 3 ? ok('At least three kinds of real work', [...real].join(', '))
      : no('At least three kinds of real work', `only ${[...real].join(', ') || 'none'}`));
    const twice = kinds.findIndex((k, i) => i > 0 && k && k === kinds[i - 1]);
    r.push(twice === -1 ? ok('Never the same kind of work twice in a row')
      : no('Never the same kind of work twice in a row', `"${kinds[twice]}" in sections ${twice} and ${twice + 1}`));
  }
  const obj = (md.match(/##\s*Objective\s*\n+([^\n#]+)/i) || [])[1] || '';
  r.push(!obj.trim() ? no('The objective is observable', 'no Objective section')
    : /\b(understand|know|learn about|be aware|appreciate)\b/i.test(obj) ? no('The objective is observable', `"${obj.trim().slice(0, 90)}"`)
      : ok('The objective is observable'));
  r.push(/##\s*Bridge/i.test(md) ? ok('Has a bridge from last lesson') : no('Has a bridge from last lesson', 'no Bridge section'));
  return r;
}

function worksheet(md, ctx) {
  const r = [];
  const extras = md.match(/\b(optional|challenge question|extension task|if you finish early)\b/gi);
  r.push(extras ? no('No optional or "challenge" extras: every question is required', `found: ${[...new Set(extras)].join(', ')}`)
    : ok('No optional or "challenge" extras: every question is required'));
  const tagged = [...md.matchAll(/\(([A-Z][A-Za-z]{0,3}\d{0,2}\.[ivx\d]+[a-z]?)\)/g)].map(m => m[1]);
  r.push(codesExist('Every assessed question names a strand in framework.md', tagged, ctx.fw));
  const sections = md.match(/^##\s.+·\s*\d+\s*min/gim) || [];
  r.push(sections.length ? ok('Every section states its minutes', `${sections.length} sections`)
    : no('Every section states its minutes', 'no "## Section · N min" headings'));
  return r;
}

function slides(md) {
  const r = [];
  const blocks = md.split(/^##\s+Slide\s+/m).slice(1).map(b => {
    const head = b.split('\n')[0];
    const purpose = norm((head.split('·')[1] || ''));
    const note = (b.match(/Teacher note:\s*([\s\S]*?)(?:\n---|\n##|$)/i) || [])[1] || '';
    const screen = b.split('\n').slice(1).join('\n').split(/^(?:Figure|Teacher note):/mi)[0];
    return { head, purpose, note: note.trim(), words: screen.split(/\s+/).filter(Boolean).length };
  });
  if (!blocks.length) return [no('Has slides', 'no "## Slide n · purpose" headings')];
  const have = new Set(blocks.map(b => b.purpose));
  const need = ['agenda', 'hook', 'explain', 'i-do', 'we-do', 'check', 'summary', 'exit'];
  const miss = need.filter(p => !have.has(p));
  r.push(miss.length ? no('Has every kind of teaching slide', `missing: ${miss.join(', ')}`) : ok('Has every kind of teaching slide'));
  const bad = [...new Set(blocks.map(b => b.purpose).filter(p => p && !SLIDE_PURPOSES.includes(p)))];
  if (bad.length) r.push(no('Every slide names a known purpose', `unknown: ${bad.join(', ')}`));
  const thin = blocks.filter(b => ['explain', 'i-do', 'we-do', 'practice'].includes(b.purpose) && b.note.length < 80);
  r.push(thin.length ? no('Teaching slides have a full teacher note (80+ characters)', thin.map(b => `slide ${b.head.split('·')[0].trim()}`).join(', '))
    : ok('Teaching slides have a full teacher note (80+ characters)'));
  const wordy = blocks.filter(b => b.words > 45);
  r.push(wordy.length ? no('No slide carries more than about 40 words', wordy.map(b => `slide ${b.head.split('·')[0].trim()} (${b.words})`).join(', '))
    : ok('No slide carries more than about 40 words'));
  return r;
}

function rubric(md, ctx) {
  const r = [frameworkVerified(ctx.fw)];
  const heads = kit.tables(md).flatMap(t => t.headers.filter(h => /^Strand\b/i.test(h)));
  r.push(heads.length ? codesExist('Every rubric column is a strand in framework.md', heads, ctx.fw)
    : no('Every rubric column is a strand in framework.md', 'no "Strand …" columns'));
  r.push(/\bnot\s+(penalized|penalised)\b/i.test(md) || !/\b(penalt|deduct|lose marks|minus)\b/i.test(md)
    ? ok('Bands describe what is present, never penalties') : no('Bands describe what is present, never penalties', 'mentions penalties or deductions'));
  return r;
}

function orderList(md) {
  const t = kit.tableWith(md, 'Item', 'To order');
  return [t ? ok('Has the order table', `${t.rows.length} item(s)`) : no('Has the order table', 'no table with Item and To order columns')];
}

// A framework drafted from a document: a criteria table, a source on every row,
// and UNVERIFIED until a person has read it.
function framework(md) {
  const coded = kit.tables(md).filter(t => t.headers.some(h => /^code$/i.test(h)));
  const rows = coded.flatMap(t => t.rows.filter(r => Object.values(r).some(v => String(v).trim())).map(r => ({ t, r })));
  const r = [];
  r.push(rows.length ? ok('Has the criteria table') : no('Has the criteria table', 'no table with a Code column and at least one row'));
  const unsourced = rows.filter(({ t, r: row }) => {
    const h = t.headers.find(x => /^source/i.test(x));
    return !h || !String(row[h] || '').trim();
  }).map(({ r: row }) => kit.col(row, 'Code') || '(no code)');
  r.push(unsourced.length ? no('Every row names its source', `no source page or section for: ${unsourced.slice(0, 8).join(', ')}`)
    : ok('Every row names its source'));
  r.push(kit.statusOf(md) === 'UNVERIFIED' ? ok('Marked UNVERIFIED until a person checks it')
    : no('Marked UNVERIFIED until a person checks it', `the status is ${kit.statusOf(md) || 'missing'}`));
  return r;
}

// Feedback on one student's work, against the task's approved rubric
// (ctx.rubric) and the lines that looked like a name in the work (ctx.warnings).
const CRITERION = /^##\s*Criterion\s+([A-Za-z][A-Za-z0-9]*)\b/gm;
function feedbackChecks(md, ctx) {
  const rubricMd = (ctx && ctx.rubric) || '';
  const want = [...rubricMd.matchAll(CRITERION)].map(m => m[1]);
  const text = String(md || '').replace(/<!--[\s\S]*?-->/g, '');
  const parts = text.split(/^(?=##\s*Criterion\s)/m).slice(1);
  const have = parts.map(p => (p.match(/^##\s*Criterion\s+([A-Za-z][A-Za-z0-9]*)/) || [])[1]);
  const r = [];
  const sameSet = want.length && want.length === have.length && want.every(c => have.includes(c));
  r.push(sameSet ? ok('One section per criterion the task assesses')
    : no('One section per criterion the task assesses', `the rubric assesses ${want.join(', ') || 'nothing yet'}; the feedback has ${have.join(', ') || 'no criterion sections'}`));
  // One next step: a single "Next step:" line, not followed by a list.
  const oneStep = (p) => {
    const m = p.match(/^Next step:[^\n]*(?:\n(?![A-Z][a-z]+(?: [a-z]+)?:)[^\n]*)*/m);
    return (p.match(/^Next step:/gm) || []).length === 1 && m && !/\n\s*(?:[-*•]|\d+[.)])\s+\S/.test(m[0]);
  };
  const incomplete = parts.filter(p => !/^Done well:\s*\S/m.test(p) || !/^Level:\s*\d+/m.test(p) || !oneStep(p))
    .map(p => (p.match(/^##\s*Criterion\s+(\S+)/) || [])[1] || '?');
  r.push(parts.length && !incomplete.length ? ok('Each criterion says what was done well, a level and one next step')
    : no('Each criterion says what was done well, a level and one next step', incomplete.length
      ? `missing "Done well:", "Level:" or exactly one "Next step:" in: ${incomplete.join(', ')}` : 'no criterion sections'));
  // A level cell may be one number ("4") or a band ("7–8"): both ends count.
  const scale = kit.tables(rubricMd).flatMap(t => t.rows.flatMap(row => (String(kit.col(row, 'Level') || '').match(/\d+/g) || []).map(Number)));
  const lo = Math.min(...scale); const hi = Math.max(...scale);
  const off = [...text.matchAll(/^Level:\s*(\d+)/gm)].map(m => Number(m[1])).filter(n => !scale.length || n < lo || n > hi);
  r.push(scale.length && !off.length ? ok("Levels are on the rubric's scale")
    : no("Levels are on the rubric's scale", scale.length ? `level(s) ${off.join(', ')} outside ${lo}–${hi}` : 'the rubric has no Level column'));
  const flagged = ((ctx && ctx.warnings) || []).map(w => (w.match(/"([^"]+)"/) || [])[1]).filter(Boolean);
  const named = /^\s*(name|student)\s*:/im.test(text) || flagged.some(n => text.includes(n));
  r.push(named ? no('No names in the feedback', 'it has a "Name:" line, or a line from the work that looked like a name') : ok('No names in the feedback'));
  // Feedback says what is there and what to do next; it never takes marks off.
  const penalty = /\b(lose|lost|losing)\s+(a\s+)?marks?\b|\b(deduct|penali[sz]|minus)\w*|\bmarks?\s+(off|taken)\b|\btake[sn]?\s+(a\s+)?marks?\s+off\b/i;
  r.push(penalty.test(text) ? no("Never takes marks off for what the task didn't ask", 'it talks about losing or deducting marks: say what is there, the level it fits, and one next step')
    : ok("Never takes marks off for what the task didn't ask"));
  return r;
}

// The text under a "## Heading", up to the next "## " heading.
function sectionText(md, heading) {
  const text = String(md || '').replace(/<!--[\s\S]*?-->/g, '');
  const m = text.match(new RegExp(`^##\\s*${heading}[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'mi'));
  return m ? m[1].trim() : null;
}
// A part that is missing, or there but empty.
const missingParts = (md, parts) => parts.filter(p => !sectionText(md, p));
const minutes = (v) => Number(String(v).replace(/[^\d.]/g, '')) || 0;

// Is this item really listed in that 03_resources/ file? One of the item's
// words appears in it ("Meter rulers" → "meter" or "ruler").
function inResources(file, item) {
  if (!/^03_resources\/[\w./-]+$/.test(file) || file.includes('..')) return false;
  const text = (kit.read(file) || '').toLowerCase();
  if (!text) return false;
  const words = String(item).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3).map(w => (w.length > 3 ? w.replace(/s$/, '') : w));
  return words.some(w => text.includes(w));
}

// Teacher notes: every part, and one row per section of the approved lesson
// (ctx.lesson) with the same number and minutes.
function notesChecks(md, ctx) {
  const r = [];
  const gone = missingParts(md, ['Before the lesson', 'Section by section', 'Questions students may ask', 'If time runs short']);
  r.push(gone.length ? no('Has every part of the teacher notes', `missing or empty: ${gone.join(', ')}`) : ok('Has every part of the teacher notes'));
  const plan = ctx && ctx.lesson ? kit.tableWith(ctx.lesson, '#', 'Section', 'Minutes') : null;
  const notes = kit.tableWith(md, '#', 'Section', 'Minutes');
  const NAME = 'One row for each section of the lesson, with the same minutes';
  if (!(ctx && ctx.lesson)) r.push(no(NAME, 'the lesson plan was not given, so the notes could not be compared with it'));
  else if (!plan) r.push(no(NAME, 'the lesson has no Plan table with #, Section and Minutes'));
  else if (!notes) r.push(no(NAME, 'no "Section by section" table with #, Section and Minutes'));
  else {
    const key = (t) => t.rows.map(row => `${String(kit.col(row, '#')).trim()}:${minutes(kit.col(row, 'Minutes'))}`).join(' ');
    r.push(key(plan) === key(notes) ? ok(NAME)
      : no(NAME, `the lesson has ${plan.rows.length} section(s) (${key(plan)}); the notes have ${notes.rows.length} (${key(notes)})`));
  }
  return r;
}

// The practical set-up sheet: every part, real materials, safety, and when.
function setupChecks(md) {
  const r = [];
  const gone = missingParts(md, ['Materials', 'Stations', 'Set-up steps', 'Clean-up', 'Safety and first aid']);
  r.push(gone.length ? no('Has every part of the set-up sheet', `missing or empty: ${gone.join(', ')}`) : ok('Has every part of the set-up sheet'));
  const t = kit.tableWith(md, 'Item', 'Quantity', 'From');
  const NAME = 'Every material has a quantity, and comes from 03_resources/ or is marked ORDER';
  // ORDER, or a 03_resources/ file that really lists the item; a note after it is fine.
  const problem = (row) => {
    const item = kit.col(row, 'Item') || '?';
    const from = String(kit.col(row, 'From') || '').replace(/`/g, '').trim();
    if (!String(kit.col(row, 'Quantity') || '').trim()) return `${item}: no quantity`;
    if (/^ORDER\b/i.test(from)) return null;
    // "materials.md" is read as 03_resources/materials.md when that file exists.
    const bare = (from.match(/^[\w.-]+\.md\b/) || [])[0];
    const file = (from.match(/^03_resources\/[^\s()]+/) || [])[0] || (bare && kit.exists(`03_resources/${bare}`) ? `03_resources/${bare}` : null);
    if (!file) return `${item}: say which 03_resources/ file has it, or mark it ORDER`;
    return inResources(file, item) ? null : `${item}: not found in ${file}, so mark it ORDER`;
  };
  const bad = t ? t.rows.map(problem).filter(Boolean) : [];
  r.push(!t || !t.rows.length ? no(NAME, 'no Materials table with Item, Quantity and From')
    : bad.length ? no(NAME, bad.join('; ')) : ok(NAME));
  const safety = sectionText(md, 'Safety and first aid');
  r.push(!safety ? no('Says what to do for safety and first aid', 'the Safety and first aid section is empty')
    : /^(none|n\/?a|nothing)\b/i.test(safety) ? no('Says what to do for safety and first aid', `it says "${safety.slice(0, 40)}": every practical names its hazards and what to do if someone is hurt`)
      : ok('Says what to do for safety and first aid'));
  r.push(/^Prepare by:\s*\S/m.test(md) ? ok('Says when to prepare it') : no('Says when to prepare it', 'no "Prepare by:" line'));
  return r;
}

const AUTO = { outline, sequence, assessment, lesson, worksheet, slides, rubric, order_list: orderList, framework, feedback: feedbackChecks, notes: notesChecks, setup: setupChecks };

// IB words in an output that the school never wrote in its own files, in the
// order they appear. A school that isn't IB must not be handed IB vocabulary.
function ibLeaks(md, ownText) {
  const text = String(md || '').replace(/<!--[\s\S]*?-->/g, '');
  const found = [];
  for (const term of IB_ONLY_TERMS) {
    if (term.test(String(ownText || ''))) continue;
    const m = new RegExp(term.source, term.flags.includes('g') ? term.flags : `${term.flags}g`).exec(text);
    if (m) found.push({ at: m.index, text: m[0] });
  }
  return found.sort((a, b) => a.at - b.at).map(f => f.text);
}

// The line naming a label, plus the next non-empty line (for a heading followed by its text).
function labelled(md, label) {
  const lines = String(md || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const out = [];
  lines.forEach((l, i) => {
    if (!label.test(l)) return;
    const next = lines.slice(i + 1).find(x => x.trim()) || '';
    out.push(`${l}\n${/^#/.test(l.trim()) ? next : ''}`);
  });
  return out;
}

function ibOutline(md) {
  const named = (label, list, name, what) => {
    const hits = labelled(md, label);
    const found = hits.some(h => list.some(item => h.toLowerCase().includes(item)));
    return found ? ok(name) : no(name, hits.length ? `"${what}" doesn't name one from the list in 00_school/program.md` : `no "${what}" in the outline`);
  };
  const soi = labelled(md, /statement of inquiry/i).some(h => h.replace(/statement of inquiry\s*:?/i, '').replace(/^#+/, '').trim().length > 10);
  return [
    named(/key concept/i, KEY_CONCEPTS, 'Names one key concept from the IB list', 'Key concept'),
    named(/global context/i, GLOBAL_CONTEXTS, 'Names one global context from the IB list', 'Global context'),
    soi ? ok('Has a statement of inquiry') : no('Has a statement of inquiry', 'no statement of inquiry with a sentence after it'),
  ];
}

function automatic(kind, md, ctx) {
  const r = [];
  r.push(kit.statusOf(md) ? ok('Has a Status line') : no('Has a Status line', 'no "Status:" line'));
  if (/\b(TODO|lorem ipsum)\b/.test(md.replace(/<!--[\s\S]*?-->/g, ''))) {
    r.push(no('No placeholders left in', 'contains TODO or placeholder text'));
  }
  const program = ctx && ctx.program;
  if (program !== 'ib-myp') {
    const leaks = ibLeaks(md, ctx && ctx.ownText);
    r.push(leaks.length ? no("No IB-only terms the school didn't ask for", `found: ${[...new Set(leaks)].join(', ')}. This school isn't an IB MYP school`)
      : ok("No IB-only terms the school didn't ask for"));
  } else if (kind === 'outline') {
    r.push(...ibOutline(md));
  }
  // Library citations: only when the run knows what the library gave it
  // (check.js run alone doesn't, so it leaves this check out).
  if (ctx && Array.isArray(ctx.library)) {
    const given = new Set(ctx.library.map(g => g.cite));
    const bad = [...new Set(pageRefs(md).filter(r => !r.key || !given.has(r.key)).map(r => r.key || r.raw))];
    r.push(bad.length
      ? no('Quotes only sources the library gave it', `cites what the library didn't give it: ${bad.slice(0, 6).join('; ')}`)
      : ok('Quotes only sources the library gave it'));
  }
  return r.concat((AUTO[kind] || (() => []))(md, ctx));
}

// Every page reference in an output, in order. A citation the library could
// have given has a key, "science/reader.pdf, p. 2"; anything else that points
// at a page ([Pearson Science 7, p. 45], [reader.pdf, pp. 2-3], or a file in
// parentheses) has none, and is never one the library gave.
const FILE_CITE = /^\s*(?:02_sources\/)?([^[\];\n]+?\.(?:pdf|docx|md|txt|html?)),\s*(p\.\s*\d+|part\s*\d+)\s*$/i;
const PAGE_WORD = /(?:^|[\s,])(?:p\.|pp\.|pages?|part)\s*\d/i;
const FILE_NAME = /\.(?:pdf|docx|md|txt|html?)\b/i;
function pageRefs(md) {
  const text = String(md || '').replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  for (const m of text.matchAll(/\[([^[\]\n]{1,300})\]|\(([^()\n]{1,300})\)/g)) {
    const square = m[1] !== undefined;
    for (const seg of (square ? m[1] : m[2]).split(';')) {
      const f = seg.match(FILE_CITE);
      if (f) {
        const n = f[2].match(/\d+/)[0];
        out.push({ raw: seg.trim(), key: `${f[1].trim()}, ${/^p\./i.test(f[2]) ? `p. ${n}` : `part ${n}`}` });
      } else if (PAGE_WORD.test(seg) && (square || FILE_NAME.test(seg))) {
        out.push({ raw: square ? `[${seg.trim()}]` : `(${seg.trim()})`, key: null });
      }
    }
  }
  return out;
}
const citations = (md) => pageRefs(md).filter(r => r.key).map(r => r.key);

// One AI read against the school's own checks. Returns [] if review is off.
// What each kind of document is, so the AI review applies only the rules about it.
const REVIEW_KINDS = {
  outline: 'a unit outline (big ideas, inquiry questions, what is assessed, standards); not its lessons, worksheets or rubric',
  sequence: 'a unit\'s lesson sequence (one row per lesson); not the lessons themselves, their worksheets or slides',
  assessment: 'a unit\'s summative assessment task; its rubric is a separate document, and so are any practical set-up lists',
  rubric: 'a rubric for an approved assessment; not the assessment task itself',
  lesson: 'one lesson plan; its worksheet, slides, teacher notes and set-up sheet are separate documents',
  worksheet: 'the student worksheet for one lesson; not the lesson plan or the slides',
  slides: 'the slide deck for one lesson; not the worksheet or the lesson plan',
  notes: 'teacher notes for one lesson (what to prepare, say and watch for); the lesson plan, with its objective, is a separate document',
  setup: 'the practical set-up sheet for a lab assistant (materials, stations, set-up, clean-up, safety); not the lesson plan',
  order_list: 'a term\'s order list of materials to buy; not the lessons',
};

async function review(kind, md, target, callChain, cfg) {
  if (!cfg || !cfg.enabled) return [];
  const what = REVIEW_KINDS[kind] || `a ${kind}`;
  const system = 'You check one school document against the school\'s rules. '
    + `This document is ${what}. Many rules are about other documents in the set (a worksheet rule, a rubric rule, a set-up list, `
    + 'another step\'s planner fields): never fail this document for something that belongs in another one. '
    + 'For such a rule answer "pass": null and say in "why" which document it is about. '
    + 'Rules about every document always apply: privacy and student names, sources and citations, spelling and the house style. '
    + 'Be strict and specific. Reply with JSON only, no other text: an array of objects '
    + '{"check": "<the rule, shortened to under 12 words>", "pass": true, false or null, "why": "<one short sentence; quote the problem if it fails>"}.';
  const user = `## The school's rules (05_checks/checks.md)\n\n${kit.checksText()}\n\n## The document (a ${kind})\n\n${md}`;
  try {
    const out = await callChain({ kind: 'review', target, system, user, maxTokens: cfg.max_tokens || 4000 });
    const json = (out.text.match(/\[[\s\S]*\]/) || [])[0];
    const list = JSON.parse(json).filter(x => x && typeof x.check === 'string')
      // null: the rule is about another document. Shown as n/a, never counted as a failure.
      .map(x => (x.pass === null
        ? { check: x.check, pass: true, na: true, why: `not about this document: ${String(x.why || '')}`, by: out.model }
        : { check: x.check, pass: x.pass === true, why: String(x.why || ''), by: out.model }));
    list.cost = out.cost;
    return list;
  } catch (e) {
    return [{ check: 'AI review against 05_checks/checks.md', pass: false, why: `the review could not be read: ${String(e.message).slice(0, 120)}` }];
  }
}

module.exports = { automatic, review, ibLeaks, citations, LESSON_KINDS, KINDS_OF_WORK, KNOWN_KINDS: Object.keys(AUTO), REVIEW_KINDS };

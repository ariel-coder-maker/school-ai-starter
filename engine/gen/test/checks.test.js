// IB stays out of non-IB schools; IB schools get IB outline checks.
//   node --test test/checks.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const checks = require('../lib/checks.js');

const fw = { status: 'VERIFIED', codes: new Set(), strands: [] };
const ctx = (program, ownText = '') => ({ subject: 'nosuchsubject', fw, cal: {}, program, ownText });
const LEAK = "No IB-only terms the school didn't ask for";
const find = (list, name) => list.find(c => c.check === name);

const ibOutline = `# Unit
Status: DRAFT

Key concept: systems
Global context: scientific and technical innovation

## Statement of inquiry
Systems of forces explain how machines move.
`;

test('an IB term in a general school\'s outline fails', () => {
  assert.deepEqual(checks.ibLeaks(ibOutline, ''), ['Key concept', 'Global context', 'Statement of inquiry']);
  const r = find(checks.automatic('outline', ibOutline, ctx('general')), LEAK);
  assert.equal(r.pass, false);
  assert.match(r.why, /Statement of inquiry/);
});

test('own words are never an IB leak', () => {
  const own = 'House style: every unit names a key concept, a global context and a statement of inquiry.';
  assert.deepEqual(checks.ibLeaks(ibOutline, own), []);
  assert.equal(find(checks.automatic('outline', ibOutline, ctx('general', own)), LEAK).pass, true);
});

test('a school with no program answer is checked like a general school', () => {
  assert.equal(find(checks.automatic('outline', ibOutline, ctx(null)), LEAK).pass, false);
});

test('IB schools are not checked for IB terms', () => {
  assert.equal(find(checks.automatic('outline', ibOutline, ctx('ib-myp')), LEAK), undefined);
});

test('an IB outline needs a key concept, a global context and a statement of inquiry', () => {
  const good = checks.automatic('outline', ibOutline, ctx('ib-myp'));
  for (const name of ['Names one key concept from the IB list', 'Names one global context from the IB list', 'Has a statement of inquiry']) {
    assert.equal(find(good, name).pass, true, name);
  }
  const bare = checks.automatic('outline', '# Unit\nStatus: DRAFT\n\n## Big ideas\nForces are pushes and pulls.\n', ctx('ib-myp'));
  for (const name of ['Names one key concept from the IB list', 'Names one global context from the IB list', 'Has a statement of inquiry']) {
    const c = find(bare, name);
    assert.equal(c.pass, false, name);
    assert.ok(c.why.length > 0, name);
  }
});

test("comments don't count", () => {
  assert.deepEqual(checks.ibLeaks('# Unit\n<!-- not the statement of inquiry -->\nForces.', ''), []);
});

test('the leak check runs on every kind of output', () => {
  for (const kind of ['outline', 'sequence', 'lesson', 'worksheet', 'slides', 'order_list']) {
    assert.equal(find(checks.automatic(kind, '# X\nStatus: DRAFT\nUse ATL skills here.', ctx('general')), LEAK).pass, false, kind);
  }
});

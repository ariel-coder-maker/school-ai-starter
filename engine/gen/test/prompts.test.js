// What a non-IB school is handed names nothing IB: prompts, templates, setup questions.
//   node --test test/prompts.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { IB_ONLY_TERMS } = require('../lib/programs.js');

const KIT = path.resolve(__dirname, '..', '..', '..');
const hits = (text) => IB_ONLY_TERMS.filter(t => t.test(text)).map(t => String(t));

test('what the engine sends a non-IB school names nothing IB', () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kit-'));
  // A general school with no program.md of its own: only the kit's own words go into the prompt.
  for (const d of ['00_school', '01_curriculum', '04_prompts', '05_checks']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  for (const f of fs.readdirSync(path.join(KIT, '04_prompts'))) fs.copyFileSync(path.join(KIT, '04_prompts', f), path.join(tmp, '04_prompts', f));
  fs.copyFileSync(path.join(KIT, 'START_HERE.md'), path.join(tmp, 'START_HERE.md'));
  process.env.KIT_DIR = tmp;
  for (const k of Object.keys(require.cache)) if (k.includes(`${path.sep}gen${path.sep}`)) delete require.cache[k];
  const { systemPrompt, SPECS } = require('../step.js');
  try {
    for (const kind of Object.keys(SPECS)) {
      assert.deepEqual(hits(systemPrompt(kind, SPECS[kind], 'x.md')), [], kind);
    }
  } finally {
    delete process.env.KIT_DIR;
    for (const k of Object.keys(require.cache)) if (k.includes(`${path.sep}gen${path.sep}`)) delete require.cache[k];
  }
});

test("the templates a school's files start from name nothing IB", () => {
  for (const dir of ['00_school/_templates', '01_curriculum/_template', 'tracks/general', '04_prompts']) {
    for (const f of fs.readdirSync(path.join(KIT, dir)).filter(f => f.endsWith('.md'))) {
      assert.deepEqual(hits(fs.readFileSync(path.join(KIT, dir, f), 'utf8')), [], `${dir}/${f}`);
    }
  }
});

test("the B questions' examples name nothing IB", () => {
  const md = fs.readFileSync(path.join(KIT, 'setup/QUESTIONS.md'), 'utf8');
  for (const q of ['B5', 'B6']) {
    const row = md.split(/\r?\n/).find(l => new RegExp(`^\\|\\s*\\**${q}\\**\\s*\\|`).test(l));
    assert.ok(row, q);
    assert.deepEqual(hits(row), [], q);
  }
});

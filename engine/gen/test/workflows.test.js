// Every n8n workflow hands its work to the engine: no Code node holding logic,
// no stored credential, and every request goes to a real route on the
// engine's internal port.   node --test test/workflows.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROUTES } = require('../server.js');

const DIR = path.join(__dirname, '..', '..', 'workflows');
const FILES = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort();

const routeFor = (method, pathname) => ROUTES.find(r => r.method === method && r.internal
  && (typeof r.path === 'string' ? r.path === pathname : r.path.test(pathname)));

test('the workflows are there', () => {
  for (const f of ['teacher_form.json', 'library_add.json', 'library_search.json', 'feedback_one.json', 'feedback_batch.json']) assert.ok(FILES.includes(f), f);
});

for (const file of FILES) {
  test(`${file}: hands its work to the engine`, () => {
    const w = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
    assert.ok(w.id, 'has an id');
    for (const n of w.nodes) {
      assert.equal(n.credentials, undefined, `${n.name} stores a credential`);
      assert.notEqual(n.type, 'n8n-nodes-base.code', `${n.name} is a Code node`);
      if (n.type !== 'n8n-nodes-base.httpRequest') continue;
      // An address built in an expression ("=http://…/{{ … }}") is read with x for each {{ … }}.
      const url = String(n.parameters.url || '').replace(/^=/, '').replace(/\{\{[^}]*\}\}/g, 'x');
      assert.match(url, /^http:\/\/engine:3001\//, `${n.name}: ${url}`);
      const method = n.parameters.method || 'GET';
      const pathname = new URL(url).pathname;
      assert.ok(routeFor(method, pathname), `${n.name}: ${method} ${pathname} is not an internal route`);
    }
  });
}

test('the feedback forms keep no copy of student work in n8n', () => {
  for (const file of ['feedback_one.json', 'feedback_batch.json']) {
    const w = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
    assert.equal(w.settings.saveDataSuccessExecution, 'none', file);
    assert.equal(w.settings.saveDataErrorExecution, 'none', file);
    assert.equal(w.settings.saveManualExecutions, false, file);
    assert.equal(w.settings.saveExecutionProgress, false, file);
  }
});

test('the three scheduled jobs run on a schedule and hand the work to the engine', () => {
  for (const [file, route] of [['weekly_report.json', '/api/admin/report'], ['nightly_backup.json', '/api/admin/backup'], ['clear_student_work.json', '/api/feedback/purge']]) {
    assert.ok(FILES.includes(file), file);
    const w = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
    assert.equal(w.nodes.filter(n => n.type === 'n8n-nodes-base.scheduleTrigger').length, 1, file);
    assert.ok(w.nodes.some(n => n.type === 'n8n-nodes-base.httpRequest' && n.parameters.url === `http://engine:3001${route}`), file);
  }
});

test('the teacher form makes notes and set-up sheets, and a form exports to the planner', () => {
  const form = JSON.parse(fs.readFileSync(path.join(DIR, 'teacher_form.json'), 'utf8'));
  const options = form.nodes[0].parameters.formFields.values[0].fieldOptions.values.map(o => o.option);
  for (const o of ['Teacher notes', 'Practical set-up sheet']) assert.ok(options.includes(o), o);
  const body = form.nodes.find(n => n.name === 'Ask the engine').parameters.jsonBody;
  assert.match(body, /'Teacher notes': 'notes'/);
  assert.match(body, /'Practical set-up sheet': 'setup'/);
  const w = JSON.parse(fs.readFileSync(path.join(DIR, 'export_planner.json'), 'utf8'));
  assert.equal(w.id, 'ExportPlannerForm01');
  const trigger = w.nodes.find(n => n.type === 'n8n-nodes-base.formTrigger');
  assert.equal(trigger.webhookId, 'export-to-planner');
  assert.deepEqual(trigger.parameters.formFields.values.map(v => v.fieldLabel), ['Subject', 'Unit', 'Lesson number', 'Your name']);
  const ask = w.nodes.find(n => n.type === 'n8n-nodes-base.httpRequest');
  assert.equal(ask.parameters.url, 'http://engine:3001/api/export');
  assert.deepEqual(ask.parameters.queryParameters.parameters.map(p => p.name), ['subject', 'unit', 'lesson', 'teacher', 'format']);
});

// Every part in §5 of the design with an n8n column, and its workflow(s).
const PARTS = {
  '1 School setup': ['school_setup.json'],
  '2 Teacher onboarding': ['invite_teacher.json'],
  '3-5 Units, lessons and materials': ['teacher_form.json'],
  '6 Order list': ['order_list.json'],
  '7 Classroom library': ['library_add.json', 'library_search.json'],
  '8 Student feedback': ['feedback_one.json', 'feedback_batch.json'],
  '9 Checks': ['check_file.json'],
  '11 Admin and health': ['weekly_report.json', 'nightly_backup.json', 'clear_student_work.json'],
  '12 Planner export': ['export_planner.json'],
  '13 Curriculum loader': ['load_curriculum.json'],
};
const load = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const has = (w, type) => w.nodes.some(n => n.type === `n8n-nodes-base.${type}`);

test('every part has its workflow', () => {
  for (const [part, files] of Object.entries(PARTS)) for (const f of files) assert.ok(FILES.includes(f), `${part}: ${f}`);
  // The admin's three run from the n8n editor (behind n8n's own sign-in), never as a public form.
  for (const f of ['school_setup.json', 'invite_teacher.json', 'load_curriculum.json']) {
    const w = load(f);
    assert.ok(!has(w, 'formTrigger') && !has(w, 'webhook'), `${f} must not be a public form`);
    assert.ok(has(w, 'manualTrigger'), `${f} runs from the editor`);
    assert.ok(w.nodes.some(n => n.name === 'Fill these in'), `${f} has a "Fill these in" node`);
  }
  for (const [f, hook] of [['check_file.json', 'check-a-file'], ['order_list.json', 'order-list']]) {
    assert.equal(load(f).nodes.find(n => n.type === 'n8n-nodes-base.formTrigger').webhookId, hook, f);
  }
  const ids = FILES.map(f => load(f).id);
  assert.equal(new Set(ids).size, ids.length, 'every workflow id is different');
  const hooks = FILES.flatMap(f => load(f).nodes.filter(n => n.webhookId).map(n => n.webhookId));
  assert.equal(new Set(hooks).size, hooks.length, 'every form address is different');
});

test('one command imports and publishes them all, reading the ids from the files', () => {
  const sh = path.join(__dirname, '..', '..', 'n8n_setup.sh');
  assert.ok(fs.existsSync(sh), 'engine/n8n_setup.sh');
  const text = fs.readFileSync(sh, 'utf8');
  for (const f of FILES) assert.ok(!text.includes(load(f).id), `${load(f).id} is read from the file, not written in the script`);
  assert.match(text, /import:workflow/);
  assert.match(text, /publish:workflow/);
  assert.match(text, /MSYS_NO_PATHCONV=1/);
  assert.doesNotMatch(text, /down -v/);
});

test('no public form calls a route only the admin may use', () => {
  for (const f of FILES) {
    const w = load(f);
    if (!has(w, 'formTrigger') && !has(w, 'webhook')) continue;
    for (const n of w.nodes.filter(x => x.type === 'n8n-nodes-base.httpRequest')) {
      const url = String(n.parameters.url || '').replace(/^=/, '').replace(/\{\{[^}]*\}\}/g, 'x');
      const r = routeFor(n.parameters.method || 'GET', new URL(url).pathname);
      assert.ok(!r.admin, `${f}: a public form calls ${n.parameters.method || 'GET'} ${new URL(url).pathname}, which is the admin's`);
    }
  }
});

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
      const url = String(n.parameters.url || '');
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

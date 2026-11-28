# Phase 4: Student feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A teacher gives the engine anonymized student work for an approved assessment and gets draft feedback per criterion (what was done well, the level it fits, one next step), edits it, approves it, and exports it. It works the same from the command line, the teacher page, n8n and an AI tool, and it is off until the school admin turns it on.

**Architecture:** The school's choices live in its own file, `00_school/student_work.md`: on or off, which providers may see student work (separate from the model order, empty by default), and how many days work is kept (30 by default). `lib/student_work.js` reads those settings and anonymizes text. `lib/feedback.js` saves each submission under `07_student_work/` (never published), drafts feedback through the model chain *restricted to the allowed providers*, checks it, and exports approved feedback. `approve.js` approves feedback like any other file, and `purge` deletes work older than the retention period. The scheduled job that runs `purge` every night is Phase 5.

**Tech Stack:** Node 22, PostgreSQL 16, n8n 2.28.6. No new dependency.

**Spec:** `docs/design/2026-11-08-universal-kit-v1.md`: §3 (failures: student work reaching an unapproved provider, or kept longer than the retention setting), §4 parity, §5 part 8, §5.2.

## Global Constraints

- "**Off until the admin turns it on**, after recording the school's policy (B7) and choosing which provider may see student work. That list is separate from the general model order, and empty by default." (§5.2)
- "A **local model** option (any OpenAI-compatible local server, such as Ollama) keeps student work on the school's own computer." (§5.2) The `local` provider from Phase 3 is that option.
- "**Anonymized only:** each submission has a student code (for example `7B-04`), never a name. The engine removes 'Name:' lines and warns when the text looks like it contains a name." (§5.2)
- "Feedback … is tied to the task's rubric and says what was done well, the criterion level it fits, and one next step. It never penalizes beyond what the task asked. The teacher approves every piece before export." (§5.2)
- "Student work lives in `07_student_work/` (never published) and is deleted after the school's retention period, 30 days by default." (§5.2)
- Failure even if it works: "student work goes to an AI provider the school hasn't approved, or is kept longer than the school's retention setting" (§3).
- Practice mode sends nothing anywhere, so it is allowed whatever the list says.
- Every part is a command, an API endpoint, a page, an n8n workflow, a prompt in `04_prompts/` and a `START_HERE.md` command (§4). Logic lives once in `engine/gen/`.
- No new npm dependency. Plain language, US spelling. No real student data anywhere in the repo: sample work is invented, and every code looks like `7B-04`.
- Tests: `docker compose -f engine/docker-compose.yml -p kit_dev exec -T engine node --test test/<file>`. Stop `kit_dev` before `bash engine/test/practice_test.sh`. Before any push, `python engine/test/publish_audit.py . --ref main` exits 0, and Ariel says yes.

## Review Focus

1. **A provider not on the list** must never receive student work, including through fall-through: when the allowed provider fails, the engine stops; it does not try the next model in the general chain. Pinned in Task 2 (`student work never falls through to a provider the school didn't allow`).
2. **Names in the work** ("Name: Aung", "by Mary Smith", a signature line) are removed or warned about before the text is saved or sent. A code that isn't code-shaped (`Mary`, `../x`) is refused. Pinned in Task 1 (`names are removed or flagged`, `a student code is a code`).
3. **Work past its retention date** is deleted by `purge`, including drafts and approved feedback; nothing in `07_student_work/` survives longer than the setting. Pinned in Task 2 (`purge deletes work past the school's retention period`).
4. **Feedback that penalizes beyond the task**, levels outside the rubric's scale, or more than one next step fail the checks. Pinned in Task 2 (`feedback checks`).
5. **A teacher seeing or exporting another teacher's student work**: each teacher sees only work they submitted, and the admin sees all. n8n can submit and draft but never export. Pinned in Task 3 (`a teacher sees only their own students' work`).

---

### Task 1: The school's student-work settings, and anonymizing

**Files:**
- Create: `00_school/_templates/student_work.md`, `engine/gen/lib/student_work.js`
- Modify: `engine/gen/school.js` (add `student_work.md` to `SCHOOL_FILES`), `.gitignore` (`07_student_work/`), `setup/QUESTIONS.md` and `SETUP.md` (B7 asks the three settings when the school wants feedback), `00_school/_templates/policies.md` (a "Student work and AI" row)
- Test: `engine/gen/test/student_work.test.js`

**Interfaces:**
- Produces (`lib/student_work.js`):
  - `settings() -> { enabled: boolean, providers: string[], retentionDays: number, why: string }`, read from the table in `00_school/student_work.md` (`| Setting | Value |`: `Feedback on student work` yes/no, `Providers that may see student work` comma list, `Keep student work for (days)` number). A missing file or a TODO answer means off, `providers: []`, 30 days. `why` says in plain words why it is off.
  - `checkCode(code) -> string` returns the code uppercased; anything not matching `/^[A-Za-z0-9]{1,8}-[A-Za-z0-9]{1,8}$/` → `Refused('A student code looks like 7B-04: no names.')`.
  - `anonymize(text) -> { text, removed: string[], warnings: string[] }`. Removes whole lines that start with `Name`, `Student`, `By` or `From` followed by `:`. Warns, without removing, about a line that is only two or three capitalized words (a signature), and about `my name is <Word>`.

- [ ] **Step 1: Write the failing tests:**
  - `off unless the school turned it on`: no file → `enabled: false`, and `why` matches `/00_school\/student_work\.md/`. A template copy with TODOs → off.
  - `the school's choices are read`: yes, `local, gemini`, `14` → `{ enabled: true, providers: ['local','gemini'], retentionDays: 14 }`.
  - `a student code is a code`: `7b-04` → `7B-04`; `Mary`, `../x`, `7B 04` and an empty code are refused.
  - `names are removed or flagged`: `Name: Aung Aung\nForces are pushes.` drops the first line and lists it in `removed`; `Forces are pushes.\nMary Smith` keeps the text and gives one warning; `my name is Ko` gives a warning.
  - `the template asks, and is off by default`: the template parses to `enabled: false`.
- [ ] **Step 2: Run and see them fail; implement; run the whole suite; commit** `"Student work: the school's settings (off by default), student codes, and removing names"`.

### Task 2: Drafting, checking, approving, exporting and deleting feedback

**Files:**
- Create: `engine/gen/lib/feedback.js`, `engine/gen/feedback.js` (CLI), `04_prompts/feedback.md`, `engine/gen/practice/feedback.md`
- Modify: `engine/gen/lib/models.js` (`callChain(req, { only })`), `engine/gen/lib/checks.js` (kind `feedback`), `engine/gen/lib/kit.js` (`WRITABLE` gains `07_student_work/`), `engine/gen/approve.js` (no Word file for feedback)
- Test: `engine/gen/test/feedback.test.js`

**Interfaces:**
- Consumes: `settings`, `checkCode`, `anonymize` (Task 1); `unitPaths`, `approved`, `reportMd`, `Refused` (step.js); `checks.automatic`.
- Produces:
  - `models.callChain(req, { only: string[] })`: only steps whose provider is in `only` are tried. In practice mode the practice step is always allowed. With no allowed step usable → `Error('No provider the school allows for student work can answer: …')`, and **no other provider is tried**.
  - `feedback.submit({ subject, unit, code, text, by, byId }) -> { file, removed, warnings }`. Refused unless `settings().enabled`. Writes `07_student_work/<subject>/<unit>/<CODE>/work.md` with a header `<!-- engine: kind=work by_id=<id|-> added=<ISO date> -->`, the anonymized text, and nothing about the student but the code.
  - `feedback.draft({ subject, unit, code, by, byId, feedback }) -> { file, model, cost, checks, failed }`. Needs `3_assessment.md` and `3_rubric.md` approved (`approved()`), and the work saved. Calls `callChain({ kind: 'feedback', … }, { only: settings().providers })`. The system prompt is `04_prompts/feedback.md` plus the engine-mode lines; the user message holds the assessment, the rubric and the work. Writes `…/<CODE>/feedback.md` (`Status: DRAFT`) and `feedback.checks.md`, and logs the run.
  - `feedback.list({ subject, unit, byId, admin }) -> [{ code, work, feedback, state }]`: only work whose `by_id` matches, unless admin. `state` is `no feedback`, `draft` or `approved`, from `approved()`.
  - `feedback.exportUnit({ subject, unit, byId, admin }) -> { csv, text, count }`. Only approved feedback (approval bound to its content). CSV columns: `code, criterion, level, done well, next step`. Written to `07_student_work/<subject>/<unit>/export.csv` and `export.txt`.
  - `feedback.purge({ now = new Date() }) -> { deleted: string[] }`. Deletes each `<CODE>` folder whose `added` date is older than `retentionDays`, then empty folders. It runs even when feedback is switched off.
  - Checks kind `feedback`:
    - `'One section per criterion the task assesses'` (`## Criterion <code>` headings equal the criteria in the approved rubric);
    - `'Each criterion says what was done well, a level and one next step'` (exactly one `Next step:` line per section);
    - `'Levels are on the rubric's scale'`;
    - `'No names in the feedback'` (no `Name:` line, and none of the work's warning lines).
- Format of `feedback.md` (fixed by `04_prompts/feedback.md`): `# Feedback · <CODE> · <task title>`, `Status: DRAFT`, then per criterion: `## Criterion K: <name>`, `Done well: …`, `Level: <n> (<descriptor words from the rubric>)`, `Next step: …`.

- [ ] **Step 1: Write the failing tests** (temp kit with the sample school's files and an approved assessment and rubric from the practice fixtures; `ENGINE_PRACTICE=1` except where a test sets it off):
  - `off until the admin turns it on`: `submit` with no settings → `/turned on/`.
  - `work is saved anonymized, under its code`: the saved file has no `Name:` line, and the header has `by_id`.
  - `feedback needs an approved assessment and rubric`.
  - `practice feedback is drafted and passes its checks`.
  - `student work never falls through to a provider the school didn't allow`:
    - set up with practice off, a chain of `local` then `dashscope`, `DASHSCOPE_API_KEY` set, and `providers: ['local']`;
    - `LOCAL_AI_URL` points at a 127.0.0.1 server that answers 500;
    - `DASHSCOPE_BASE_URL` points at a second 127.0.0.1 server whose hit counter must stay 0;
    - the draft fails with `/No provider the school allows/`, the second server is never contacted, and an `ai_calls` row records the failed `local` call.
  - `feedback checks`: a missing criterion, two next steps, a level 9 on a 1–4 scale, and a `Name:` line each fail their named check.
  - `export holds only approved feedback`.
  - `purge deletes work past the school's retention period`: with a 30-day setting, work dated 31 days ago is deleted and work dated today stays.
- [ ] **Step 2: Run and see them fail; implement; run the whole suite; commit** `"Feedback: drafted only by providers the school allows, checked against the rubric, approved, exported, and deleted on time"`.

### Task 3: The command, the API, the Feedback page and the admin's switch

**Files:**
- Modify: `engine/gen/server.js`, `engine/gen/public/app.js`, `engine/gen/public/style.css`
- Test: `engine/gen/test/server.test.js`

**Interfaces:**
- CLI (`feedback.js`):
  - `submit --subject s --unit u --code 7B-04 --file 07_student_work/inbox/x.md`
  - `draft --subject s --unit u --code 7B-04 [--feedback "…"]`
  - `list --subject s --unit u`
  - `export --subject s --unit u`
  - `batch --subject s --unit u [--folder 07_student_work/inbox/<subject>/<unit>]`: each `<CODE>.md`, `.txt` or `.docx` file there is submitted and drafted, and the file is then deleted from the inbox.
  - `purge`
  - `settings`
- Routes (signed in unless noted):
  - `GET /api/feedback/settings` (any user; internal);
  - `GET /api/feedback?subject&unit` (own work, or all for the admin);
  - `POST /api/feedback/submit {subject, unit, code, text}` (internal too; `by` via `viaN8n`);
  - `POST /api/feedback/draft {subject, unit, code, feedback?}` (internal too);
  - `POST /api/feedback/batch {subject, unit}` (internal too);
  - `GET /api/feedback/export?subject&unit` (not internal);
  - `POST /api/feedback/purge` (admin; internal, for the Phase 5 schedule).

  Approval uses the existing `/api/approve`, with `07_student_work/` now writable.
- Page: `#/feedback` ("Feedback" in the menu).
  - When it is off, it says why, and the admin gets a link to Admin, where `student_work.md` is edited like the other school files.
  - When it is on, the page has:
    - a unit picker;
    - code and work fields (paste the text, or pick a file);
    - "Draft feedback";
    - the list of this teacher's students with their state;
    - open → the feedback file page (edit, approve), as for lessons;
    - "Export approved feedback", which downloads the CSV.
  - The privacy line sits above the form: "Student codes only, never names. Work is deleted after N days."
- [ ] **Step 1: Write the failing tests:**
  - `feedback is off until the admin turns it on`;
  - `a teacher submits and drafts, then approves and exports`;
  - `a teacher sees only their own students' work`: another teacher lists nothing, and the admin lists both;
  - `n8n can submit and draft, never export`;
  - `the command and the API list the same work`.
- [ ] **Step 2: Run them and see them fail. Implement. Verify the page in the browser pane (dev engine, practice mode) with screenshots and at 360 px. Run the suite. Commit** `"Feedback command, API and page; the admin's switch"`.

### Task 4: Level 1, n8n, sample work, docs, and the practice test

**Files:**
- Create:
  - `engine/workflows/feedback_one.json`: form fields Subject, Unit, Student code, Work (text), Work file (optional), Your name. It extracts the file to base64 when given, then calls `/api/feedback/submit` and `/api/feedback/draft`, and shows the draft.
  - `engine/workflows/feedback_batch.json`: form fields Subject, Unit. It calls `/api/feedback/batch` and shows each code with its state.
  - `examples/sample_school/student_work_samples/`: three invented submissions for the sample task, named `7B-01.md`, `7B-02.md` and `7B-03.md`. One of them carries a `Name:` line, to show it being removed.
- Modify:
  - `START_HERE.md`: `give feedback` → `04_prompts/feedback.md`.
  - `04_prompts/README.md`, `docs/HOW_IT_WORKS.md` (a "Student feedback" section), `engine/README.md`, `examples/sample_school/README.md`.
  - The sample school's `00_school/student_work.md`: on, providers `local`, 30 days.
  - `engine/test/practice_test.sh`: a "Student feedback" section covering:
    - switched off: refused;
    - switched on: three samples submitted by `batch`;
    - the `Name:` line removed;
    - drafts pass their checks;
    - approve one and export one row;
    - n8n imports, publishes and runs both forms;
    - purge with a backdated folder deletes it;
    - the command's `list --json` equals the API's list.
- `04_prompts/feedback.md` covers Level 1 as well. With no engine, the AI tool:
  - refuses unless `00_school/student_work.md` says yes and lists the tool's own provider;
  - asks for codes, never names;
  - writes feedback in the fixed format;
  - reminds the teacher to delete the work after the retention period.
- [ ] **Steps:**
  - Use context7 or the installed n8n to confirm the form's optional file field. Then write the workflows.
  - `workflows.test.js` must pass for them.
  - Run the whole suite, the practice test, the audit tests and the publish audit on the branch.
  - Commit `"Feedback at Level 1 and in n8n: the prompt, two forms, sample work, docs and the practice test"`.

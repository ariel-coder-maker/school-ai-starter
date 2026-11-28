# Phase 5: Admin and health Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The school admin can see at a glance whether the engine is healthy, what it costs, and what is waiting. The admin can check keys and model names, manage people and roles, and back up and restore the database. Three scheduled n8n jobs (a weekly status and spend report, a nightly backup, and clearing expired student work) run without anyone remembering to.

**Architecture:**
- `lib/admin.js` gathers health from what already exists: `status.gather()`, `models.chain()`, `DB.spendByModel()`, the library and feedback settings, and the backups folder.
- It writes a plain weekly report. The report holds counts only, never student work.
- `lib/backup.js` exports the database to a gzipped JSON file in `engine/backups/` (never published), keeps the newest 14, and can restore one. Rows about student work are left out, so a backup can never keep student work past the school's retention period.
- People and roles extend `lib/auth.js`.
- Everything is a command (`admin.js`, `users.js`), an API route, a part of the Admin page, and (for the three jobs) an n8n schedule workflow that hands the work to the engine.

**Tech Stack:** Node 22 (`zlib`), PostgreSQL 16, n8n 2.28.6 Schedule Trigger. No new dependency.

**Spec:** `docs/design/2026-11-08-universal-kit-v1.md`: §5 part 11 ("Users and roles, keys and model check, spend, backups, status" · engine `admin` · Admin page · n8n "Weekly status and spend report; Nightly backup; Clear expired student work"), §5.4 (scheduled workflows; "No credentials stored in any workflow file. The engine holds the keys."), §3 (student work kept past retention is a failure).

## Global Constraints

- The engine never shows a key: health and model checks report "ready", "no key", "the key was refused" and so on, never the key.
- Reports and backups hold no student work. Backups leave out every row whose file or target is under `07_student_work/`, and the report counts only.
- Backups go to `engine/backups/` (git-ignored), keep the newest 14 (`BACKUP_KEEP` in `engine/.env` may change it), and contain password hashes. The docs say to keep that folder private.
- Restoring replaces the database's contents, so it is command-line only and needs `--yes`.
- The school must always keep one enabled admin: the last enabled admin can't be disabled or changed to a teacher.
- Plain language, US spelling. No new npm dependency.
- Tests: `docker compose -f engine/docker-compose.yml -p kit_dev exec -T engine node --test test/<file>`. Backup tests run in their own Postgres schema (`search_path`), never touching shared tables. Stop `kit_dev` before `bash engine/test/practice_test.sh`. Before any push, the publish audit exits 0 and Ariel says yes.

## Review Focus

1. **A restore that fails halfway** (a bad file, a newer format, a row that breaks a constraint) must leave the database as it was: one transaction. Pinned in Task 2 (`a restore that fails leaves everything as it was`).
2. **Student work in a backup:** no row about `07_student_work/` is written, even right after feedback was drafted. Pinned in Task 2 (`a backup never holds student work`).
3. **Locking the school out:** disabling, demoting or resetting the last admin; an admin demoting themselves. Pinned in Task 3 (`the school always keeps one admin`).
4. **A reset link** is one-use, expires, signs the person out everywhere, and can't be used to take over a different account. Pinned in Task 3 (`a reset link works once, for one person`).
5. **Keys in output:** health, the report, model checks and error messages never contain a key, even when the provider echoes it back. Pinned in Task 1 (`no key ever appears in health, the report or a model check`).

---

### Task 1: Health, model checks and the weekly report

**Files:**
- Create: `engine/gen/lib/admin.js`
- Modify: `engine/gen/lib/models.js` (move `modelList` and the check from `chain.js` into `checkModels()`), `engine/gen/chain.js` (uses it)
- Test: `engine/gen/test/admin.test.js`

**Interfaces:**
- `models.checkModels() -> Promise<[{ position, provider, model, usable, why, check }]>`. `check` is `'key works, model exists'`, `'the key was refused…'`, `'"<model>" is not offered any more. Similar: …'`, `'could not reach the provider…'`, or `null` when the step can't run. It reads each provider's model list (free, no AI call), with a 20-second timeout per provider.
- `admin.health() -> Promise<object>`, with these fields:
  - `engine: { node, startedAt }`
  - `database: { ok, why }`
  - `models: { ready: [model], skipped: [{model, why}], practice: boolean }`
  - `embeddings: { usable, why }`
  - `spend: { monthUsd, limitUsd, byModel: [{model, usd, calls}] }`
  - `work: { drafts, changed, outOfDate, failedChecks }`, counted over unit steps and lessons
  - `library: { files, passages }`
  - `feedback: { enabled, providers, retentionDays, pieces, oldestDays }`
  - `backups: { count, latest, latestAt }`
  - `problems: [plain sentence]`
- `problems` names what needs attention:
  - no model ready;
  - spend at or over 80% of the monthly limit;
  - a framework `UNVERIFIED`;
  - no backup in the last 2 days;
  - feedback on but no allowed provider ready.
- `admin.report({ now }) -> { file, text }`. It writes `06_outputs/reports/<YYYY-MM-DD>.md`:
  - a heading;
  - the problems first;
  - this month's spend by model, and the last 7 days' spend;
  - what is waiting for approval (counts, and files from `01_curriculum/` and `06_outputs/` only);
  - library and backup lines;
  - the feedback line (on or off, the number of pieces, the retention period).

  The report never names a student code or a `07_student_work/` path.

- [ ] **Step 1: Write the failing tests:**
  - `health says what is ready and what needs attention` (practice mode, a temp kit): `models.practice` is true; `problems` includes the no-backup sentence; `feedback.enabled` is false.
  - `spend near the limit is a problem` (`MONTHLY_LIMIT_USD` set just above the test's own logged call).
  - `the report holds counts, never student work`: with one feedback draft in `07_student_work/`, the report file has no `07_student_work` text and no code like `7B-`.
  - `no key ever appears in health, the report or a model check`:
    - `OPENAI_API_KEY` is set to a long marker, and a local server stands in for OpenAI's model list (the test points `PROVIDERS.openai.url` at it through `OPENAI_BASE_URL`; see below), answering 401 with the marker in its body;
    - nothing returned contains the marker;
    - add `OPENAI_BASE_URL` support to the `openai` provider (default `https://api.openai.com/v1`), the same way `DASHSCOPE_BASE_URL` works.
  - `a model that is gone is named, with similar ones`: the stand-in server lists `gpt-x-2`, and the chain asks for `gpt-x-1`.
- [ ] **Step 2: See them fail; implement; run the whole suite; commit** `"Admin: health at a glance, model checks without showing keys, and a weekly report with no student work"`.

### Task 2: Backups and restore

**Files:**
- Create: `engine/gen/lib/backup.js`
- Modify: `.gitignore` (`engine/backups/`)
- Test: `engine/gen/test/backup.test.js`

**Interfaces:**
- `backup.TABLES = ['users', 'invites', 'classes', 'approvals', 'runs', 'ai_calls', 'library_files']`. Sessions are never backed up. Library passages are not either: `node library.js reindex` rebuilds them from the files, and the backup says so.
- `backup.create({ keep }) -> { file, tables: {name: rows}, skipped: n }`. It writes `engine/backups/school_ai_<YYYY-MM-DD_HHMMSS>.json.gz` in the format `{ format: 1, made_at, tables: {…} }`. It leaves out rows whose `file` or `target` starts with `07_student_work/`, then deletes all but the newest `keep` (default `BACKUP_KEEP` or 14).
- `backup.list() -> [{ file, at, bytes }]`, newest first.
- `backup.restore({ file, yes }) -> { tables: {name: rows} }`:
  - refused without `yes`;
  - refused for a file outside `engine/backups/`, or one that isn't `format: 1`;
  - runs in one transaction: delete the rows of each table, insert the saved rows, and set each `id` sequence to its maximum;
  - afterwards, sessions are deleted, so everyone signs in again.
- [ ] **Step 1: Write the failing tests** (each run uses its own schema: the test opens a pool with `?options=-c search_path=bk_<run>`, runs `ensureSchema()` there, and drops the schema afterwards):
  - `a backup holds the tables, and restore puts them back`: create rows → backup → delete them → restore → the rows are back, and a new insert gets a fresh id.
  - `a backup never holds student work`: `approvals` and `runs` rows under `07_student_work/` aren't in the file; the others are.
  - `old backups are pruned`: with `keep: 2`, three backups leave two files.
  - `a restore that fails leaves everything as it was`: a file whose `approvals` row has a null `file` → refused, and the table is unchanged.
  - `restore needs --yes and a backup file`: without `yes` → `/--yes/`; `../x.json.gz` → refused; `format: 2` → `/newer/`.
- [ ] **Step 2: See them fail; implement; run the whole suite; commit** `"Backups: the database to a file each night, never student work, newest 14 kept; restore in one transaction"`.

### Task 3: People and roles

**Files:**
- Modify: `engine/gen/lib/auth.js`, `engine/gen/users.js`, `engine/gen/server.js`, `engine/gen/public/app.js` (a `#/reset/<token>` page)
- Test: `engine/gen/test/auth.test.js`, `engine/gen/test/server.test.js`

**Interfaces:**
- `auth.setRole(id, role, { by })`: `role` is `admin` or `teacher`. Refused when it would leave no enabled admin.
- `auth.setDisabled` gets the same rule: disabling the last enabled admin is refused.
- `auth.createReset(id, { by, hours = 24 }) -> { token }`: a one-use reset link for one user. Stored in `invites` with a new `kind` column (`'join' | 'reset'`) and a `user_id`.
- `auth.acceptReset(token, { password }) -> user`: sets the password and deletes all that user's sessions. Refused when the link is expired, used, or isn't a reset. A join link can't be used here, and a reset link can't be used to join.
- Routes:
  - `POST /api/users/:id/role {role}` (admin)
  - `POST /api/users/:id/enable` (admin)
  - `POST /api/users/:id/reset` (admin; returns the link)
  - `GET /api/reset/:token` (open: says whose account, by name)
  - `POST /api/reset {token, password}` (open)
- CLI: `node users.js role "Name" admin|teacher`, `node users.js reset "Name"`.
- [ ] **Step 1: Write the failing tests:**
  - `the school always keeps one admin`: the only admin can't be disabled or demoted. With two admins, one can be demoted. An admin can't demote themselves into a school with no other enabled admin.
  - `a reset link works once, for one person`: it sets the password, the old password no longer works, the old sessions end, and a second use is refused. An expired link is refused. A join token at `/api/reset` is refused, and a reset token at `/api/join` is refused.
  - `only the admin manages people`: a teacher gets 403 on role, enable and reset.
- [ ] **Step 2: See them fail; implement; run the whole suite; commit** `"People: roles, re-enabling, and one-use password reset links; the school always keeps an admin"`.

### Task 4: The admin command, the API, and the Admin page

**Files:**
- Create: `engine/gen/admin.js` (CLI)
- Modify: `engine/gen/server.js`, `engine/gen/public/app.js`, `engine/gen/public/style.css`
- Test: `engine/gen/test/server.test.js`

**Interfaces:**
- CLI:
  - `node admin.js health [--json]`
  - `node admin.js report`
  - `node admin.js check-models`
  - `node admin.js backup`
  - `node admin.js backups`
  - `node admin.js restore <file> --yes`
- Routes:
  - `GET /api/admin/health` (admin; internal)
  - `POST /api/admin/report` (admin; internal)
  - `POST /api/admin/check-models` (admin)
  - `POST /api/admin/backup` (admin; internal)
  - `GET /api/admin/backups` (admin)

  There is no restore route.
- Admin page:
  - a **Health** panel at the top: the problems in red, then models, spend against the limit, waiting work, library, feedback and backups, in plain sentences;
  - buttons: "Check keys and models", "Make this week's report" (shows the text), "Back up now";
  - a **People** table: name, role (a select), enabled (a button), and "Reset password" (shows a one-use link to hand over);
  - the existing invite section stays.
- [ ] **Step 1: Write the failing tests:**
  - `the admin sees health; a teacher can't`;
  - `the command and the API give the same health`, comparing `--json` with the API after dropping time fields;
  - `n8n can make the report and the backup, not restore`.
- [ ] **Step 2: Run them and see them fail. Implement. Verify the Admin page in the browser pane (dev engine, practice mode, a minted dev session), with a screenshot and a check at 360 px. Run the whole suite. Commit** `"Admin command, API and page: health, model check, report, backups, people"`.

### Task 5: The three scheduled n8n jobs, docs, and the practice test

**Files:**
- Create:
  - `engine/workflows/weekly_report.json`: id `WeeklyReport01`, Schedule Trigger every Monday at 07:00, then `POST http://engine:3001/api/admin/report`.
  - `engine/workflows/nightly_backup.json`: id `NightlyBackup01`, every day at 02:00, then `POST /api/admin/backup`.
  - `engine/workflows/clear_student_work.json`: id `ClearStudentWork01`, every day at 03:00, then `POST /api/feedback/purge`.
- Modify:
  - `engine/gen/test/workflows.test.js`: the three files exist, and each schedule workflow has exactly one Schedule Trigger.
  - `engine/test/practice_test.sh` (see Step 2).
  - Docs:
    - `docs/HOSTING.md`: backups (where they are, that they hold password hashes, how to copy them off the computer, and how to restore);
    - `engine/README.md`: the `admin.js` commands and the three workflows;
    - `docs/HOW_IT_WORKS.md`: a short "Admin and health" section;
    - `engine/.env.example`: `BACKUP_KEEP`.
- [ ] **Step 1: Read the installed n8n's Schedule Trigger.** Run `grep` in the n8n container for its type and version and the shape of its rule parameter (a weekly rule with day and hour, and a daily rule with an hour). Write the three workflows. `workflows.test.js` passes.
- [ ] **Step 2: Extend the practice test** with an "Admin and health" section:
  - `admin.js health` shows practice mode and the no-backup problem;
  - `admin.js report` writes a report;
  - `admin.js backup` writes a file;
  - `backups` lists it;
  - `restore` without `--yes` is refused;
  - the API health for the admin cookie equals `admin.js health --json` (time fields dropped);
  - n8n imports and publishes the three workflows;
  - `n8n execute --id=NightlyBackup01` adds a backup file;
  - `n8n execute --id=ClearStudentWork01` deletes a backdated student folder;
  - `n8n execute --id=WeeklyReport01` writes a report.
- [ ] **Step 3: Run the whole suite, the practice test, the audit tests, and the publish audit of the result. Commit** `"Scheduled jobs in n8n: weekly report, nightly backup, clearing expired student work; docs"`.

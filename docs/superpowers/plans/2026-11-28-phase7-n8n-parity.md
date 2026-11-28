# Phase 7: an n8n workflow for every part, one setup command, and the parity test

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every part in §5 of the design has an n8n workflow that hands its work to the engine. `engine/n8n_setup.sh` imports and publishes them all with one command. The practice test proves the command and the workflow give the same result for every part.

**Architecture:** The workflows stay thin: a form or a manual trigger, one or two HTTP Request nodes to the engine's internal port, and a page that shows the answer. They have no Code node and no credential. The two missing engine pieces become routes: "check a file" and the admin-only writes n8n needs. A teacher-level part is a public n8n form. An admin-only part is a workflow run from inside the n8n editor, which has its own owner sign-in.

**Tech Stack:** Node 22 engine (engine/gen), n8n 2.28.6, bash (Git Bash on Windows), node:test.

**Spec:** docs/design/2026-11-08-universal-kit-v1.md (§4 the parity rule, §5 the parts table, §5.4 n8n)

## Global Constraints

- "The logic lives once, in `engine/gen/`." No Code node in any workflow, and no credential in any workflow file.
- "One workflow per part (the right-hand column of §5), all importable with one command, `engine/n8n_setup.sh`, which also publishes them."
- "Parity is tested. The practice test runs every part through the command and through its n8n workflow and compares the outputs, which are identical in practice mode."
- Student work (`07_student_work/`) is never opened through n8n except by the two feedback forms; their workflows save no execution data.
- Never print or store an API key. Never `docker compose down -v` on a real project.
- All words a teacher reads are plain US English.

## Rulings made while planning (spec silent)

- **Admin-only parts run from the n8n editor, not from a public form.** School setup (part 1), inviting a teacher (part 2) and loading a curriculum (part 13) change the whole school. Anyone who can reach n8n can fill in an n8n form, but only n8n's owner can run a workflow from its editor. These three workflows have a Manual Trigger and one "Fill these in" Set node. The engine marks their routes `admin: true, internal: true`, and records the actor as "(via n8n)".
- **Marking a framework checked (`verify`) never goes through n8n.** It needs a named person who has read it line by line. That stays on the teacher page and the command line.
- **Teacher onboarding in n8n means "invite a teacher".** Adding classes needs the teacher's own sign-in, so it stays on the first-run page.
- **The order list gets its own small form** (part 6), as well as staying in the teacher form's list.

## Review Focus

1. **An admin route opened to the internal port** must not open on the teacher port to a teacher. Pinned in Task 1 (`n8n can do the admin's school work; a teacher still can't`).
2. **Check a file on student work or outside the kit** is refused (403 or a plain refusal), never read. Pinned in Task 1 (`checking a file follows the same rules as opening it`).
3. **`n8n_setup.sh` run twice** imports again without duplicating or failing, and publishes only workflows that have a trigger n8n can publish. Pinned in Task 3 (the practice test runs it twice).
4. **A workflow that calls a route the engine doesn't answer on the internal port** is caught before anyone imports it. Pinned in Task 2 (the existing route test, plus `every part has its workflow`).
5. **Parity hides a difference** (comparing only a count, or comparing a file with itself). Each parity check compares content produced separately by the command and by n8n. Pinned in Task 3.

---

### Task 1: The engine routes n8n needs

**Files:**
- Create: `engine/gen/lib/checkfile.js`
- Modify: `engine/gen/check.js` (uses checkfile), `engine/gen/server.js`
- Test: `engine/gen/test/server.test.js`, `engine/gen/test/checkfile.test.js`

**Interfaces:**
- `checkfile.checkFile(rel, { kind, subject } = {}) -> { file, kind, subject, checks: [{check, pass, why}], failed }`. This is check.js's current logic moved into a library: kind from the header or the name, subject from the path, a notes/setup sheet compared with the lesson beside it. It refuses (Refused) with "Say what kind of file this is" when the kind can't be told, and with "Can't read <file>" when the file is missing. `check.js` prints the same lines as before from it.
- `POST /api/check {file, kind?, subject?}`, signed in or internal. It follows `feedback.mayOpen` (403 for student work that isn't yours; always 403 on the internal port), and `kit.safeRel` (409 for a path outside the kit).
- Opened to the internal port (`internal: true`, still `admin: true` on the teacher port): `POST /api/invites` (createdBy null; the role must be teacher or admin), `PUT /api/school/:file` (saved by "n8n"), `POST /api/curriculum/load`, `POST /api/curriculum/pack`. `GET /api/school` also becomes internal (read-only).
- [ ] **Step 1: Write the failing tests:**
  - `checkfile.test.js`: `the command and the library give the same checks` (spawn `check.js` on the practice lesson in a temp kit, and compare its pass/FAIL lines with `checkFile`); `a file of no known kind is refused plainly`.
  - `server.test.js`: `a teacher checks a file through the API`; `checking a file follows the same rules as opening it` (07_student_work on the internal port → 403; `../x` → 409); `n8n can do the admin's school work; a teacher still can't` (the internal port can POST /api/invites, PUT /api/school/house_style.md and GET /api/school; a teacher on the teacher port gets 403 on the first two; the invite made by n8n works at GET /api/invite/:token).
- [ ] **Step 2: See them fail, implement, run the whole suite, commit** `"Routes for n8n: check a file, and the admin's school work from the n8n editor"`.

### Task 2: The missing workflows, and one command to set them all up

**Files:**
- Create: `engine/workflows/school_setup.json` (id `SchoolSetup01`, editor-run), `engine/workflows/invite_teacher.json` (id `InviteTeacher01`, editor-run), `engine/workflows/load_curriculum.json` (id `LoadCurriculum01`, editor-run), `engine/workflows/check_file.json` (id `CheckFileForm01`, form path `check-a-file`), `engine/workflows/order_list.json` (id `OrderListForm01`, form path `order-list`), `engine/n8n_setup.sh`
- Modify: `engine/gen/test/workflows.test.js`, `engine/README.md`, `docs/HOW_IT_WORKS.md`, `SETUP.md` (the n8n step, if it names single imports)

**Interfaces:**
- Editor-run workflows: Manual Trigger, then a Set node named "Fill these in" with string fields, then HTTP Request node(s), then a final Set node "Result" holding a plain sentence.
  - School setup: fields `School file` (e.g. `house_style.md`) and `New text`. An empty `New text` means "just show me": an IF node sends it to GET /api/school, which says which files are filled in. Otherwise it goes to PUT /api/school/<file>.
  - Invite a teacher: field `Role` (teacher | admin). It sends POST /api/invites, and the result is the join link.
  - Load a curriculum: fields `Subject`, `From` (a file in 02_sources/ or a web address). It sends POST /api/curriculum/load, and the result says the framework is UNVERIFIED until a person checks it on the teacher page.
- Forms: Check a file (fields `File`, `Your name`) sends POST /api/check and shows each check. Order list (fields `Term`, `Your name`) sends POST /api/step `{kind: 'order_list'}`.
- `engine/n8n_setup.sh`: from any folder, with the compose file beside it. It honours `COMPOSE_PROJECT_NAME`, sets `MSYS_NO_PATHCONV=1`, imports every file in `engine/workflows/`, and publishes each workflow that has a form, webhook or schedule trigger (ids read inside the n8n container with `node`). It restarts n8n, waits for it to answer, and prints one line per workflow: `imported`, `imported and published`, or `run it from the n8n editor`. Exit 1 with a plain message if n8n isn't running.
- [ ] **Step 1: Write the failing test** `every part has its workflow`. A table in workflows.test.js maps each §5 part with an n8n column (1, 2, 3–5, 6, 7, 8, 9, 11, 12, 13) to its workflow file(s), and each file exists. The editor-run three have no formTrigger and do have a manualTrigger. Each form's webhookId is unique across all workflows. `n8n_setup.sh` is executable-safe (`bash -n`) and names no workflow id literally (it reads them).
- [ ] **Step 2: Write the workflows, the script and the docs; run the whole suite; commit** `"An n8n workflow for every part, and n8n_setup.sh to import and publish them"`.

### Task 3: The parity test

**Files:**
- Modify: `engine/test/practice_test.sh`

**Interfaces:**
- The first n8n section runs `n8n_setup.sh` (COMPOSE_PROJECT_NAME=kit_test, against the copy in `$T`), and the later sections no longer import workflows one by one. It runs a second time to prove a re-run is safe.
- A new section **"Parity: the command and n8n give the same result"**, in practice mode. Each check compares content made separately:
  - Make a step and Order list forms: the order list made by the form equals the one made by `step.js order_list` (file text without the engine's header line, which holds the time).
  - Library search form: the passages (file · page) on the form's page equal `library.js search --json`.
  - Check a file form: its pass/FAIL lines equal `check.js` on the same file.
  - Export form: its field names and texts equal `export.js` on the same file.
  - Invite a teacher (run with `n8n execute`): the link it makes is a working teacher invite, like `users.js invite teacher`.
  - School setup (run with `n8n execute`, `New text` set in the test's copy): the file the teacher page reads equals the text the workflow saved, and the earlier version is kept in 00_school/.versions/.
  - Load a curriculum (run with `n8n execute`): the framework it writes equals the one `curriculum.js load` writes for another subject from the same source (headers and the subject name aside), and both are UNVERIFIED.
  - Feedback, health and the scheduled jobs keep the checks they already have.
- [ ] **Step 1: Write the section and the setup change; run the practice test; run the whole suite and the publish audit; commit** `"Parity test: every part through the command and through n8n"`.

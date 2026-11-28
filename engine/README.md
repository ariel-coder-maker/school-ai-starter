# The engine (Level 2)

The same rules as Level 1, enforced by a program instead of trusted to an AI
tool. It reads the kit folder, makes one step at a time with the cheapest
model that answers, checks every output, waits for a person's approval, logs
every cent, and makes the Word and PowerPoint files.

**Setting it up:** type `setup` in your AI tool and choose Level 2. It walks
you through Docker, keys and the first run (`SETUP.md`, Step 3).

## What's here

| Path | What it is |
|---|---|
| `docker-compose.yml` | The three parts: database, engine, n8n |
| `.env.example` | Copy to `.env` and fill in yourself: keys, monthly limit, ports |
| `PROVIDERS.md` | Where to get each AI key, and what it costs |
| `config/model_chain.json` | The order models are tried in, cheapest first, with prices |
| `gen/step.js` | Makes one step: outline, sequence, assessment, rubric, lesson, worksheet, slides, order list |
| `gen/approve.js` | Approves a file, as a person; makes its Word or PowerPoint file |
| `gen/check.js` | Runs the automatic checks on any file, including ones made by hand |
| `gen/status.js` | Where everything stands, and this month's spend |
| `gen/chain.js` | Which AI models will run, and why the others won't |
| `gen/first_run.js` | Run once after the first start |
| `gen/server.js` | The teacher app on http://localhost:3000 (sign-in required), and an internal port (3001, never published) that n8n calls |
| `gen/public/` | The teacher app: sign-in, my classes, units, lessons, files, admin |
| `gen/lib/auth.js`, `gen/users.js` | Accounts, invite links and sessions; `node users.js invite teacher` |
| `gen/curriculum.js` | Loads a subject's framework: the IB pack, or a PDF, web page or text file; `verify` marks it checked |
| `gen/lib/sources.js` | Reads a PDF, Word file, web page or text file safely (public addresses only, size limit) |
| `gen/library.js`, `gen/lib/library.js` | The classroom library: sources in `02_sources/` read into passages with their page, searched by words (no key) and, optionally, by meaning |
| `gen/school.js` | Reading and editing the school layer from the Admin page, keeping earlier versions |
| `gen/test/` | Unit tests: `node --test test/*.test.js` |
| `gen/share_check.js`, `gen/lib/share.js` | Check before sharing: a school's own folder, as it is now, for keys, student work, sources, backups and private details. Plain Node, so it also runs without the engine |
| `test/publish_audit.py` | Scans every file and commit for keys, emails and school data before anything is published |
| `gen/lib/` | Reading the kit folder, the database, the model chain, the checks |
| `gen/practice/` | Worked examples, returned instead of AI answers when `ENGINE_PRACTICE=1` |
| `workflows/` and `n8n_setup.sh` | One n8n workflow for every part (see below), and the command that imports and publishes them all |
| `workflows/teacher_form.json` | An n8n form that makes a step through the engine, teacher notes and set-up sheets included |
| `gen/check.js`, `gen/lib/checkfile.js` | The automatic checks on any one file, for the command, the API (`POST /api/check`) and n8n |
| `test/real_run.sh` | Every part once with a real AI model, on the sample school, under a hard spending cap (`RUN_LIMIT_USD`, default US$0.50); results in `docs/REAL_RUN.md` |
| `gen/export.js`, `gen/lib/planner.js`, `workflows/export_planner.json` | Export to planner: an approved unit outline or lesson as exactly the fields B6 lists, as text to copy or a CSV; from the command line, the file page or an n8n form |
| `gen/feedback.js`, `gen/lib/feedback.js`, `gen/lib/student_work.js` | Feedback on student work: off until `00_school/student_work.md` allows it; drafted only by the providers the school lists; approved, exported and deleted after the retention period |
| `workflows/feedback_one.json`, `workflows/feedback_batch.json` | n8n forms that draft feedback on one student's work, or on a folder of it |
| `gen/admin.js`, `gen/lib/admin.js`, `gen/lib/backup.js` | Health at a glance, model checks (never showing keys), the weekly report, and database backups and restore |
| `workflows/weekly_report.json`, `workflows/nightly_backup.json`, `workflows/clear_student_work.json` | The scheduled jobs: Monday's report, the nightly backup, and deleting student work past the retention period |
| `workflows/library_add.json`, `workflows/library_search.json` | n8n forms that add a source to the library and search it, through the engine |
| `test/practice_test.sh` | The whole engine end to end, in practice mode, in a throwaway copy |

## Upgrading from the first version (no sign-in)

The teacher page now needs a sign-in, and n8n now reaches the engine on its
own internal port. After updating the kit folder:

1. Restart: `docker compose -f engine/docker-compose.yml up -d`
2. Make the admin account: `docker compose -f engine/docker-compose.yml exec engine node first_run.js`
   prints a one-use link. The engine also says this at start-up until an admin exists.
3. If you use n8n, set up its workflows again so they use the new address:
   `bash engine/n8n_setup.sh`.

Your units, lessons and approvals are kept.

## Commands

From the kit folder, with the engine running:

```bash
docker compose -f engine/docker-compose.yml exec engine node status.js
```

```bash
docker compose -f engine/docker-compose.yml exec engine node step.js outline --subject science --grade "Grade 7" --term 1 --topic "Forces"
```

```bash
docker compose -f engine/docker-compose.yml exec engine node approve.js 01_curriculum/science/units/grade_7_t1_forces/1_outline.md --by "Your name"
```

```bash
docker compose -f engine/docker-compose.yml exec engine node curriculum.js load --subject science --from 02_sources/guide.pdf
```

```bash
docker compose -f engine/docker-compose.yml exec engine node library.js add 02_sources/science/reader.pdf --subject science --grades "Grade 7"
```

```bash
docker compose -f engine/docker-compose.yml exec engine node library.js search "balanced forces" --subject science
```

```bash
docker compose -f engine/docker-compose.yml exec engine node library.js reindex
```

```bash
docker compose -f engine/docker-compose.yml exec engine node feedback.js batch --subject science --unit grade_7_t1_forces
```

```bash
docker compose -f engine/docker-compose.yml exec engine node feedback.js purge
```

```bash
docker compose -f engine/docker-compose.yml exec engine node admin.js health
```

```bash
docker compose -f engine/docker-compose.yml exec engine node step.js notes --subject science --unit grade_7_t1_forces --lesson 3
```

```bash
docker compose -f engine/docker-compose.yml exec engine node export.js 06_outputs/shared/science_grade_7_t1_forces/L03_lesson.md --csv
```

## n8n: one workflow for every part

```bash
bash engine/n8n_setup.sh
```

imports every workflow in `engine/workflows/`, publishes the forms and the three
scheduled jobs, and restarts n8n. Run it again after an update; each workflow
is imported over its old copy. Each workflow hands the work to the engine's
internal port: no workflow holds logic (no Code node) or a key.

| Part | Workflow | How it starts |
|---|---|---|
| School setup | `school_setup.json` | n8n editor: see which school files are filled in, or replace one |
| Teacher onboarding | `invite_teacher.json` | n8n editor: a one-use join link |
| Units, lessons, materials | `teacher_form.json` | form `make-a-step` |
| Order list | `order_list.json` | form `order-list` |
| Classroom library | `library_add.json`, `library_search.json` | forms `add-to-library`, `search-library` |
| Student feedback | `feedback_one.json`, `feedback_batch.json` | forms (keep no copy of the work in n8n) |
| Checks | `check_file.json` | form `check-a-file` |
| Admin and health | `weekly_report.json`, `nightly_backup.json`, `clear_student_work.json` | schedules (or "Run now") |
| Planner export | `export_planner.json` | form `export-to-planner` |
| Curriculum loader | `load_curriculum.json` | n8n editor: writes an UNVERIFIED framework |

The admin's three run from the n8n editor, behind n8n's own sign-in, because
anyone who can reach n8n can fill in a form. **Anyone with an n8n account can
build a workflow that does what these do** (invite a teacher, change a school
file, load a framework), so give n8n accounts only to people you would make
school admins. Three things never go through n8n, whoever asks: inviting
another admin, deciding who may see student work (`student_work.md`), and
marking a framework checked. A signed-in admin does those on the teacher page.

Running `n8n_setup.sh` again puts every workflow back as shipped: changes made
inside n8n (a schedule's time, values typed into "Fill these in") are undone.

Most people never need n8n: the teacher page does the same.

## The rules it enforces

- **Steps in order.** Outline → sequence → assessment, then lessons, then
  worksheets, slides, teacher notes and set-up sheets. Each waits for the steps
  it builds on to be approved. A lesson with no practical gets no set-up sheet.
- **Only approved work goes to the planner,** in exactly B6's fields; a field
  the file doesn't have is left blank and named, never filled from another.
- **An approval covers one exact version**, and what it was built on. Change
  an approved file, and everything built on it, however far down, reads
  *out of date* and can't be approved until it's remade.
- **Nothing assessed without a verified framework.**
- **Checks before anyone sees it.** A failed check is listed on the output,
  never quietly retried on a dearer model.
- **A monthly spending limit.** New calls are refused once it's reached.
- **Sign-in by invite only.** The admin's link comes from `first_run.js`;
  teachers' links from the admin. Approvals are recorded in the signed-in
  person's name.
- **The teacher page is for this computer only** until it's behind the proxy
  or VPN in `docs/HOSTING.md`.

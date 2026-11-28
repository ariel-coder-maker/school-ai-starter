# Phase 6: Planner export, teacher notes and the practical set-up sheet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three additions:
- **Planner export.** An approved unit or lesson goes out as exactly the fields the school's planner needs (B6), as CSV and as copy-ready text for Toddle, ManageBac or any planner.
- **Teacher notes.** Each lesson gets teacher notes: what to say, what to watch for, and what to do if time runs short.
- **Practical set-up sheet.** A lesson with a practical gets a set-up sheet for whoever prepares the room: materials with quantities and why, stations, steps with a prepare-by date, clean-up, and safety and first aid.

**Architecture:**
- Teacher notes and the set-up sheet are two new lesson-level steps (`notes`, `setup`) in `step.js`. Each has a prompt in `04_prompts/`, its own checks, a practice example, and a Word file on approval. They need the approved lesson, as worksheets and slides do. `setup` is refused for a lesson whose "Equipment and set-up" is "None".
- `lib/planner.js` reads the school's required fields from `00_school/assessment.md` (B6) and pulls each field from the approved file's "Every required planner field" section. A field written there as "As above." comes from the section of the same name.
- Everything is a command (`export.js`, `step.js notes|setup`), an API route, a button, an n8n form, and a prompt (`04_prompts/export.md`, `teacher_notes.md`, `practical_setup.md`) with `START_HERE.md` commands.

**Tech Stack:** Node 22, the existing `docx` renderer, n8n 2.28.6. No new dependency.

**Spec:** `docs/design/2026-11-08-universal-kit-v1.md`: §5 part 5 ("adds teacher notes and a practical set-up sheet where the lesson has a practical"), part 12 ("A unit or lesson as the fields the school's planner needs (B6), as CSV and copy-ready text" · engine `export` · Export button · n8n "Export to planner"), §4 (every part has a prompt file, `export.md` named), §3 ("Toddle or ManageBac API integration (copy-paste export only)" is a non-goal; "a teacher can't tell a draft from an approved version" is a failure).

## Global Constraints

- Export only what is **approved**, and say so. A draft, or a file changed since approval, is refused with the reason, so nothing unapproved lands in a planner.
- The export holds exactly the school's B6 fields, in B6's order. A field the file doesn't fill is listed as missing, never invented.
- CSV cells that a spreadsheet would run as formulas start with an apostrophe, as in Phase 4.
- Copy-paste only: no planner API, no planner credentials (§3 non-goal).
- The set-up sheet's materials come from `03_resources/` or are marked ORDER (§6: nothing invented). Its safety section is never empty.
- Plain language, US spelling. No new npm dependency. Practice mode works with no key.
- Tests: `docker compose -f engine/docker-compose.yml -p kit_dev exec -T engine node --test test/<file>`. Stop `kit_dev` before the practice test. Before any push, the publish audit exits 0 and Ariel says yes.

## Review Focus

1. **A field whose name doesn't match a heading exactly** (singular and plural, "plan with minutes" against "## Plan", extra words, different case) must still be found, or be listed as missing, never filled with the wrong section. Pinned in Task 2 (`fields are found under their own heading, or listed as missing`).
2. **Exporting something not approved**: a draft, a file changed since approval, or one out of date because its unit changed, is refused. Pinned in Task 2 (`only approved work is exported`).
3. **A set-up sheet for a lesson with no practical** is refused, and one with materials not in `03_resources/` and not marked ORDER fails its check. Pinned in Task 1 (`a lesson without a practical gets no set-up sheet`, `set-up sheet checks`).
4. **Teacher notes that don't follow the lesson** (a section missing, or minutes that don't match) fail their check. Pinned in Task 1 (`teacher notes follow the lesson plan`).
5. **CSV and copy text with commas, quotes, new lines and leading `=`** survive a round trip through a CSV reader. Pinned in Task 2 (`the CSV survives a spreadsheet`).

---

### Task 1: Teacher notes and the practical set-up sheet

**Files:**
- Create:
  - `04_prompts/teacher_notes.md`
  - `04_prompts/practical_setup.md`
  - `engine/gen/practice/notes.md`
  - `engine/gen/practice/setup.md`
- Modify:
  - `engine/gen/step.js`: SPECS `notes` and `setup`; `unitPaths` gains `notes` → `L<NN>_notes.md` and `setup` → `L<NN>_setup.md`; `setup` refused when the lesson has no practical.
  - `engine/gen/lib/checks.js` (kinds `notes` and `setup`).
  - `engine/gen/render.js` (Word files for `_notes` and `_setup`).
  - `engine/gen/check.js` (kind detection).
- Test: `engine/gen/test/notes_setup.test.js`

**Interfaces:**
- `step.hasPractical(lessonMd) -> boolean`. True when the lesson's `## Equipment and set-up` section has text other than "None".
- `notes` format:
  - `# Teacher notes · Lesson <n> · <title>`, then `Status: DRAFT`;
  - `## Before the lesson` (what to prepare and print);
  - `## Section by section`: a table `| # | Section | Minutes | What to say | Watch for |`, one row for each row of the lesson's Plan table, with the same number and minutes;
  - `## Questions students may ask`;
  - `## If time runs short or long`.
- `setup` format:
  - `# Practical set-up · Lesson <n> · <title>`, then `Status: DRAFT`;
  - `Prepare by: <a day or date>`;
  - `## Materials`: a table `| Item | Quantity | From | Why |`, where From is a file in `03_resources/` or `ORDER`;
  - `## Stations`;
  - `## Set-up steps` (numbered);
  - `## Clean-up`;
  - `## Safety and first aid`.
- Checks, named exactly:
  - notes:
    - `'Has every part of the teacher notes'`
    - `'One row for each section of the lesson, with the same minutes'`, which needs `ctx.lesson`, the approved lesson's text
  - setup:
    - `'Has every part of the set-up sheet'`
    - `'Every material has a quantity, and comes from 03_resources/ or is marked ORDER'`
    - `'Says what to do for safety and first aid'`
    - `'Says when to prepare it'`
- `build()` gives both kinds the approved lesson as the "lesson" upstream (`needs: ['lesson']`) and passes `ctx.lesson`.

- [ ] **Step 1: Write the failing tests** in `notes_setup.test.js`:
  - `teacher notes follow the lesson plan`: `practice/notes.md` against `practice/lesson.md` passes every notes check. A copy missing one table row fails the row check. One with a section's minutes changed fails it too. One missing `## Questions students may ask` fails the parts check.
  - `set-up sheet checks`: `practice/setup.md` passes. A material with an empty Quantity fails. One whose From is `the shop` fails. An empty `## Safety and first aid` fails. A missing `Prepare by:` fails.
  - `a lesson without a practical gets no set-up sheet`: `hasPractical` is false for "None" and "None." and true for the practice lesson. `build('setup', …)` in a temp kit, with an approved lesson whose equipment is "None", is refused with `/no practical/`.
  - `the new steps are lesson steps`: `SPECS.notes.lessonLevel` and `SPECS.setup.lessonLevel` are true, both need `['lesson']`, and `unitPaths(...).notes` ends with `_notes.md`.
  - `every practice fixture passes its own checks with practice data`: the existing citations test loop covers the two new fixtures (library `[]`).
- [ ] **Step 2: See them fail; implement; run the whole suite; commit** `"Teacher notes and the practical set-up sheet: two lesson steps, checked against the lesson"`.

### Task 2: Planner export

**Files:**
- Create: `engine/gen/lib/planner.js`, `engine/gen/export.js` (CLI)
- Modify: `engine/gen/server.js` (routes)
- Test: `engine/gen/test/planner.test.js`, `engine/gen/test/server.test.js`

**Interfaces:**
- `planner.requiredFields() -> { platform, unit: string[], lesson: string[] }`, from B6 in `00_school/assessment.md`: the comma-separated lists after "Fields every **unit** plan must fill:" and "…**lesson**…". Empty lists when TODO.
- `planner.fieldsFrom(md, fields) -> [{ field, text, from }]`, where `from` is the heading the text came from, or `null` when missing.
  - Inside `## Every required planner field`, a `### <field>` heading wins.
  - If its text is "As above." (or "all above"), or there is no such heading, the export uses the file's `## <heading>` whose words match the field's. Matching ignores case, plural "s" and the words "with", "and", "the", "a", "of", "for". It accepts a heading whose words are all in the field, or the reverse.
  - A field matching nothing is `text: ''`, `from: null`.
- `planner.exportFile(rel) -> { file, platform, kind: 'unit'|'lesson', rows, missing: [field], csv, text }`:
  - `rel` is an approved `1_outline.md` (a unit) or a `_lesson.md`;
  - refused with the reason unless `stateOf(rel).state === 'approved'`;
  - CSV columns `field,value`, with formula-safe cells;
  - `text` is, for each field, the field name, a blank line, then the value.
- CLI: `node export.js <file> [--csv]`. It prints the text, or the CSV.
- Routes: `GET /api/export?path=…&format=csv|text`, signed in; internal too, for the n8n form. It follows the Phase 4 `mayOpen` rule (never `07_student_work/`). CSV comes back as a download.
- [ ] **Step 1: Write the failing tests:**
  - `the school's fields are read from B6`: the sample school's assessment.md gives four unit and four lesson fields; the template gives empty lists.
  - `fields are found under their own heading, or listed as missing`: "plan with minutes" finds `## Plan`; "inquiry questions" finds `## Inquiry question`; "big ideas" through "As above." finds `## Big ideas`; "homework" is missing.
  - `only approved work is exported`: a draft is refused with `/approved/`; once approved it exports; after an edit it is refused again.
  - `the CSV survives a spreadsheet`: a value with commas, quotes, two lines and a leading `=` parses back with a small CSV reader in the test, the `=` becomes `'=`, and the order follows B6.
  - Server: `a teacher exports an approved lesson as CSV and as text`, and `export never opens student work` (a `07_student_work/` path gets 403).
- [ ] **Step 2: See them fail; implement; run the whole suite; commit** `"Planner export: an approved unit or lesson as exactly the school's planner fields, as CSV and copy-ready text"`.

### Task 3: Buttons, n8n, Level 1, docs and the practice test

**Files:**
- Create: `04_prompts/export.md`, `engine/workflows/export_planner.json`
- Modify:
  - `engine/gen/public/app.js`: on a lesson's file page, "Make teacher notes" and, when the lesson has a practical, "Make the set-up sheet". On an approved unit outline or lesson, "Export to planner", which shows the copy-ready text with a CSV download.
  - `engine/workflows/teacher_form.json`: the dropdown gains "Teacher notes" and "Practical set-up sheet".
  - `engine/gen/test/workflows.test.js`.
  - `START_HERE.md`: `make teacher notes`, `make the set-up sheet`, `export to planner`.
  - `04_prompts/README.md`, `docs/HOW_IT_WORKS.md`, `engine/README.md`.
  - `engine/test/practice_test.sh`.
- **n8n:** `export_planner.json`, id `ExportPlannerForm01`, form path `export-to-planner`. Fields: Subject, Unit, Lesson number (optional), Your name. It sends `GET /api/export` with the path made from the fields, then shows the copy-ready text. There is no Code node: the path is built in an expression.
- **Level 1:** `export.md` tells an AI tool to read B6 and the approved file, write each field under its name in B6's order, say which are missing, and never fill a field from another one.
- [ ] **Step 1: Write the page, the workflow, the prompts and the docs.** Verify the buttons in the browser pane (dev engine, practice mode, a minted dev session) with a screenshot.
- [ ] **Step 2: Extend the practice test:**
  - notes made, passing its checks;
  - set-up sheet made for lesson 3 (it has toy cars);
  - set-up refused for a lesson with no practical (lesson 4 in practice is a copy of lesson 3, so for the refusal the test edits a copy to "None" and runs `build` through `node -e`);
  - approve the lesson and export it, with all four sample fields present;
  - a draft export refused;
  - the n8n export form shows the fields;
  - the command and the API export are equal.
- [ ] **Step 3: Run the whole suite, the practice test, the audit tests and the publish audit of the result. Commit** `"Notes, set-up sheet and planner export everywhere: buttons, n8n, Level 1, docs, practice test"`.

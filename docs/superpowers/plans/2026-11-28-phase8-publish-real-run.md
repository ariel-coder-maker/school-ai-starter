# Phase 8: the publish check, "check before sharing", a real-model run of every part, and the docs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nothing sensitive can be published by the kit or by a school using it. Every part is proven once with a real AI model, within US$0.50. The docs describe the finished kit.

**Architecture:** The maintainer's publish audit (`engine/test/publish_audit.py`, git history, Python) already exists and now runs inside the practice test. Kit users get a separate, plain check of their own folder as it is now, `share_check.js`. It is pure Node with no dependencies, so it runs in the engine or with any Node. The AI-tool prompt is for schools with neither. The real-model run is a script that drives every part through the engine's commands, with a hard spending cap enforced by the engine itself.

**Tech Stack:** Node 22, Python 3 (maintainer only), bash, node:test.

**Spec:** docs/design/2026-11-08-universal-kit-v1.md (§5.6, §6, §9 item 8)

## Global Constraints

- "`engine/test/publish_check` … must pass before every push to the public repo." It is `publish_audit.py`, and exit 0 is the only pass.
- "Kit users get the same check (`check before sharing`) for their own folder, before they share it with anyone."
- "The real-model runs use the cheapest working model on the sample schools, with a hard cap of US$0.50 in total."
- No school, teacher, student or textbook data in the repo, ever. Never print a key.
- Plain language and US spelling in every page, message and document.

## Rulings made while planning (spec silent)

- **"check before sharing" checks the folder as it is, not git history.** A school shares a zip or a copy, rarely a git history. Schools that do use git can run `publish_audit.py`, and the docs say so.
- **What it flags for a school:**
  - keys and tokens in any file (`engine/.env` included);
  - any file in `07_student_work/` (student data), `02_sources/` (licensed sources) or `engine/backups/`;
  - email addresses, personal computer paths and private network addresses;
  - the school's own name and town from A7 in `00_school/school_profile.md`;
  - the names of people who approved work ("Approved by …", "approved_by");
  - any extra words in `00_school/private_words.md`, one per line.
  - It reads inside .docx and .pptx (zip files) with Node's own zlib. It lists a PDF as "check it yourself", since a file it can't read is never cleared.
- **The real-model run uses whatever key the school's `engine/.env` holds.** It needs one: Ariel is asked where the key comes from before it runs. The cap is enforced by a new `RUN_LIMIT_USD` setting that the engine checks before every call, separate from the monthly limit.

## Review Focus

1. **A key or student file inside a Word file** must be found. Pinned in Task 2 (`it reads inside Word and PowerPoint files`).
2. **A school whose A7 is TODO or missing** still gets every other check, and is told its own words weren't checked. Pinned in Task 2.
3. **The cap is crossed mid-run** (one call that costs more than what is left): the call before it is the last one; nothing is made after the cap. Pinned in Task 3 (`a run stops at its limit`).
4. **The practice test on a computer without the private-terms file** (any kit user) reports the publish audit as "generic checks only", not a failure. Pinned in Task 1.
5. **A finding that would print the secret** (a key in the message): every finding shows where and what kind, never the value. Pinned in Task 2.

---

### Task 1: The publish audit inside the practice test

**Files:** Modify: `engine/test/practice_test.sh`, `engine/README.md` (Publishing section, if present).

- [ ] **Step 1:** Add a first section, "Nothing sensitive in what git would publish". It runs `python3 "$KIT/engine/test/publish_audit.py" "$KIT" --ref HEAD`. Exit 0 passes. Exit 2 (no private-terms file) passes with "(generic checks only: no private-terms file on this computer)". Anything else fails and shows the findings, never a secret. With no Python, it says so and passes nothing for this check. Run the practice test and commit `"The publish audit runs inside the practice test"`.

### Task 2: "check before sharing" for schools

**Files:**
- Create: `engine/gen/share_check.js` (command), `engine/gen/lib/share.js`, `04_prompts/share_check.md`, `engine/gen/test/share.test.js`
- Modify: `START_HERE.md` (`check before sharing`), `04_prompts/README.md`, `docs/HOW_IT_WORKS.md`, `engine/README.md`, `.gitignore` (`00_school/private_words.md` is already covered by `00_school/*.md`; check).

**Interfaces:**
- `share.check(dir) -> { findings: [{ kind, where }], notes: [string], filesScanned }`. `kind` is one of: key or token, student work, licensed source, backup, email, personal path, private address, school name, person's name, private word, could not read. `where` is `path` or `path · inside/part.xml`, never the matched text.
- Each finding has a `level`:
  - `never`: keys, student work, sources, backups, databases, emails, personal paths, private addresses, student-data words;
  - `inside`: the school's name and town, approvers' names, private words;
  - `check`: could not read.
  Only `never` fails. (Ruling while building: a school's own folder always names the school, so one pass/fail list would always fail and teach people to ignore it.)
- `node share_check.js [folder]` (default: the kit folder) prints the three groups, each kind with one plain line on what to do. It ends with one of: "Nothing found: safe to share.", "Safe to share inside your school. …", or "Don't share yet: fix the N thing(s) …". Exit 1 only for `never`.
- [ ] **Step 1: Write the failing tests** in `share.test.js` against a temp folder:
  - `it finds keys, student work, sources and backups` (a fake `sk-` style key in `engine/.env` and in a lesson; a file in 07_student_work/, 02_sources/, engine/backups/);
  - `it finds the school's own name and town from A7, and approvers' names`;
  - `it reads inside Word and PowerPoint files` (a .docx zip built in the test with the school name and a key inside);
  - `a findings list never holds the secret itself`;
  - `a clean folder is safe to share`;
  - `a school whose A7 is TODO is told its name wasn't checked`;
  - `the sample school as published is clean` (the kit's own tracked files).
- [ ] **Step 2: See them fail; implement; write the Level 1 prompt and docs; run the whole suite; commit** `"check before sharing: a school's own folder, before it is shared"`.

### Task 3: A real-model run of every part

**Files:**
- Modify: `engine/gen/lib/models.js` (`RUN_LIMIT_USD`), `engine/gen/test/models.test.js` (or the existing chain test)
- Create: `engine/test/real_run.sh`

**Interfaces:**
- `RUN_LIMIT_USD` (env): when set, `callChain` refuses ("This run has reached its US$<n> limit") once the run's logged spend (`runs` rows since the engine started, or since `RUN_STARTED_AT`) would pass it, using the call's estimated cost ceiling from max_tokens.
- `real_run.sh`: like the practice test (a throwaway copy with the sample school, its own Docker project), but `ENGINE_PRACTICE` is off, `RUN_LIMIT_USD=0.50`, and the chain is cut to the cheapest working model (from `chain.js --check`).
  - It runs every part once: outline, sequence, assessment, rubric, lesson 3, worksheet, slides, notes, set-up sheet, order list, library search, feedback on one sample piece (only if that provider is allowed for student work, else skipped and said so), check a file, planner export, curriculum load from the sample guide.
  - It approves each step as "Real run" so the next can run.
  - It prints, per part, the model, cost and checks passed or failed, then the total. It writes the same as a report to `06_outputs/reports/real_run_<date>.md` in the copy, which is shown and then deleted with the copy.
- [ ] **Step 1: Write the failing test** `a run stops at its limit` (stub provider costs; the call that would pass the limit is refused; the one before is made). See it fail; implement; run the suite; commit.
- [ ] **Step 2: Ask Ariel which key to use.** Then run `real_run.sh` once and read every output's checks. Record the results (model, cost per part, failures) in `docs/REAL_RUN.md`, with no school data, and commit `"Real-model run of every part: results"`. A part that fails its checks with a real model is a finding for the fix pass, not hidden.

### Task 4: The docs say what the finished kit is

**Files:** `README.md`, `START_HERE.md`, `SETUP.md`, `docs/HOW_IT_WORKS.md`, `engine/README.md`, `BUILD_STATUS.md`.

- [ ] **Step 1:** Make each one describe the kit as built: the 13 parts, the three ways to run each, the n8n command, "check before sharing", practice mode, and the real-run results link. Remove anything stale (for example, "coming in Phase N"). Run the publish audit, the practice test and the suite. Commit `"Docs for the finished kit"`.

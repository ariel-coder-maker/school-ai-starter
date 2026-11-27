# Phase 2 · Curriculum packs and loader, and keeping IB out of the way · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An IB MYP school loads the IB pack; any other school loads its own curriculum from an official document or page; and nothing IB ever reaches a school that isn't IB.

**Architecture:** The program answer (A8 in `00_school/school_profile.md`) is the only switch, read by `kit.program()`. IB content lives only in `tracks/ib/` and reaches prompts only through files the pack copies into the school's own folders (`00_school/program.md`, `05_checks/program_checks.md`, `01_curriculum/<subject>/framework.md`). Every prompt the engine sends is curriculum-neutral. A check fails any IB-only term in a non-IB school's output that isn't in that school's own files. The loader (`curriculum.js`) reads a PDF, web page or text file, picks the assessment pages, asks the model to fill the framework template with a source on every row, and leaves it `UNVERIFIED` until a person checks it.

**Tech Stack:** Node 22, `pdfjs-dist` 6.4.299 (pure JavaScript; the one new dependency, shared with Phase 3's library), PostgreSQL 16, `node:test`, plain HTML/JS teacher app, n8n 2.28.6 (unchanged in this phase).

**Spec:** `docs/design/2026-11-08-universal-kit-v1.md` (approved 2026-11-08): part 13, §5.5, §4 (every part has a Level 1 prompt), §6 constraints.

## Global Constraints

- Node 22, PostgreSQL 16, n8n 2.28.6 pinned. **One new npm dependency: `pdfjs-dist` 6.4.299, exact version** (published 2026-10-03; 6.5.438 is under two weeks old).
- Plain language and US spelling in every page, message and document.
- No school, teacher, student or textbook data in the repo. Sample schools stay fictional. **Strand wording from IB subject guides is never in the repo**: the guides are licensed; sample schools use a placeholder line instead.
- Everything works in practice mode (`ENGINE_PRACTICE=1`) with no key.
- The loader respects copyright and site terms: public official pages only, nothing behind a login or paywall. The engine has no web-search key; searching belongs to the AI tool (Level 1).
- Whatever the loader drafts stays `UNVERIFIED` until a person checks it, and nothing assessed is generated before then (rule already enforced in `step.js`).
- Work on branch `phase2-curriculum`; squash-merge to `main`. Commit as the repo-local noreply identity. Before any push: practice test green **and** `python engine/test/publish_audit.py . --ref main` exits 0. Publishing needs Ariel's yes.

## Review Focus

1. **A program that sounds IB but isn't MYP** ("IB DP", "IB PYP", "International Baccalaureate Diploma"), or a non-IB answer that mentions IB in passing ("not IB"), must be treated as `general`: no pack, isolation check on. Pinned in Task 1 (`program() is ib-myp only for MYP`).
2. **A URL that points at this computer or a private network**, directly or through a redirect (`http://localhost`, `http://169.254.169.254`, a public URL redirecting to `10.0.0.5`), must be refused before any request reaches it. Pinned in Task 4 (`readSource refuses private and redirected addresses`).
3. **A scanned PDF with no text layer, or a file too big to read**, must stop with a plain message, never produce an empty or invented framework. Pinned in Task 4 (`readSource says a scanned PDF has no readable text`, `…refuses a file over 15 MB`).
4. **A non-IB school whose own files use an IB-sounding phrase** (a house style that says "global context", a framework named "Key Concepts") must not fail the isolation check for using its own words. Pinned in Task 2 (`own words are never an IB leak`).
5. **Re-loading or verifying a framework**: `verify` refuses while any wording is `TODO` or no criteria rows exist; loading over a `VERIFIED` framework keeps the old version and resets the status to `UNVERIFIED`. Pinned in Task 4 (`verify refuses TODO wording`, `loading again resets to UNVERIFIED and keeps the old version`).

---

### Task 1: The program switch, and the IB pack's content

**Files:**
- Modify: `engine/gen/lib/kit.js` (add `program()`, extend `checksText()`)
- Create: `engine/gen/lib/programs.js`
- Create: `tracks/ib/program.md`, `tracks/ib/checks.md`
- Create: `00_school/_templates/program.md` (curriculum-neutral)
- Modify: `engine/gen/school.js` (`SCHOOL_FILES` gains `program.md`)
- Test: `engine/gen/test/programs.test.js`

**Interfaces:**
- Produces (`lib/kit.js`):
  - `program() -> 'ib-myp' | 'general' | null` — reads the A8 row of `00_school/school_profile.md`; `null` when the file or row is missing or `TODO`; `'ib-myp'` only when the answer names MYP (`/\bMYP\b|middle years/i`) and doesn't negate it (`/\bnot\b[^|]*\b(IB|MYP)\b/i` → `general`); everything else `general`.
  - `checksText()` now returns `05_checks/checks.md` (or the starter list) **plus** `05_checks/program_checks.md` when it exists.
- Produces (`lib/programs.js`):
  - `IB_ONLY_TERMS: RegExp[]` — exactly: `/statement of inquiry/i`, `/global contexts?\b/i`, `/key concepts?\b/i`, `/related concepts?\b/i`, `/approaches to learning/i`, `/\bATL\b/`, `/\bGRASPS?\b/`, `/\bMYP\b/`, `/international baccalaureate/i`, `/learner profile/i`, `/service as action/i`
  - `KEY_CONCEPTS` (16): aesthetics, change, communication, communities, connections, creativity, culture, development, form, global interactions, identity, logic, perspective, relationships, systems, time, place and space
  - `GLOBAL_CONTEXTS` (6): identities and relationships; orientation in space and time; personal and cultural expression; scientific and technical innovation; globalization and sustainability; fairness and development
  - `PACK_GROUPS` — the eight file stems in `tracks/ib/criteria/` (`sciences`, `design`, `arts`, `individuals_and_societies`, `language_acquisition`, `language_and_literature`, `mathematics`, `physical_and_health_education`)
- `tracks/ib/program.md`: the IB unit elements and lists above, the ATL categories and clusters (communication; social: collaboration; self-management: organization, affective, reflection; research: information literacy, media literacy; thinking: critical thinking, creative thinking, transfer), the unit planner fields, the objectives-by-year setting (MYP 1 → Year 1, MYP 3 → Year 3, MYP 5 → Year 5, MYP 2 and 4 a school choice), and a line saying these come from the IB's public MYP materials. **No strand wording.**
- `tracks/ib/checks.md`: one-sentence checks — the unit names one key concept from the 16; one global context from the 6; a statement of inquiry; factual, conceptual and debatable questions; ATL skills from the categories; criteria A–D only; each criterion assessed at least twice a year (checked across a year's units by a person).
- `00_school/_templates/program.md`: "The elements every unit in your program must have, beyond the planner fields in assessment.md (for example big ideas, enduring understandings, essential questions). Setup fills this in; an IB MYP school gets it from the IB pack." — with no IB-only term (the test in Task 3 checks templates).

- [ ] **Step 1: Write the failing tests** in `test/programs.test.js`, with `KIT_DIR` pointed at a temp folder holding only `00_school/school_profile.md` rewritten per case:
  - `program() is ib-myp only for MYP`: A8 `IB MYP` → `'ib-myp'`; `International Baccalaureate Middle Years Programme` → `'ib-myp'`; `IB DP` → `'general'`; `IB PYP` → `'general'`; `IGCSE` → `'general'`; `Our own framework (not IB)` → `'general'`; `TODO` → `null`; no file → `null`.
  - `checksText adds the program's checks`: with `05_checks/program_checks.md` present, its text appears after the school's checks.
  - `the pack's lists are complete`: `KEY_CONCEPTS.length === 16`, `GLOBAL_CONTEXTS.length === 6`, `PACK_GROUPS` equals the file stems in `tracks/ib/criteria/` (excluding `README`).
  - `tracks/ib/program.md holds no strand wording`: no line matches `/^\|\s*[A-D]\.(i|ii|iii|iv|v)\s*\|\s*[^|T\s]/` (a strand code followed by anything but `TODO` or blank).
- [ ] **Step 2: Run them to verify they fail.** Run: `docker compose -f engine/docker-compose.yml -p kit_dev exec -T engine node --test test/programs.test.js` · Expected: FAIL, `program is not a function` / module not found.
- [ ] **Step 3: Implement** `kit.program()`, the `checksText()` change, `lib/programs.js`, the two `tracks/ib/` files, the neutral template, and add `'program.md'` to `SCHOOL_FILES` (after `house_style.md`).
- [ ] **Step 4: Run to verify they pass.** Same command · Expected: all pass. Also run `node --test test/school.test.js` (its `SCHOOL_FILES` assertion now includes `program.md`).
- [ ] **Step 5: Commit** `git commit -m "The program switch (A8) and the IB pack's public content"`

---

### Task 2: Checks that keep IB out of non-IB schools, and IB checks for IB schools

**Files:**
- Modify: `engine/gen/lib/checks.js`
- Modify: `engine/gen/step.js` (pass `program` and the school's own text in `ctx`)
- Modify: `engine/gen/check.js` (same `ctx`)
- Test: `engine/gen/test/checks.test.js`

**Interfaces:**
- Consumes: `kit.program()`, `IB_ONLY_TERMS`, `KEY_CONCEPTS`, `GLOBAL_CONTEXTS` (Task 1).
- Produces: `ctx` for `checks.automatic(kind, md, ctx)` gains `program: 'ib-myp'|'general'|null` and `ownText: string` (all of `00_school/*.md`, the subject's `01_curriculum/<subject>/*.md`, and `05_checks/*.md`, concatenated). New exported helpers:
  - `ibLeaks(md, ownText) -> string[]` — the IB-only terms found in `md` (comments stripped) that don't occur anywhere in `ownText`, as matched text
  - Check names (exact, used by the practice test): `'No IB-only terms the school didn't ask for'` (every kind, when `program !== 'ib-myp'`); `'Names one key concept from the IB list'`, `'Names one global context from the IB list'`, `'Has a statement of inquiry'` (kind `outline`, when `program === 'ib-myp'`)
- A school with `program === null` is treated like `general` for the leak check.

- [ ] **Step 1: Write the failing tests** in `test/checks.test.js` (pure; build `ctx` objects by hand):
  - `an IB term in a general school's outline fails`: `ibLeaks('## Statement of inquiry\nForces shape…', '')` → `['Statement of inquiry']`; `automatic('outline', thatMd, { program: 'general', ownText: '', fw, cal })` has the leak check with `pass === false`.
  - `own words are never an IB leak`: same `md`, `ownText` containing "statement of inquiry" → `ibLeaks` returns `[]`.
  - `IB schools are not checked for IB terms`: `program: 'ib-myp'` → no leak check in the result.
  - `an IB outline needs a key concept, a global context and a statement of inquiry`: an outline naming "Key concept: systems", "Global context: scientific and technical innovation" and a "Statement of inquiry" section passes all three; an outline without them fails all three, each `why` naming what's missing.
  - `comments don't count`: an IB term only inside `<!-- … -->` is not a leak.
- [ ] **Step 2: Run to verify they fail.** `…exec -T engine node --test test/checks.test.js` · Expected: FAIL, `ibLeaks is not a function`.
- [ ] **Step 3: Implement** `ibLeaks`, the two check groups in `automatic()`, and build `ctx.program` / `ctx.ownText` once per run in `step.js` (`build`) and `check.js`.
- [ ] **Step 4: Run to verify they pass**, then the whole suite: `…exec -T engine sh -c 'node --test test/*.test.js'` · Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Checks: no IB term in a non-IB school's output unless the school wrote it; IB outline checks"`

---

### Task 3: Curriculum-neutral prompts, questions, templates and setup

**Files:**
- Modify: `04_prompts/unit.md`, `04_prompts/rubric.md` (and any other prompt the test flags)
- Modify: `setup/QUESTIONS.md` (B5, B6 examples), `workshop/setup_sheet.html` + re-rendered `workshop/setup_sheet.pdf`
- Modify: `00_school/_templates/assessment.md`, `00_school/_templates/school_profile.md`, `01_curriculum/_template/README.md`, `tracks/general/school_defaults.md`
- Modify: `SETUP.md` (Steps 4 and 5)
- Modify: `engine/gen/step.js` (export `systemPrompt`)
- Test: `engine/gen/test/prompts.test.js`

**Interfaces:**
- Consumes: `IB_ONLY_TERMS` (Task 1).
- Produces: `step.js` exports `systemPrompt(kind, spec, fileName) -> string` (unchanged signature). Prompts refer to "the unit elements in `00_school/program.md`" instead of naming IB elements.

- [ ] **Step 1: Write the failing tests** in `test/prompts.test.js`:
  - `what the engine sends a non-IB school names nothing IB`: for every kind in `SPECS`, `systemPrompt(kind, SPECS[kind], 'x.md')` has no match for any `IB_ONLY_TERMS`.
  - `the templates a school's files start from name nothing IB`: every file under `00_school/_templates/`, `01_curriculum/_template/` and `tracks/general/` has no match (comments included, because they're copied into school files).
  - `the B questions' examples name nothing IB`: in `setup/QUESTIONS.md`, the B5 and B6 rows have no match.
- [ ] **Step 2: Run to verify they fail.** `…exec -T engine node --test test/prompts.test.js` · Expected: FAIL on `unit.md`, `rubric.md`, `assessment.md` template, `01_curriculum/_template/README.md`, `tracks/general/school_defaults.md`, QUESTIONS B5/B6.
- [ ] **Step 3: Make them neutral.**
  - `04_prompts/unit.md` "Big ideas": "The unit elements your program requires, as listed in `00_school/program.md`, using the program's own names for them." Summative: "Written to the students, in the format `00_school/program.md` or `assessment.md` gives."
  - `04_prompts/rubric.md`: "If `00_school/program.md` sets which objectives each grade uses, use those."
  - QUESTIONS B5 examples: "A–F with percentages; levels 1–4; IGCSE 9–1"; B6: "Toddle, ManageBac, Atlas, Google Classroom, none; e.g. learning objectives, success criteria, differentiation". Add one line under Block B: "Setup fills B4–B6 from a program pack when the school chose one in A8."
  - Templates and `tracks/general/school_defaults.md`: replace IB examples with neutral ones; move "objectives year by grade" into `tracks/ib/program.md` (Task 1 already has it).
  - `SETUP.md` Step 4 (A8 = IB MYP): copy `tracks/ib/program.md` → `00_school/program.md` and `tracks/ib/checks.md` → `05_checks/program_checks.md`; for any other answer, fill `00_school/program.md` from the template and **never mention IB defaults or examples again**. Step 5: IB → `pack` (criteria names and codes, then the school pastes strand wording from its guide); everyone else → the loader (Task 6's prompt and `FINDING_YOUR_CURRICULUM.md`).
  - The sheet: same B5/B6 example wording; re-render the PDF and confirm it's still 2 pages (front and back).
- [ ] **Step 4: Run to verify they pass**, then the whole suite · Expected: all pass. Check the sheet: `python -c "import pymupdf;print(len(pymupdf.open('workshop/setup_sheet.pdf')))"` → `2`.
- [ ] **Step 5: Commit** `git commit -m "Prompts, questions, templates and setup are curriculum-neutral; IB reaches prompts only through the school's own files"`

---

### Task 4: The loader engine

**Files:**
- Modify: `engine/gen/package.json` (+ lockfile): `"pdfjs-dist": "6.4.299"`
- Create: `engine/gen/lib/sources.js`
- Create: `engine/gen/curriculum.js`
- Modify: `engine/gen/lib/checks.js` (kind `framework`)
- Create: `engine/gen/practice/framework.md`
- Create: `engine/gen/test/fixtures/sample_guide.pdf` (3 pages, fictional), `engine/gen/test/fixtures/scanned.pdf` (1 page, image only, no text), `engine/gen/test/fixtures/make_fixtures.py` (how they were made, with pymupdf)
- Test: `engine/gen/test/sources.test.js`, `engine/gen/test/curriculum.test.js`

**Interfaces:**
- Consumes: `kit.program()`, `PACK_GROUPS` (Task 1); `models.callChain` (existing); `checks.automatic` (Task 2); `Refused` from `step.js`.
- Produces (`lib/sources.js`):
  - `readSource(from: string) -> Promise<{ origin: string, kind: 'pdf'|'html'|'text', pages: [{ n: number, text: string }] }>` — `from` is either a path inside `02_sources/` (`.pdf .html .htm .txt .md` only, through `kit.safeRel`-style containment) or an `http(s)` URL.
  - URL rules: `http:`/`https:` only; resolve the host with `dns.lookup` and refuse loopback, private (10/8, 172.16/12, 192.168/16), link-local (169.254/16), CGNAT (100.64/10), `0.0.0.0/8`, IPv6 `::1`, `fc00::/7`, `fe80::/10`; follow at most 3 redirects manually, re-checking each host; 30 s timeout; refuse over 15 MB (`MAX_BYTES = 15 * 1024 * 1024`) by `content-length` and while streaming.
  - HTML → text with no new dependency: drop `script`/`style`/`nav`/`footer`, turn block tags into line breaks, decode the common entities; one page.
  - PDF via `pdfjs-dist/legacy/build/pdf.mjs` (dynamic `import()`), one entry per page; a PDF whose pages hold under 20 characters of text in total → `Refused('This PDF has no readable text (it may be a scan). Use a PDF with selectable text, or the web page version.')`.
  - `selectPages(pages, budget = 120000) -> pages` — all pages if they fit; otherwise score each page by counts of `/assessment|objective|criteri|strand|descriptor|achievement level|mark|grade boundar|standard|outcome/gi`, take the highest-scoring pages until the budget, and return them **in page order**.
- Produces (`curriculum.js`, module and CLI):
  - `pack({ subject, group }) -> { framework, programFile, checksFile }` — refused unless `kit.program() === 'ib-myp'` (`/only for an IB MYP school/`); `group` must be in `PACK_GROUPS`; `subject` must match `/^[a-z0-9_]{1,40}$/`; creates `01_curriculum/<subject>/` (with the template README) if missing; writes `framework.md` from `tracks/ib/criteria/<group>.md` (keeping an older one in `.versions/`); copies `tracks/ib/program.md` → `00_school/program.md` and `tracks/ib/checks.md` → `05_checks/program_checks.md` only if those are missing.
  - `load({ subject, from }) -> { file, model, cost, checks, failed }` — refused for an IB MYP school (`/use the IB pack/`); reads with `readSource` + `selectPages`; one `models.callChain` call with the system prompt built from `04_prompts/curriculum_loader.md` (Task 6) plus engine-mode lines, and the pages as `[page n]` blocks; writes `01_curriculum/<subject>/framework.md` (older version to `.versions/`), forcing the status line to `**Status:** UNVERIFIED` and the source line to the `origin`; runs `checks.automatic('framework', …)` and writes `framework.checks.md`; logs the run.
  - `verify({ subject, by }) -> { subject, by }` — refused when `framework.md` has no criteria row, or any wording/strand cell is `TODO` or empty (`/still TODO/`); sets `**Status:** VERIFIED` and `**Checked by:** <by> · <YYYY-MM-DD>`.
  - CLI: `node curriculum.js pack --subject sciences --group sciences` · `node curriculum.js load --subject science --from 02_sources/guide.pdf` (or a URL) · `node curriculum.js verify --subject science --by "Name"`.
- Produces (`checks.js`, kind `framework`): `'Has the criteria table'` (a table with a `Code` column and at least one row), `'Every row names its source'` (every row of every coded table has a non-empty `Source` cell), `'Marked UNVERIFIED until a person checks it'`.

- [ ] **Step 1: Make the fixtures**: `python engine/gen/test/fixtures/make_fixtures.py` writes `sample_guide.pdf` (page 1 an introduction, page 2 "Assessment objectives" with a K/I/C table in words, page 3 a mark scale) and `scanned.pdf` (an image only). Commit-ready, fictional, under 50 KB each.
- [ ] **Step 2: Write the failing tests.**
  - `sources.test.js`: `readSource reads a text file in 02_sources` (one page, text kept; this is also the "school's own framework" route); `…reads a PDF page by page` (fixture → 3 pages, page 2 contains "Assessment objectives"); `readSource says a scanned PDF has no readable text`; `readSource refuses a file outside 02_sources` (`../engine/.env` → refused); `readSource refuses private and redirected addresses` (`http://localhost/`, `http://127.0.0.1/`, `http://169.254.169.254/`, `http://10.0.0.5/`, `ftp://example.org/` → refused before any request; a local test server on 127.0.0.1 is never contacted — assert its hit counter stays 0); `…refuses a file over 15 MB` (a 16 MB `.txt` in the temp `02_sources/`); `selectPages keeps the assessment pages in order` (budget smaller than the whole → the page with "criteria"/"strand" kept, order preserved).
  - `curriculum.test.js` (temp `KIT_DIR` with templates, `tracks/`, `04_prompts/`, `engine/config/`; `ENGINE_PRACTICE=1`; real database): `pack is only for an IB MYP school` (A8 `IGCSE` → refused); `pack writes the criteria and the program files` (A8 `IB MYP` → `framework.md` has `| A |` row and `UNVERIFIED`; `00_school/program.md` and `05_checks/program_checks.md` exist); `load is refused for an IB MYP school`; `load drafts an UNVERIFIED framework with sources` (A8 `IGCSE`, `from` the text fixture → `framework.md` status `UNVERIFIED`, every coded row has a Source cell, `framework.checks.md` exists); `verify refuses TODO wording` (the packed IB framework → `/still TODO/`); `verify marks it VERIFIED with name and date`; `loading again resets to UNVERIFIED and keeps the old version` (after verify, `load` again → `UNVERIFIED`, `.versions/` holds the verified copy).
- [ ] **Step 3: Run to verify they fail.** `…exec -T engine sh -c 'node --test test/sources.test.js test/curriculum.test.js'` · Expected: FAIL, modules not found.
- [ ] **Step 4: Add `pdfjs-dist` 6.4.299** (`npm install --save-exact pdfjs-dist@6.4.299` inside the engine container, so the lockfile updates), then implement `lib/sources.js`, `curriculum.js`, the `framework` checks and `practice/framework.md` (the fictional K/I/C framework, every row citing a page of the fixture, `UNVERIFIED`). Check the current `pdfjs-dist` Node usage against its documentation (context7) before writing the PDF reader.
- [ ] **Step 5: Run to verify they pass**, then the whole suite · Expected: all pass.
- [ ] **Step 6: Commit** `git commit -m "Curriculum loader: IB pack, load from a PDF, page or file, verify; safe URL reading"`

---

### Task 5: Admin › Curriculum

**Files:**
- Modify: `engine/gen/server.js`, `engine/gen/public/app.js`
- Test: `engine/gen/test/server.test.js` (additions)

**Interfaces:**
- Consumes: `pack`, `load`, `verify` (Task 4); `kit.program()`, `kit.framework()`, `kit.subjects()`.
- Produces (teacher port; writes are **admin**, reads any signed-in user):
  - `GET /api/curriculum` → `{ program, subjects: [{ subject, status, codes }], packGroups: [] | PACK_GROUPS (only when ib-myp), sources: [file names in 02_sources/ with an allowed extension] }`
  - `POST /api/curriculum/pack {subject, group}` · `POST /api/curriculum/load {subject, from}` · `PUT /api/curriculum/:subject/framework {text}` (keeps the older version; resets the status to `UNVERIFIED` unless the text sets it) · `POST /api/curriculum/:subject/verify {}` (records the signed-in admin's name)
  - `pack` and `load` run through `oneAtATime`. Errors: `Refused` → 409 with its message.
- App: a **Curriculum** section on the Admin page — the program, each subject with its status in words, and per program: IB MYP → "Load the IB pack" (subject name, subject group); any other → "Load from a document or page" (a file from `02_sources/` or a web address) with a link to `tracks/general/FINDING_YOUR_CURRICULUM.md`'s advice in one line, and a line for a school with its own framework: "Write it down in `02_sources/our_framework.md`, then load that file." Each subject's `framework.md` is editable (for pasting strand wording) with Save and **Mark as checked**. Teachers see the list read-only.

- [ ] **Step 1: Write the failing tests** (server.test.js, throwaway kit as in Phase 1): `a teacher can read the curriculum list but not change it` (GET 200; POST pack/load, PUT, verify → 403); `the admin loads, edits and verifies` (A8 `IGCSE` in the temp kit, practice mode: load from a text file → 200 and `UNVERIFIED`; PUT a framework with no TODO → 200; verify → 200 and the response names the admin); `packGroups only for an IB MYP school`.
- [ ] **Step 2: Run to verify they fail.** · Expected: 404s.
- [ ] **Step 3: Implement** the routes and the Admin section.
- [ ] **Step 4: Run to verify they pass**, the whole suite, and check in the browser pane as the admin (load, edit, verify) and as a teacher (read-only), at desktop and 360 px.
- [ ] **Step 5: Commit** `git commit -m "Admin › Curriculum: load a pack or a document, edit, mark as checked"`

---

### Task 6: Level 1 — the loader without the engine

**Files:**
- Create: `04_prompts/curriculum_loader.md`
- Create: `tracks/general/FINDING_YOUR_CURRICULUM.md`
- Modify: `START_HERE.md` (command table), `04_prompts/README.md` (prompt table), `README.md` (one line), `engine/README.md` (files and commands)

**Interfaces:**
- Produces: the prompt `curriculum_loader.md`, used by `curriculum.js load` (Task 4) and by an AI tool at Level 1. It fills `tracks/general/framework_template.md`: every criterion/objective, strand and mark-scale row with its **source page or section**; never invents a row that isn't in the pages given; marks the file `UNVERIFIED`; lists anything unclear under "Questions for the teacher". Curriculum-neutral (Task 3's test covers it).
- `FINDING_YOUR_CURRICULUM.md`: how an AI tool searches for the official source — the program's own publisher first (exam board, ministry, state department), the current edition and year, the subject syllabus or framework itself, never a third-party summary or a sales page; show the person what was found (title, publisher, year, link) and load it only once they confirm; nothing behind a login or paywall; where a document isn't public, the school uploads its own licensed copy to `02_sources/`. **No public source at all** (the school's own framework): the school writes a plain description in `02_sources/our_framework.md` (what each criterion or objective is, its parts, the mark scale) and the loader turns it into the same template, citing that file's sections — the design's third way.
- `START_HERE.md`: `load a curriculum` → IB MYP school: `SETUP.md` Step 5's pack route; any other: `04_prompts/curriculum_loader.md` with `FINDING_YOUR_CURRICULUM.md`.

- [ ] **Step 1: Write the files.** Task 3's `prompts.test.js` must still pass (it now covers `curriculum_loader.md`, and the test's template list includes `tracks/general/FINDING_YOUR_CURRICULUM.md`).
- [ ] **Step 2: Run** the whole suite · Expected: all pass.
- [ ] **Step 3: Commit** `git commit -m "Level 1 loader: the prompt, how to find the official source, and the command"`

---

### Task 7: An IB sample school, and both schools side by side in the practice test

**Files:**
- Create: `examples/sample_ib_school/` (`README.md`, `00_school/*`, `01_curriculum/sciences/{framework,standards,scope_and_sequence,constraints}.md`, `03_resources/*`, `05_checks/checks.md`)
- Create: `engine/gen/practice/ib/outline.md`, `engine/gen/practice/ib/sequence.md`
- Modify: `engine/gen/lib/models.js` (`callPractice` picks `practice/ib/<kind>.md` for an IB MYP school when it exists)
- Modify: `engine/test/practice_test.sh`

**Interfaces:**
- Consumes: everything above.
- The IB sample school: fictional ("Example International School"), A8 `IB MYP`, MYP 2 Sciences, 10 lessons per unit, 70 minutes taught; `framework.md` uses the real Sciences strand codes (A.i–iii, B.i–iv, C.i–v, D.i–iv) with every wording cell reading `Placeholder: the school's licensed MYP Sciences guide wording goes here` and status `VERIFIED` (a sample, said so in its README); `00_school/program.md` = `tracks/ib/program.md`; `05_checks/program_checks.md` = `tracks/ib/checks.md`.
- `practice/ib/outline.md`: names one key concept, one global context, a statement of inquiry and F/C/D questions; codes from the IB sample's framework. `practice/ib/sequence.md`: 10 lessons passing every sequence check against that framework.
- Practice test additions, after the existing run, in the same throwaway copy:
  1. **Isolation, general school (existing Example Academy):** `check.js` on the general outline → `pass  No IB-only terms`; `check.js engine/gen/practice/ib/outline.md --kind outline --subject science` → `FAIL  No IB-only terms`.
  2. **Loader, general school:** copy `engine/gen/test/fixtures/sample_guide.pdf` to `02_sources/`; `curriculum.js load --subject chemistry --from 02_sources/sample_guide.pdf` → `UNVERIFIED`; `curriculum.js pack --subject sciences --group sciences` → `only for an IB MYP school`.
  3. **Swap in the IB sample school** (replace `00_school`, `03_resources`, `05_checks`; add `01_curriculum/sciences`): `curriculum.js load …` → `use the IB pack`; outline for `sciences` → `pass  Names one key concept`, `pass  Names one global context`, `pass  Has a statement of inquiry`; approve; sequence → every check passes; `check.js` of the general practice outline as an IB `outline` → `FAIL  Names one key concept`.
- [ ] **Step 1: Add the practice-test lines first** and run `bash engine/test/practice_test.sh` · Expected: the new lines FAIL (no IB sample school, no IB fixtures), every old line still passes.
- [ ] **Step 2: Create the IB sample school, the two IB fixtures and the `callPractice` change.**
- [ ] **Step 3: Run the practice test** · Expected: `N passed, 0 failed.`
- [ ] **Step 4: Commit** `git commit -m "IB sample school; practice test runs both schools and checks isolation both ways"`

---

### Task 8: Audit, docs, finish

**Files:**
- Modify: `SETUP.md`, `README.md`, `engine/README.md`, `docs/HOW_IT_WORKS.md` (one section on program packs), `BUILD_STATUS.md` (local only)

- [ ] **Step 1: Docs** — say plainly: the program answer decides; IB MYP gets the pack (names and codes, school pastes strand wording); every other school loads its own from an official source; nothing is assessed until a person marks it checked.
- [ ] **Step 2: Run everything**: the unit suite, `python engine/test/test_publish_audit.py`, `bash engine/test/practice_test.sh` · Expected: all pass.
- [ ] **Step 3: Audit** after squashing onto `main` in a scratch worktree: `python engine/test/publish_audit.py . --ref <preview>` · Expected: `NOTHING FOUND`, exit 0. The new PDF fixtures are read (pymupdf available; run without `-I`).
- [ ] **Step 4: Commit** `git commit -m "Phase 2 docs"` — then the final whole-branch review and finishing (squash-merge; push only on Ariel's yes).

---

## Later phases

Unchanged from the Phase 1 plan: 3 classroom library (reuses `lib/sources.js` and `pdfjs-dist`), 4 student feedback, 5 admin and health, 6 planner export and teacher notes, 7 an n8n workflow for every part (including **Load a curriculum**) and the parity test, 8 publish check in every run and the real-model run.

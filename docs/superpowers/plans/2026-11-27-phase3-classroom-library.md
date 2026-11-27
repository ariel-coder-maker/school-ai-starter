# Phase 3: Classroom library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A school's licensed sources become a searchable classroom library, and every generated unit, lesson, worksheet and slide deck quotes only passages the library gave it, citing file and page. It works the same way from the command line, the teacher page, n8n and, without the engine, an AI tool.

**Architecture:** Sources stay files in `02_sources/` (never published). `lib/library.js` reads each file through `lib/sources.js` (PDF, Word, text, web page saved as a file) page by page, splits pages into passages, and stores them in Postgres with full-text search. When the school sets an embedding model, meaning-based search is added and the two rankings are fused. `step.js` searches the library for the unit's topic and hands the passages to the model; a new automatic check fails any citation the library didn't supply. `library.js` (command), `/api/library/*` (teacher page and n8n) and `04_prompts/library.md` (Level 1) are the three ways in. The logic lives once, in the engine.

**Tech Stack:** Node 22 (built-in `zlib` for Word files), PostgreSQL 16 full-text search, pdfjs-dist 6.4.299 (already present), n8n 2.28.6 form workflows.

**Spec:** `docs/design/2026-11-08-universal-kit-v1.md`: §5 part 7, §5.1, and the parity rule in §4.

## Global Constraints

- Node 22, PostgreSQL 16, n8n 2.28.6 pinned. **No new npm dependency.** Word files are read with Node's `zlib`. pgvector is optional per the spec and is not used: embeddings are stored as `real[]` and compared in JavaScript.
- "Search works with no extra key (Postgres full-text search). If the school has an embedding-capable key, meaning-based search is used as well." (§5.1)
- "Generation steps search the library for the lesson's topic and may quote only what they found, citing file and page." (§5.1)
- "Copyright: the upload page and docs say *only sources you're licensed to use*." (§5.1)
- PDF, Word and plain text in v1 (§5.1). Accepted file types: `.pdf .docx .txt .md .html .htm`. The 15 MB limit of `lib/sources.js` (`MAX_BYTES`) applies to every source.
- Every part is a command, an API endpoint, a teacher page, an n8n workflow, a prompt in `04_prompts/` and a command in `START_HERE.md` (§4). No n8n Code node re-implements engine logic, and no workflow file stores a credential (§5.4).
- `02_sources/` is never published. The sample school's sources are fictional and written for the kit.
- Everything works in practice mode with no key. Embeddings are off unless configured.
- Plain language and US spelling in every page, message and document.
- Before any push: the practice test is green and `python engine/test/publish_audit.py . --ref main` exits 0; Ariel says yes to each push. Commits end with the `Co-Authored-By` trailer and use the repo's no-reply identity.
- Tests run in the dev engine: `docker compose -f engine/docker-compose.yml -p kit_dev exec -T engine node --test test/<file>`. Stop `kit_dev` before `bash engine/test/practice_test.sh`: they use the same port.

## Review Focus

1. **A file that isn't what its name says** (a `.pdf` that is a Word file, a corrupt or password-protected PDF, a `.docx` that isn't a zip, or a zip that inflates to hundreds of MB) must stop with a plain message, leaving nothing half-added to the library. Pinned in Task 1 (`a Word file that isn't one is refused`, `a Word file that inflates past the limit is refused`) and Task 2 (`a failed add leaves the library as it was`).
2. **The same file added again after it changed**, or removed, must leave no stale passages, and a lesson can no longer cite a removed file. Pinned in Task 2 (`adding a changed file replaces its passages`, `removing a file removes its passages`).
3. **Upload names and subjects from outside** (`../../00_school/x.md`, an absolute path, a name with spaces or accents, an unknown subject, a `.exe`) must either land in `02_sources/<subject>/` under a safe name or be refused. Pinned in Task 5 (`an upload stays inside 02_sources/<subject>/`).
4. **Search words people actually type**: an empty query, only punctuation, quotes or a minus sign, 2,000 characters, or a language without spaces. None of these may return a 500; an empty result says so. Pinned in Task 2 (`search never fails on what people type`).
5. **A teacher removing someone else's source, or n8n removing anything**, must be refused. Pinned in Task 5 (`only the admin or the person who added a source can remove it`).

---

### Task 1: Reading Word files, and reading for the library

**Files:**
- Create: `engine/gen/lib/docx.js`
- Modify: `engine/gen/lib/sources.js`
- Create: `engine/gen/test/fixtures/make_docx.js`, `engine/gen/test/fixtures/sample_notes.docx`
- Test: `engine/gen/test/docx.test.js`, `engine/gen/test/sources.test.js`

**Interfaces:**
- Consumes: `Refused` from `step.js`; `readSource`, `MAX_BYTES` from Phase 2.
- Produces:
  - `readDocx(buf: Buffer) -> { pages: [{ n: number, text: string }], paged: boolean }`. `paged` is true when the file holds page breaks (`<w:br w:type="page"/>` or `<w:lastRenderedPageBreak/>`). Otherwise the text comes back as page-sized parts.
  - `readSource(from, { localOnly = false } = {})` now accepts `.docx` and returns `{ origin, kind: 'pdf'|'docx'|'html'|'text', paged: boolean, pages }`. `paged` is true for PDFs, as `readDocx` says for Word, and false for text and HTML. With `localOnly`, a web address is refused with `/only files in 02_sources/`.

- [ ] **Step 1: Make the fixture.** `make_docx.js` uses the `docx` package (already a dependency) to write `sample_notes.docx`. It has 3 pages separated by page breaks, all fictional: page 1 "Pushes and pulls", page 2 "Balanced forces" (it must contain the phrase "balanced forces cancel out"), page 3 "Friction". Run `docker compose … exec -T engine node test/fixtures/make_docx.js`. Expected: the file is under 20 KB.
- [ ] **Step 2: Write the failing tests** in `docx.test.js`:
  - `reads a Word file page by page`: `readDocx(fixture)` gives `paged: true`, `pages.map(p => p.n)` equals `[1,2,3]`, and `pages[1].text` matches `/balanced forces cancel out/`.
  - `a Word file without page breaks comes back in parts`: a docx built in the test with one long paragraph (20,000 characters) gives `paged: false`, more than one page, and every page ≤ 8000 characters.
  - `a Word file that isn't one is refused`: random bytes, a zip without `word/document.xml`, and an empty buffer are each rejected with `/isn't a Word file/`.
  - `a Word file that inflates past the limit is refused`: a zip whose `word/document.xml` inflates to more than 50 MB (built in the test with `zlib.deflateRawSync(Buffer.alloc(60e6, 32))`) is rejected with `/too large/`, and the inflate is capped rather than run to completion.

  Add to `sources.test.js`:
  - `readSource reads a Word file in 02_sources`: `kind: 'docx'`, `paged: true`.
  - `localOnly refuses web addresses`: `readSource('https://example.org/x.pdf', { localOnly: true })` is rejected with `/only files in 02_sources/` before any request.
  - Every existing result also carries `paged`: PDF true, `.md` false.
- [ ] **Step 3: Run to verify they fail.** `…exec -T engine node --test test/docx.test.js test/sources.test.js`. Expected: FAIL, `Cannot find module '../lib/docx.js'`.
- [ ] **Step 4: Implement `readDocx`.** Write a minimal zip reader:
  - find the end-of-central-directory record (`0x06054b50`) in the last 65,557 bytes;
  - walk the central directory to `word/document.xml`;
  - read its local header;
  - for method 0 take the bytes; for method 8 use `zlib.inflateRawSync(data, { maxOutputLength: 50 * 1024 * 1024 })` and turn its range error into `Refused('…too large…')`;
  - refuse anything else.

  From the XML:
  - each `<w:p>` is a paragraph;
  - text comes from `<w:t>` (decode `&amp; &lt; &gt; &quot; &apos;` and numeric entities);
  - `<w:tab/>` becomes a tab;
  - a page-break marker starts a new page.

  With no markers, cut the text into parts with the same 8,000-character paragraph rule as `textPages` in `sources.js`, exported from there as `textPages`. Fewer than 20 non-space characters in all → `Refused('This Word file has no readable text.')`. Wire `.docx` and `localOnly` into `readSource`.
- [ ] **Step 5: Run to verify they pass**, then the whole suite. Expected: all pass.
- [ ] **Step 6: Commit** `git commit -m "Sources: read Word files page by page, and say whether a source has real page numbers"`

---

### Task 2: The library: add, search, list, remove, reindex

**Files:**
- Create: `engine/gen/lib/library.js`
- Modify: `engine/gen/lib/db.js` (schema)
- Test: `engine/gen/test/library.test.js`

**Interfaces:**
- Consumes: `readSource(from, { localOnly: true })`, `textPages` (Task 1); `kit.subjects()`, `kit.abs`, `kit.read`; `DB.db()`.
- Produces (`lib/library.js`):
  - `passagesOf(pages, paged) -> [{ page: number|null, part: number|null, label: string, text: string }]`. Passages are at most 1,200 characters, split at paragraph breaks, and never across a page. `label` is `p. N` when paged, `part N` otherwise.
  - `add({ path, subject, grades, by, byId }) -> { id, path, pages, passages, meaning: 'on'|'off'|string }`. `path` is relative to the kit and inside `02_sources/`. `subject` is `''` or a folder in `01_curriculum/`. `grades` is a string array (may be empty). `meaning` is `'off'` in this task.
  - `list({ subject } = {}) -> [{ id, path, title, subject, grades, pages, passages, addedBy, addedById, addedAt }]`
  - `search(q, { subject, grade, limit = 5 } = {}) -> { results: [{ id, path, label, page, part, text, score }], note: string }`. A file with no subject or no grades matches every subject or grade filter. `limit` is capped at 20.
  - `remove({ id }) -> { removed: path }`. The file moves to `02_sources/.removed/<timestamp>-<name>`, so it can be recovered and `reindex` won't add it back.
  - `reindex({ by }) -> { added, updated, removed, unchanged, failed: [{ path, why }] }`. It walks `02_sources/` (skipping `.removed/` and `README.md`). New files get the first folder name as their subject when that is a kit subject. Changed files (new SHA-256) are re-read. Rows whose file is gone are deleted.
  - `label` and `path` together are the citation: `[<path without 02_sources/>, <label>]`, for example `[science/forces_reader.pdf, p. 2]`.
- Tables (in `SCHEMA`):
  - `library_files (id serial pk, path text unique not null, sha256 text not null, subject text not null default '', grades text[] not null default '{}', title text, pages int, paged boolean, added_by text, added_by_id int, added_at timestamptz default now())`
  - `library_passages (id serial pk, file_id int not null references library_files(id) on delete cascade, page int, part int, label text not null, text text not null, tsv tsvector generated always as (to_tsvector('english', text) || to_tsvector('simple', text)) stored, embedding real[])`
  - a GIN index on `tsv` and an index on `file_id`.

- [ ] **Step 1: Write the failing tests** in `library.test.js`. Use a temp `KIT_DIR` with `01_curriculum/science/`, `02_sources/science/` holding `sample_guide.pdf` and `sample_notes.docx` (Task 1), the real database, and a per-run path prefix so the test removes its own rows afterward:
  - `passages stay on their page and under 1,200 characters`
  - `adding a PDF makes passages with page numbers`: `add` of `02_sources/science/sample_guide.pdf` gives `pages: 3`, and `search('assessment objectives', { subject: 'science' })` has a first result with `label: 'p. 2'`.
  - `a Word file is cited by page`: searching "balanced forces cancel out" gives `label: 'p. 2'` for `sample_notes.docx`.
  - `adding a changed file replaces its passages`: overwrite a `.md` source, add it again, and search for the old wording returns no result from it.
  - `a failed add leaves the library as it was`: add a `.pdf` whose bytes are random. It is refused, and `list()` is unchanged.
  - `removing a file removes its passages`: after `remove`, search returns nothing from it, the file sits in `02_sources/.removed/`, and `reindex` doesn't bring it back.
  - `search filters by subject and grade, and untagged sources match both`
  - `search never fails on what people type`: `''` and `'   '` are refused with `/Type some words/`. `'!!!'`, `'"forces" -friction'`, `'a'.repeat(2000)`, `'力と運動'` and `'or and the'` each resolve to `{ results: [...], note }` without throwing. An empty result has a `note` matching `/Nothing in the library matches/`.
  - `reindex adds new files, re-reads changed ones and drops missing ones`: check the counts.
  - `only 02_sources files can be added`: `00_school/x.md`, `../x.md`, `https://example.org/a.pdf` and `02_sources/.removed/…` are each refused.
- [ ] **Step 2: Run to verify they fail.** Expected: FAIL, `Cannot find module '../lib/library.js'`.
- [ ] **Step 3: Implement.**
  - Each add or remove runs in one transaction (`BEGIN … COMMIT`, `ROLLBACK` on error). The file is read and split *before* the transaction opens.
  - Search uses `websearch_to_tsquery('english', $1) || websearch_to_tsquery('simple', $1)` with `ts_rank_cd`. Cut the query to 500 characters first. When `querytree` of the combined query is `'T'` or empty (only stop words or punctuation), return no results and `note: 'Nothing in the library matches those words.'` without querying.
  - `title` is the file name without its extension.
- [ ] **Step 4: Run to verify they pass**, then the whole suite. Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Classroom library: sources read into passages with their page, searchable with no extra key"`

---

### Task 3: Meaning-based search, when the school has an embedding model

**Files:**
- Modify: `engine/gen/lib/models.js`, `engine/config/model_chain.json`, `engine/PROVIDERS.md`
- Modify: `engine/gen/lib/library.js`
- Test: `engine/gen/test/embeddings.test.js`

**Interfaces:**
- Consumes: `library.add`, `library.search` (Task 2); `DB.logCall`.
- Produces:
  - A new provider `local: { label: 'A model on your own computer or network', keyEnv: null, urlEnv: 'LOCAL_AI_URL', wire: 'openai' }`. Its chat URL is `${LOCAL_AI_URL}/chat/completions` and its embeddings URL is `${LOCAL_AI_URL}/embeddings`. `chain()` marks a step unusable when the provider's `urlEnv` is empty: `set LOCAL_AI_URL in engine/.env`. Phase 4 uses it for student work.
  - `embedUrl` on `openai`, `gemini`, `dashscope`, `openrouter` and `local`.
  - `models.embedding() -> { provider, model, usable: boolean, why: string, price }` read from a new `model_chain.json` block `"embeddings": { "provider": "", "model": "", "price_per_m": { "in": null } }`. Empty means off.
  - `models.embed(texts: string[], { target }) -> Promise<{ vectors: number[][], model, cost }>`. It sends batches of 64 and logs each call to `ai_calls` with `kind: 'embed'`.
  - `library.add` stores `embedding` for each passage when `embedding().usable`, and reports `meaning: 'on'`. If embedding fails, the keyword index is still saved and `meaning` is `'failed: <reason>'`.
  - `library.search` fuses keyword and meaning rankings (reciprocal rank fusion, k = 60, the top 50 of each) when the query can be embedded and the subject's passages have embeddings. Otherwise it is keyword only. Never in practice mode.

- [ ] **Step 1: Check the endpoints.** Use context7 or the providers' own docs to confirm the OpenAI-compatible `/embeddings` paths and a current embedding model name for Gemini, OpenAI and DashScope. Write them, with prices from each provider's page, into `PROVIDERS.md`. Leave a price `null` when it can't be confirmed; the engine already logs "price unknown". Ship the config block **empty** (embeddings off).
- [ ] **Step 2: Write the failing tests** in `embeddings.test.js`. Start a local HTTP server on 127.0.0.1 that answers `POST /v1/embeddings` with deterministic vectors (a 32-number bag of hashed words, normalized), and point `LOCAL_AI_URL` at it with a temp `model_chain.json` whose `embeddings` names `local`. The test sets `process.env.ENGINE_PRACTICE = ''` before requiring anything, because the dev engine runs with `ENGINE_PRACTICE=1`. A separate case confirms that with `ENGINE_PRACTICE=1`, `embedding().usable` is false.
  - `embeddings are off unless configured`: with the block empty, `embedding().usable` is false and `add(...).meaning` is `'off'`.
  - `added passages get vectors, and the calls are logged`: `meaning: 'on'`, an `ai_calls` row with `kind = 'embed'`, and batches of 64 or fewer (the server records each batch size).
  - `meaning search finds a passage that shares no words with the query`: a passage "Friction slows a sliding box" and the query "rubbing makes things stop". The fake embedder maps both "rubbing" and "friction" to one bucket, so keyword search alone returns nothing and fused search returns it.
  - `a failing embedder still leaves a keyword index`: the server answers 500, the add succeeds with `meaning` matching `/^failed:/`, and keyword search still finds the passage.
  - `the local provider needs its address`: with `LOCAL_AI_URL` empty, `chain()` gives a `local` step `usable: false` with `why` matching `/LOCAL_AI_URL/`.
- [ ] **Step 3: Run to verify they fail.**
- [ ] **Step 4: Implement** as the Interfaces block says. Use cosine similarity in JavaScript over the subject's (or, with no subject, all) passages that have vectors.
- [ ] **Step 5: Run to verify they pass**, then the whole suite.
- [ ] **Step 6: Commit** `git commit -m "Library: meaning-based search when the school sets an embedding model; a local-model provider"`

---

### Task 4: Generation quotes only what the library gave it

**Files:**
- Modify: `engine/gen/step.js`, `engine/gen/lib/checks.js`, `engine/gen/check.js`
- Modify: `04_prompts/unit.md`, `lesson.md`, `worksheet.md`, `slides.md`; `START_HERE.md` (Rules that always apply, rule 2)
- Create: `examples/sample_school/02_sources/science/forces_reader.pdf` (fictional, 3 pages), made by `engine/gen/test/fixtures/make_fixtures.py`
- Modify: `engine/gen/practice/lesson.md` (cites the reader)
- Test: `engine/gen/test/citations.test.js`

**Interfaces:**
- Consumes: `library.search` (Tasks 2–3).
- Produces:
  - `step.js` exports `LIBRARY_KINDS = ['outline', 'sequence', 'assessment', 'lesson', 'worksheet', 'slides']` and `libraryContext({ subject, grade, topic }) -> Promise<{ text: string, given: [{ cite: string }] }>`. It searches the topic with `limit: 6`. `cite` is the citation key `<path without 02_sources/>, <label>`. `text` is a `# From the library (02_sources/)` section with each passage under its citation. With nothing found it says `The library has nothing on this topic. Quote no source.`
  - `build()` adds that section to the user message for `LIBRARY_KINDS` and sets `ctx.library = given`.
  - `checks.citations(md) -> string[]`, citation keys in order of appearance, matched by `/\[([^\[\]\n]+?\.(?:pdf|docx|md|txt|html?)),\s*(p\.\s*\d+|part\s+\d+)\]/gi` and normalized to `<file>, p. N` or `<file>, part N`.
  - A check named `'Quotes only sources the library gave it'` on every kind when `ctx.library` is an array. It fails, naming each citation not in `ctx.library`. It is omitted when `ctx.library` is null: `check.js` run alone sets it null, because it can't know what a run was given.

- [ ] **Step 1: Make the practice source.** Add `forces_reader.pdf` to `make_fixtures.py`: 3 fictional pages on forces, with page 2 explaining balanced forces with a river ferry. Write it to `examples/sample_school/02_sources/science/`. In `practice/lesson.md`, make row 3's teacher column cite `[science/forces_reader.pdf, p. 2]`.
- [ ] **Step 2: Write the failing tests** in `citations.test.js`:
  - `citations are read in order and normalized`: `'see [science/a.pdf, p. 2] and [science/b.docx, part 1]; not [Figure 2]'` gives `['science/a.pdf, p. 2', 'science/b.docx, part 1']`.
  - `a citation the library gave passes`, `a file it wasn't given fails`, `the right file on the wrong page fails`: run `checks.automatic('lesson', md, { …, library: [{ cite: 'science/a.pdf, p. 2' }] })` and find the check by name.
  - `with nothing given, any citation fails`: `library: []`.
  - `run alone, the check is left out`: `library: null` means there is no check with that name.
  - `every practice fixture passes with what the practice test gives it`: each `practice/*.md` passes with `library: []`, except `lesson.md`, which passes with `[{ cite: 'science/forces_reader.pdf, p. 2' }]`.
  - `libraryContext gives the passages and their citations`: in a temp kit with `forces_reader.pdf` added under `science`, `libraryContext({ subject: 'science', grade: 'Grade 7', topic: 'Forces' })` gives a `text` containing `[science/forces_reader.pdf, p. 2]` and a `given` that includes that key. A subject with no sources gives the "nothing on this topic" line and `given: []`.
- [ ] **Step 3: Run to verify they fail.**
- [ ] **Step 4: Implement.**
  - Each of the four prompts gets one rule in its writing section: "Quote or take facts only from the passages under 'From the library', and cite each as `[file, p. N]` (or `[file, part N]`) exactly as given. With no passages, quote no source."
  - START_HERE rule 2 gets one sentence: textbook content comes only from `02_sources/`, cited by file and page.
  - The `prompts.test.js` neutrality test must still pass.
- [ ] **Step 5: Run to verify they pass**, then the whole suite.
- [ ] **Step 6: Commit** `git commit -m "Generation searches the library for the topic and may cite only what it was given; a check enforces it"`

---

### Task 5: The command and the API

**Files:**
- Create: `engine/gen/library.js` (CLI)
- Modify: `engine/gen/server.js`
- Test: `engine/gen/test/server.test.js`

**Interfaces:**
- Consumes: `lib/library.js` (Tasks 2–3).
- Produces:
  - CLI:
    - `node library.js add <02_sources/…> --subject s --grades "Grade 7, Grade 8"`
    - `node library.js search "<words>" [--subject s] [--grade g] [--limit n] [--json]`
    - `node library.js list [--subject s] [--json]`
    - `node library.js remove <id>`
    - `node library.js reindex`

    `--json` prints exactly the object the API returns, for parity.
  - `lib/library.js` gains `saveUpload({ subject, name, data, grades, by, byId }) -> add result`:
    - `data` is base64;
    - the name is reduced to its base name and transliterated to `[A-Za-z0-9._-]` (spaces become `_`);
    - the extension must be one of the accepted types;
    - the subject must be `''` or a kit subject;
    - the file goes to `02_sources/<subject or "general">/<name>`;
    - the same content already there is just re-added;
    - different content under that name → `Refused('A different file called <name> is already in the library. Rename yours, or remove the old one first.')`;
    - decoded data over `MAX_BYTES` → refused.
  - Routes. Every route except DELETE and reindex is also `internal: true`:
    - `GET /api/library?subject=`: list.
    - `GET /api/library/search?q=&subject=&grade=&limit=`: search.
    - `POST /api/library/upload {subject, name, data, grades}`: `maxBody: 21e6`. On the internal port the body's `by` names who sent it, defaulting to `n8n`.
    - `POST /api/library/add {path, subject, grades}`: a file already in `02_sources/`.
    - `POST /api/library/reindex`: admin only, and internal.
    - `DELETE /api/library/:id`: signed in, not internal. Allowed for an admin or the user whose id is `added_by_id`; anyone else gets 403 `Only the admin or the person who added it can remove it.`
  - `readBody(req, max)` takes the route's `maxBody` (default `1e6`). A body over the limit gets a plain 413, not a dropped connection.

- [ ] **Step 1: Write the failing tests** in `server.test.js`, reusing its throwaway kit and accounts:
  - `a teacher uploads, lists and searches the library`: upload `sample_notes.docx` as base64 for `science`, then list shows it, then search "balanced forces cancel out" gives `p. 2`.
  - `an upload stays inside 02_sources/<subject>/`:
    - name `../../00_school/x.md` → saved as `02_sources/science/x.md`;
    - `C:\\temp\\y.txt` → `y.txt`;
    - `Notes été 1.md` → `Notes_ete_1.md`;
    - `virus.exe` → 409;
    - subject `../00_school` → 409;
    - nothing is written outside `02_sources/`.
  - `a body over the limit is refused plainly`: a 1.1 MB JSON `POST /api/classes` gets 413, and a 16 MB file to the upload route gets 409 `/15 MB/`.
  - `only the admin or the person who added a source can remove it`: another teacher gets 403; the adder gets 200; the internal port's DELETE gets 404.
  - `n8n can upload and search on the internal port`: upload with `by: "n8n form"` gives a list row with `addedBy` equal to `n8n form`.
  - `the command and the API give the same search`: `node library.js search "balanced" --subject science --json` (run with `child_process.execFileSync` and the test's `KIT_DIR`) deep-equals the API's `GET /api/library/search` body.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement** the CLI, the routes, `saveUpload` and `readBody`'s limit. Don't put library work behind the engine-wide `oneAtATime` lock; transactions keep it consistent.
- [ ] **Step 4: Run to verify they pass**, then the whole suite.
- [ ] **Step 5: Commit** `git commit -m "Library command and API: upload, add, list, search, remove, reindex; the same answer from both"`

---

### Task 6: The Library page

**Files:**
- Modify: `engine/gen/public/app.js`, `engine/gen/public/style.css`, `engine/gen/public/index.html` (only if needed)

**Interfaces:**
- Consumes: the routes from Task 5.
- Produces: `#/library` in everyone's menu ("Library"). It has:
  - **Add a source**: a file input (accepting the six types), subject (a dropdown of the school's subjects, plus "No subject"), and grades (free text, comma-separated). Above it, one line: "Only add sources your school is licensed to use. They stay on your school's computer and are never published."
  - **Search**: words, subject and grade, with results showing the passage, `file · p. N` and the file's title.
  - **The sources**: a table (title, subject, grades, pages, added by, date) with **Remove** shown only to the admin or the adder, after a confirm.

  Everything goes through `esc()`, and no inline script (the CSP forbids it).

- [ ] **Step 1: Build the page.** Read the file with `FileReader.readAsDataURL` and send the part after the comma as `data`. Show the API's own error message on failure. Disable the button while uploading and say "Reading the file…".
- [ ] **Step 2: Verify in the browser** with the dev engine in practice mode: `preview_start`, sign in as the admin, then:
  - upload `sample_notes.docx`;
  - search "balanced forces";
  - confirm the result shows `sample_notes.docx · p. 2`;
  - sign in as a teacher and confirm Remove is hidden on the admin's source;
  - check the page at 360 px wide (no sideways scroll);
  - confirm no console errors.

  Take a screenshot of the search result.
- [ ] **Step 3: Run the whole suite** (it must stay green), then **commit** `git commit -m "Library page: add a source, search it, see where each passage comes from"`

---

### Task 7: Level 1, n8n, docs, and the practice test

**Files:**
- Create: `04_prompts/library.md`, `engine/workflows/library_add.json`, `engine/workflows/library_search.json`, `engine/gen/test/workflows.test.js`
- Modify:
  - `START_HERE.md`, `04_prompts/README.md`, `02_sources/README.md`;
  - `engine/README.md`, `docs/HOW_IT_WORKS.md`, `examples/sample_school/README.md`;
  - `engine/test/practice_test.sh`.

**Interfaces:**
- Consumes: everything above; the `ROUTES` export of `server.js`.
- Produces:
  - `START_HERE.md` commands: `add to the library` and `search the library <words>`, both → `04_prompts/library.md`.
  - `04_prompts/library.md`, for an AI tool with no engine:
    - to add, put the file in `02_sources/<subject>/`;
    - to search, open the files in `02_sources/` and show each passage found with its file and page;
    - when making anything, quote only passages it has shown and cite them `[file, p. N]`;
    - never search the web for textbook content or copy from a source the school didn't put there.

    It is curriculum-neutral: the `prompts.test.js` neutrality test covers it.
  - Workflows. Each one uses only the form trigger, extract-from-file, HTTP request and form nodes (no Code node, no credentials):
    - `library_add.json`, id `LibraryAddForm01`, form path `add-to-library`, fields: Source file (file), Subject, Grades, Your name. Extract From File → base64, then `POST http://engine:3001/api/library/upload`, then a result page.
    - `library_search.json`, id `LibrarySearchForm01`, form path `search-library`, fields: Words, Subject, Grade. `GET http://engine:3001/api/library/search`, then a result page listing each passage with its file and page.
  - `workflows.test.js`, for every `engine/workflows/*.json`:
    - it parses;
    - it has an `id`;
    - no node has a `credentials` key;
    - no node is `n8n-nodes-base.code`;
    - every `httpRequest` node's URL starts with `http://engine:3001/`, and its method and path match a route in `ROUTES` with `internal: true`.

- [ ] **Step 1: Check the n8n node names.** Use context7 or the n8n docs for 2.28.6 to confirm the Extract From File node's type and its "move file to base64 string" operation name, and the form trigger's file field. Then write the two workflows.
- [ ] **Step 2: Write `workflows.test.js` and run it.** Expected: it passes for `teacher_form.json` and both new workflows. Make it fail first by pointing one URL at `/api/nope`, then put the URL back.
- [ ] **Step 3: Write the docs:**
  - `02_sources/README.md`: what the library does, the licensed-sources line, and that files there are never published.
  - `engine/README.md`: the `library.js` commands and the two workflows.
  - `docs/HOW_IT_WORKS.md`: a short "Classroom library" section saying search works with no key, meaning-based search is optional, and every quote cites file and page.
  - `examples/sample_school/README.md`: copy `02_sources/` too, and run `node library.js reindex`.
  - `PROVIDERS.md`: embeddings and `LOCAL_AI_URL`, already written in Task 3.
- [ ] **Step 4: Extend `practice_test.sh`** with a "The classroom library" section:
  - copy the sample school's `02_sources/` into the test kit, then `node library.js reindex` gives `added 1`, **before** the lesson steps;
  - searching "ferry" (`--subject science`) finds `forces_reader.pdf · p. 2`;
  - the lesson step passes `Quotes only sources the library gave it`;
  - a copy of the lesson edited to cite `[science/nope.pdf, p. 1]` fails the check: `node -e` runs `checks.automatic('lesson', …, { library: [{ cite: 'science/forces_reader.pdf, p. 2' }] })` on it and prints `FAIL  Quotes only sources the library gave it`;
  - n8n imports and publishes both workflows;
  - the add form uploads `sample_notes.docx` (`curl -F 'field-0=@…'`), and `library_files` gains a row with `added_by` set to the form's name;
  - the search form's result page shows `p. 2`;
  - the command's `--json` search equals the API's search through the internal port.
- [ ] **Step 5: Run everything.** The whole suite; then stop `kit_dev`, run `bash engine/test/practice_test.sh`, then `python engine/test/test_publish_audit.py`, then `python engine/test/publish_audit.py . --ref phase3-library`. Expected: all pass, and the audit says NOTHING FOUND. In particular, the fictional PDFs and docx contain no private terms.
- [ ] **Step 6: Commit** `git commit -m "Library at Level 1 and in n8n: the prompt, two forms, docs, and the practice test"`

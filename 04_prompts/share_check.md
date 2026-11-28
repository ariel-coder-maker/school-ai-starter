# Check before sharing

**Typed:** `check before sharing` · **Needs:** nothing · **Saves:** nothing; it changes no file

Before the folder (or a copy of it) goes to anyone, look for what must never
leave the school, and for what is fine inside the school but not outside it.

## The quick way

If Node is installed, or the engine is running, run the check and show its
report as it is:

- with Node: `node engine/gen/share_check.js` (or `node engine/gen/share_check.js <folder>` for a copy)
- with the engine: `docker compose -f engine/docker-compose.yml exec engine node share_check.js`

## Without Node: look yourself

Go through every file and folder. **Never write the text you find into your
answer:** say only the file and the kind of thing, so the report itself is
safe to share.

**Never share these** (the check fails):

- a key or token: `engine/.env`, or anything that looks like `sk-…`, `AIza…`,
  `nvapi-…`, a `PASSWORD=` or `API_KEY=` line with a value
- anything in `07_student_work/` (student work)
- anything in `02_sources/` except its README (the school's licensed sources)
- `engine/backups/`, `engine/postgres_data/`, `engine/n8n_data/`, `engine/data/`
- email addresses, paths with someone's computer name (`C:\Users\<name>`,
  `/Users/<name>/`), private network addresses (`10.…`, `192.168.…`)
- anything that looks like a student record (a birth date or an ID number
  beside a student, a parent's contact details, a mark book)

**Only inside your school:**

- the school's name and town, from A7 in `00_school/school_profile.md` (if A7
  is TODO, say they weren't looked for)
- the names of people who approved work ("Approved by …")
- any word listed in `00_school/private_words.md`

**Check these yourself:** PDFs, and any file you can't read. A file you
couldn't open is never "clean".

A `.git` folder holds every earlier version of every file: say so, and suggest
sharing a copy without it.

## Report

```
Never share these:      <kind>: <file>, … (or "none")
Only inside your school: <kind>: <file>, … (or "none")
Check these yourself:    <file>, … (or "none")

<one line: "Don't share yet: …", "Safe to share inside your school. …", or "Nothing found: safe to share.">
```

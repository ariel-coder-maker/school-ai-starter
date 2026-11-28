# How it works

## The idea in one paragraph

A chatbot only knows what you type into it, so to get a usable lesson you
end up pasting your calendar, criteria, period length and house rules into
every prompt. Then it still gets something wrong. This kit stores all of that
**once**, in files, and makes the AI read them before it writes anything. Your
request can then be one line, and the output fits your school. The AI also
works **in steps you approve**, and **checks its own work against your rules**
before you see it.

## The five layers

```
 1 SCHOOL      00_school/        calendar, unit shape, assessment, policies, style
 2 CURRICULUM  01_curriculum/    criteria, standards, scope and sequence (per subject)
               02_sources/       textbooks and resources you're licensed to use
 3 RESOURCES   03_resources/     rooms, equipment, materials, class sizes
        │
        ▼  read by
 4 GENERATE    04_prompts/       unit → lessons → materials, one step at a time
        │
        ▼  checked by
 5 CHECK       05_checks/        the rules every output must pass
        │
        ▼  approved by a person, then saved to
               06_outputs/<teacher>/
```

**Layers 1–3 are what you know.** They change rarely: the school layer once a
year, the curriculum when a department reworks it, and resources when you buy
something.

**Layers 4–5 are how the AI works.** The prompts say how each thing is made,
and the checks say what "right" means at your school.

## Why steps

A unit is made as **outline → lessons → assessment**, and you approve each
before the next is made. Rejecting an outline takes a minute. Rejecting a
finished 20-lesson unit costs the whole unit. An approval belongs to the
version you approved: if you change the outline later, the lessons built on
it are marked out of date instead of quietly kept.

## Why checks

Every time the AI gets something wrong in a way a rule could catch, the rule
goes into `05_checks/checks.md`. From then on, every output is tested against
it before you see it. The starter list in `05_checks/starter_checks.md` holds
about twenty rules learned from a year of real use. Your list will grow.

The single most useful check: **if you can't state the rule in one sentence,
the AI can't meet it either.**

## What the AI is never allowed to make up

Criteria, strands, standard codes, textbook content and equipment come only
from your files. Anything the AI drafts from a document you gave it is marked
`UNVERIFIED` until a person reads it back. Nothing is assessed against an
unverified framework.

## Program packs: what your program answer decides

One answer in setup (A8, "program") is the only switch.

- **IB MYP school:** setup loads the IB pack. It gives you the program's own
  requirements (key concepts, global contexts, the statement of inquiry, the
  planner fields) and the criteria names and codes from the IB's public
  subject briefs. The strand wording comes from your school's own licensed
  guide: you paste it in, then mark it checked.
- **Any other school:** you load your own curriculum from the official
  document or web page for your program (or from a plain description of your
  own framework). The loader reads it and fills in the framework with a
  source page on every row. It never invents a row.
- **Either way, nothing is assessed until a person has checked it.** A framework
  starts `UNVERIFIED`, and loading again sets it back.
- **IB wording stays out of other schools.** Every prompt the engine sends is
  neutral, and a check fails any IB-only term in a non-IB school's work unless
  that school wrote the term in its own files.

## Admin and health

The Admin page says, in plain sentences, what needs attention: no AI model
ready, spend near the monthly limit, a framework nobody has checked, no recent
backup, student work past its retention period. It checks each key and model
name with the providers (free, and never showing a key), writes a weekly
status and spend report, backs up the database, and manages people: roles,
re-enabling, and one-use password reset links. The school always keeps one
admin who can sign in. Three n8n jobs run on their own: the Monday report, the
nightly backup, and clearing expired student work.

## Teacher notes, set-up sheets and the planner

From an approved lesson, the kit makes **teacher notes** (what to prepare,
what to say and watch for in each section, with the lesson's own timings, and
what to cut if time runs short) and, when the lesson has a practical, a
**set-up sheet** for whoever gets the room ready: every material with its
quantity and where it comes from (`03_resources/`, or marked ORDER), the
stations, set-up and clean-up, safety and first aid, and when to prepare it.

**Export to planner** puts an approved unit outline or lesson into exactly the
fields your planner asks for (B6 in `00_school/assessment.md`), in that order,
to copy one by one or download as a spreadsheet. It copies the approved words
and never fills a missing field from another one: a missing field is named.

## Feedback on student work

Off until the school turns it on, in `00_school/student_work.md`, after it has
written down its policy on student data and AI. There the school also lists the
only AI providers that may see student work (a model on the school's own
computer is the safest), and how many days work is kept (30 to start).

Students are codes, like `7B-04`, never names: a "Name:" line is removed, and a
line that looks like a name is flagged for the teacher. For each criterion of
the task's approved rubric, the AI drafts what was done well, the level it
fits, and one next step, never taking marks off for something the task didn't
ask. Each teacher sees only the work they submitted. The teacher reads and
approves every piece before it is exported, and the work is deleted when the
school's retention period ends. If every allowed provider fails, no other
provider is tried.

## The classroom library

The sources your school is licensed to use, in `02_sources/`, become a library
teachers can search: each file is read page by page into short passages. Search
works with no extra key. If you name an embedding model, it also finds passages
by meaning ("rubbing" finds "friction").

When the engine makes a unit, lesson, worksheet or slides, it searches the
library for the topic and gives the AI the passages it found. The AI may quote
only those, and must cite each one by file and page, like
`[science/reader.pdf, p. 2]`, so you can check it. A check fails any citation
the library didn't give it. With nothing found, the AI quotes no source.

## Before you share anything

Type `check before sharing` (or run `node engine/gen/share_check.js`) before
the folder, or a copy of it, goes to anyone. It changes nothing and never shows
what it found, only where and what kind. It sorts what it finds three ways:

- **Never share these:** keys (`engine/.env`), student work, the library's
  licensed sources, backups and the engine's database, email addresses,
  computer paths with someone's name, private network addresses.
- **Only inside your school:** your school's name and town (from A7), the names
  of people who approved work, and any word you list in
  `00_school/private_words.md`.
- **Check these yourself:** PDFs, and any file it couldn't read.

It looks inside Word and PowerPoint files too. A folder with a `.git` history
holds every earlier version as well: share a copy without it.

## Three ways to run every part

Every part (setting up the school, units, lessons, materials, the library,
feedback, checks, health, the planner export) runs the same way from three
places: a command, the teacher page, and an n8n workflow. The logic lives
once, in the engine; the teacher page and n8n only ask it. In practice mode
the three give identical results, and the practice test proves it. With a real
AI model, the prompt, the checks and the format are the same, though the
wording differs from run to run. At Level 1 (an AI tool with no engine) the
tool follows the same prompts and checks, so the result has the same shape but
is never word for word the same.

## Level 2: the engine

Level 1 is the folder and your AI tool, and the AI follows the prompts and
checks by reading them. Level 2 adds a program that does the same thing
automatically and at scale:

| Part | What it does, in plain words |
|---|---|
| **Docker** | Runs the other parts on your computer without installing them one by one |
| **n8n** | A visual workflow tool: the "assembly line" that runs each step in order |
| **Postgres** | The database: units, lessons, approvals, materials, costs |
| **Scripts** (`engine/gen/`) | Build each request, check every answer against your rules, and turn approved lessons into Word, PowerPoint and PDF files |
| **Model order** (`engine/config/model_chain.json`) | Which AI models to try, cheapest first. If one is unavailable it moves to the next. If an answer fails a check, it's sent back with the reason; a fail doesn't mean "try a pricier model" |
| **Cost log** | Every call's real token count and cost, so you always know what a unit cost |

You don't need Level 2 to get value from this. Start at Level 1.

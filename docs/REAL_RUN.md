# Every part with a real AI model

Practice mode proves the machinery: gates, checks, approvals, files. This page
is what happened when every part ran with a real AI model instead, on the
fictional sample school (`examples/sample_school/`), on 28 November 2026.

Run it yourself with `bash engine/test/real_run.sh`. It uses the keys in your
`engine/.env`, runs in a throwaway copy, and the engine stops it before any
call that could take it past US$0.50 (`RUN_LIMIT_USD`).

## What it cost

**About US$0.015 for every part once: 21 AI calls**, all answered by the
cheapest model that worked, Qwen 3.7 Flash (US$0.03 in and US$0.13 out per
million tokens). That covers 11 parts made with AI, each followed by one AI
review. Three runs in a row cost US$0.0154, US$0.0147 and US$0.0152.

| Part | Cost (US$) |
|---|---|
| Unit outline | 0.0013 |
| Lesson sequence | 0.0014 |
| Assessment | 0.0017 |
| Rubric | 0.0013 |
| Lesson plan | 0.0017 |
| Worksheet | 0.0017 |
| Slides | 0.0019 |
| Teacher notes | 0.0011 |
| Practical set-up sheet | 0.0013 |
| Order list | 0.0013 |
| Curriculum loader (from a sample guide) | 0.0006 |
| Library search, check a file, export to planner | 0 (no AI) |
| Feedback on student work | not run: see below |

## What the checks caught

Every part was made. Some failed a check, which is the checks doing their job.
A cheap model makes mistakes a person would also catch, and the kit names them
before anyone approves the file. In the last run:

- **Unit outline:** a TODO left in the text.
- **Lesson sequence:** formative lessons that skipped strands the summative
  assesses (lesson 6 missed I.1 and I.2).
- **Rubric:** a top level asking for "perfect spelling", which the task never
  asked for.
- **Lesson plan:** no stretch for strong students in the required work.
- **Slides:** a citation joining two pages ("pp. 2–3"); only single pages the
  library gave can be quoted.

A teacher reads these on the file's page, then regenerates with what to change,
or fixes the file by hand, before approving it.

## What the runs changed in the kit

The first two runs found three things wrong with the kit itself, not the
model. All three are fixed, each with a test:

- **The AI review applied rules meant for other documents**: a worksheet rule
  to a lesson plan, a rubric rule to an assessment. It is now told what the
  document is and leaves those rules out.
- **The set-up sheet's material check refused `materials.md`**, a real file in
  `03_resources/` written without its folder. It now accepts it, and the prompt
  shows the full path.
- **Models joined pages into ranges** ("pp. 2–3"). The prompts and the
  library instructions now say one page per citation, never a range.

## Feedback on student work

Not run with a real model, on purpose. The sample school lets student work go
only to a model on its own computer (`00_school/student_work.md` says `local`),
and no local model runs in the test. The engine refuses to send it anywhere
else, and the kit never sends student work to a cloud model just to complete a
test. Its practice-mode tests cover the whole flow.

## Keys

The free check before the run (`node chain.js --check`) said which keys
worked. Two of the four keys used were refused by their providers, and the
engine simply moved on to the next model in the chain. Check yours the same
way before a real run.

# Prompt: feedback on student work

Typed: `give feedback`. The engine does the same with `node feedback.js` and
the teacher page's **Feedback**; this prompt is also for an AI tool working on
the folder without the engine.

## Before anything: is it allowed?

Read `00_school/student_work.md`. Stop, and say why, unless:

- **Feedback on student work** says yes, and
- **Providers that may see student work** names the AI you are. If it says
  only `local`, a cloud AI tool must not read the work.

Student work is anonymized: a **student code** like `7B-04`, never a name. If
the work has a name in it (a "Name:" line, a signature), remove it before
reading on, and tell the teacher you did. Never ask for names.

## Read

- The task: the unit's approved `3_assessment.md`.
- The rubric: the unit's approved `3_rubric.md`. Feedback is only ever about
  what this task asked, on this rubric's levels.
- The student's work.

## Write

```markdown
# Feedback · <student code> · <task title>
Status: DRAFT

## Criterion <code>: <name>
Done well: <one or two sentences on what the work shows, in words the student understands>
Level: <the level number> (<a few words from the rubric for that level>)
Next step: <one thing to do next time, specific to this task>
```

One `## Criterion` section for each criterion the rubric assesses, in the
rubric's order, and nothing else.

- **Done well** first, and true: something the work actually shows.
- **Level** is a number on the rubric's scale, with the rubric's own words for
  that level. A complete answer to what the task asked reaches the top level.
  **Never take marks off for something the task didn't ask for.**
- **Exactly one next step** per criterion: specific, doable, and about this
  task's skills. Not a list.
- Write to the student, in the school's house style (`00_school/house_style.md`).
- No names, no comparisons with other students, nothing about the student
  beyond this piece of work.

## Then

The teacher reads, edits and approves every piece of feedback before a student
sees it or it is exported. Without the engine, remind the teacher that the
school keeps student work for the number of days in `student_work.md`, and to
delete it after that.

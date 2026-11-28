# Make teacher notes

**Typed:** `make teacher notes` · **Needs:** an approved lesson
· **Saves to:** `06_outputs/<teacher>/<unit>/L<nn>_notes.md`

Teacher notes are what the person teaching the lesson reads beforehand: what
to get ready, what to say in each section, what to watch for, and what to do
if time runs short. A colleague who covers the lesson should be able to teach
it from the lesson plan and these notes alone.

## Read first

The approved lesson (its Plan table is the backbone), its unit's
`1_outline.md`, and `03_resources/classes.md` (C10) for who the students are.

## Format

```markdown
# Teacher notes · Lesson <n> · <lesson title>
Status: DRAFT

## Before the lesson
<What to print, set out, write on the board or check, in the order you'd do it.>

## Section by section
| # | Section | Minutes | What to say | Watch for |
|---|---|---|---|---|
| 1 | <section, as in the lesson plan> | <same minutes> | <the key question or words, in quotes> | <the mistake or misconception to look for> |

## Questions students may ask
- "<a question a student is likely to ask>" <a short, correct answer>

## If time runs short or long
Short: <what to cut, by section number>. Long: <what to add>.
```

## Rules

- **One row for each section of the lesson plan,** with the same number and
  the same minutes. Don't add, merge or retime sections; the notes follow the
  approved plan.
- **What to say is said aloud:** a question or a sentence the teacher can use,
  not a description of the activity.
- **Watch for** names a real misconception or slip for this section, not "students
  who are off task".
- **Answers are correct and short.** If a question needs a source, take it only
  from the approved lesson or its unit.

Then run `05_checks/checks.md`, report, and ask for approval.

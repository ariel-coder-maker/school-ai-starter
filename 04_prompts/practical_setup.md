# Make a practical set-up sheet

**Typed:** `make the set-up sheet` · **Needs:** an approved lesson with a practical
· **Saves to:** `06_outputs/<teacher>/<unit>/L<nn>_setup.md`

The set-up sheet is for whoever gets the room ready: a lab assistant, a
technician or the teacher. It lists what is needed, where it comes from, how
to lay it out, how to clear it away and what to do if someone gets hurt.

A lesson whose "Equipment and set-up" says **None** has no practical and gets
no set-up sheet. Say so and stop.

## Read first

The approved lesson (its "Equipment and set-up" section and Plan table),
`03_resources/` (what the school has; `materials.md` if it exists), and
`00_school/` for any safety rule the school sets.

## Format

```markdown
# Practical set-up · Lesson <n> · <lesson title>
Status: DRAFT
Prepare by: <when it must be ready, e.g. "the school day before the lesson">

## Materials
| Item | Quantity | From | Why |
|---|---|---|---|
| <item> | <how many, with units> | <the file that lists it, with its folder, e.g. 03_resources/materials.md; or ORDER> | <what it's for in the lesson> |

## Stations
<How many stations, who works at each, and what is on each one.>

## Set-up steps
1. <one step>

## Clean-up
<What students put back, what the adult checks, what is thrown away and where.>

## Safety and first aid
<The hazards in this practical, how to prevent them, and what to do if
something goes wrong: where the first aid kit is and who to tell.>
```

## Rules

- **Only real materials.** Every item comes from a file in `03_resources/`
  (name the file) or is marked `ORDER`. Never invent equipment the school
  doesn't have and hasn't ordered.
- **Every item has a quantity,** enough for the stations you describe.
- **Safety is never blank.** Even a gentle practical names its hazards and
  says what to do.
- **Prepare by** is always given, so the person setting up knows when.

Then run `05_checks/checks.md`, report, and ask for approval.

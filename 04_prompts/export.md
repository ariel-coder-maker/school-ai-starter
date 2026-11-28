# Export to the planner

**Typed:** `export to planner` · **Needs:** an approved unit outline (`1_outline.md`)
or an approved lesson (`L<nn>_lesson.md`) · **Saves:** nothing; you show it to copy

Most schools keep plans in a planner (Toddle, ManageBac, Atlas, Google
Classroom…) that asks for its own fields. This puts an approved file into
exactly those fields, so the teacher copies field by field instead of hunting
through the plan.

## Read first

- `00_school/assessment.md`, **B6**: the platform, and the comma-separated
  lists after "Fields every **unit** plan must fill:" and "Fields every
  **lesson** plan must fill:". If the list they need is empty or `TODO`, stop
  and ask them to fill in B6 first.
- The file they name. Check it is **approved** (an "Approved by … on …" line,
  no `DRAFT`). If it isn't, stop: only approved work goes to the planner.
- Never a file in `07_student_work/`.

## How to find each field

1. If the file has a `## Every required planner field` section with a
   `### <field>` heading that says something (not "As above."), use that text.
2. Otherwise use the file's own `## <heading>` whose words match the field
   (ignore capitals, plurals and small words like "with", "and", "the", "of").
   "plan with minutes" is the `## Plan` table; "inquiry questions" is
   `## Inquiry question`.
3. If nothing matches, the field is **missing**. Never use "Questions for the
   teacher", "Connects to" or "Every required planner field" for a field
   unless the field has exactly that name.
4. If only some of the field's words match a heading ("learning objectives
   and success criteria" against `## Objective`), use it but say so: "Check
   this field: taken from the closest heading".

## Format

Show each field in B6's order:

```markdown
For <platform>: <file>

**<field>**

<the text, exactly as in the file, tables kept as tables>

**<next field>**

…

Not found in the file, so left blank: <fields>, or "none".
```

## Rules

- **Copy, don't write.** The text is the approved file's own words. Don't
  reword, shorten or improve it: the approval covers those words.
- **Never fill a field from another one.** A missing field stays blank and is
  listed as missing, so the teacher can add it in the planner or fix the file.
- **B6's order, B6's names,** so the fields line up with the planner's form.
- If they ask for a spreadsheet, give a CSV with columns `field,value`, and put
  an apostrophe before any value that starts with `=`, `+`, `-` or `@`.

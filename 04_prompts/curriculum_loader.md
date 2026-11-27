# Prompt: load a curriculum framework from an official document

Typed: `load a curriculum`. The engine uses the same prompt
(`node curriculum.js load`, or **Admin › Curriculum** in the app).

Turns the assessment pages of an official document (a syllabus, a framework,
a specification, a ministry or exam-board page, or the school's own written
description of its framework) into `01_curriculum/<subject>/framework.md`.
Nothing assessed is made from it until a person has checked it.

## Read first

- The pages of the document, each marked `[page n]`. A web page or a text file
  has no pages of its own: it comes in numbered parts, so cite its section
  heading instead of the part number.
- `tracks/general/framework_template.md`: the exact format to fill.
- `00_school/school_profile.md` (A8: what the program is called) and
  `00_school/program.md`, if it exists.

If you don't have the document, don't write from memory. Help the person
find it (`tracks/general/FINDING_YOUR_CURRICULUM.md`), or stop and ask.

## Write

Fill `tracks/general/framework_template.md`, keeping its headings and tables:

- **Every** criterion or objective the document assesses, and **every** strand,
  sub-skill or assessment point inside it, each on its own row, with the
  document's own codes and wording. Where the document has no codes, make
  short ones (`K`, `K.1`…) and say so under "Questions for the teacher".
- **A source on every row**: the page (`page 12`) or the section heading the
  row came from. A row you can't point to doesn't go in.
- **Never invent a row** that isn't in the pages given, never fill a gap from
  what programs usually contain, and never copy wording from another program.
- The **mark scale** exactly as the document gives it, with its source.
- **Rules that change what gets made** (required coursework, weightings, how
  many objectives a unit assesses), quoted, with their source.
- `**Status:** UNVERIFIED`, `**Source document:**` with the title, edition or
  year, and where it came from, and `**Checked by:** not yet`.
- Anything unclear, missing, or that looked like more than one edition, under a
  final heading `## Questions for the teacher`.

## Then

Show the person the result next to the document, row by row. They correct it,
then mark it checked (`node curriculum.js verify --subject <subject> --by
"Name"`, or **Mark as checked** in the app), which sets `**Status:** VERIFIED`
with their name and the date. Loading again sets it back to `UNVERIFIED`.

# Finding your curriculum

For the AI tool, when a school needs its curriculum framework loaded and has
no file for it yet. The loader (`04_prompts/curriculum_loader.md`) reads the
document; this page is how to find the right one.

## Look for the official source, in this order

1. **The program's own publisher.** The exam board, the ministry of
   education, the state or provincial department, or the accrediting body.
   Not a blog, a teacher-resource site, a summary or a sales page.
2. **The current edition.** Find the year or edition the school teaches this
   year. Say which one you found. If there are two, ask.
3. **The subject itself.** The syllabus, specification or framework for this
   subject and these grades, not the general overview of the whole program.
   The pages that matter are the assessment objectives or criteria, their
   parts, and the mark scale.

## Show the person before you load anything

Tell them what you found: **title, publisher, year, link**. Load it only once
they say it is the right one. If you are not sure, say so and give the
alternatives.

## Public pages only

Use only what is openly available. Nothing behind a login, a paywall or a
"members only" page. If the document is not public, ask the school to put its
own licensed copy in `02_sources/` themselves, then load that file. Never
download or copy a licensed document on their behalf.

## No public source at all

Some schools have their own framework and no document to point to. The school
writes a plain description in `02_sources/our_framework.md`: what each
criterion or objective is, the parts inside it, and the mark scale. The
loader turns it into the same framework format, citing that file's sections,
and it is still `UNVERIFIED` until a person has checked it.

## Then

Load it (`node curriculum.js load --subject <subject> --from <file or web
address>`, or **Admin › Curriculum**), and sit with the person while they
read it next to the document, row by row. Nothing assessed is made until they
mark it checked.

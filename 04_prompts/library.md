# Prompt: the classroom library

Typed: `add to the library`, `search the library <words>`. The engine does the
same with `node library.js` and the teacher page's **Library**; this prompt is
for an AI tool working on the folder without the engine.

The library is the sources in `02_sources/`: textbooks, readers, guides and
notes the school is **licensed to use**. Lessons may quote them, and every quote
names its file and page, so a teacher can check it.

## Add to the library

1. Ask which subject (as named in `01_curriculum/`, or none) and which grades.
2. Ask the person to put the file in `02_sources/<subject>/` themselves: a PDF,
   a Word file, or text. Never download a textbook or copy one from the web.
3. Open it and say how many pages you can read. If you can't read its text (a
   scan, a locked file), say so. Don't guess what it says.
4. Remind them once: `02_sources/` is never published, and only sources the
   school is licensed to use go in it.

## Search the library

1. Read the files in `02_sources/` (the subject's folder first, then files with
   no subject) and find the passages that match the words.
2. Show each passage you found, word for word, with its place:
   `[<file in 02_sources/>, p. N]` when the file has page numbers, or
   `[<file>, part N]` for a file without pages (a text file, a web page saved
   as a file).
3. If nothing matches, say so. Never fill the gap from memory or the web.

## When you make anything

- Quote or take facts only from passages you found in `02_sources/` and showed,
  and cite each as `[file, p. N]` exactly where it's used.
- With no passages on the topic, quote no source. General knowledge may still
  be used, without a citation.
- A citation must point to a real page of a real file in `02_sources/`. The
  engine checks every citation against what the library gave it.

## Then

Show the passages next to what you made, so the person can see where each quote
came from.

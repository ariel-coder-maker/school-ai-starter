# Sources (question C5)

Textbooks, syllabi and resources your school is **licensed to use**. Put the
files here yourself. The AI never downloads a textbook for you.

One folder per subject is easiest: `02_sources/<subject>/`.

Content, figures and quotations in generated work come only from files here,
or from general knowledge, and every one names its source.

**This folder is never published.** `.gitignore` keeps its contents out of git,
because textbooks are copyrighted.

## The classroom library

Everything here can go into the **classroom library**: each file is read page by
page into short passages that teachers search, and that lessons, worksheets and
slides may quote. Every quote names its file and page, for example
`[science/reader.pdf, p. 2]`, and a check fails any quote the library didn't
supply.

- **Add a source:** the teacher page's **Library**, the n8n form *Add to the
  classroom library*, `node library.js add <file> --subject <subject>`, or
  `add to the library` in your AI tool. PDF, Word or text, up to 15 MB.
- **Search:** the same places, or `search the library <words>`. It works with
  no extra key. Searching by meaning as well is optional (`engine/PROVIDERS.md`).
- **Remove:** the admin or the person who added it. The file moves to
  `02_sources/.removed/`, so a mistake can be undone.
- **Files you drop in this folder yourself** are picked up by
  `node library.js reindex`, which also re-reads files that changed.

**Only add sources your school is licensed to use.**

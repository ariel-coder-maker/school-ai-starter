# Sample school: Example Academy

A fictional school, filled in, so you can see the kit working before you set
up your own. Its framework is invented for the example. It is not the IB's or
any real program's.

**To try it** (on a copy of the kit, not your real one): copy the five folders
here (`00_school/`, `01_curriculum/`, `02_sources/`, `03_resources/`,
`05_checks/`) into the kit's main folder. Then, at Level 1, ask your AI tool to
`make a unit` for Grade 7 Science, Term 1, "Forces". At Level 2, set
`ENGINE_PRACTICE=1` in `engine/.env` to run the whole engine with worked
examples and no AI cost, and first put the sample reader in the library:
`node library.js reindex`.

Feedback on student work is switched on for the sample school
(`00_school/student_work.md`), with only a model on its own computer allowed.
`student_work_samples/` holds three invented pieces of work, named by student
code; to try it, copy them into `07_student_work/inbox/science/<unit>/` and run
`node feedback.js batch`. One of them has a "Name:" line, to show it being
removed.

`02_sources/science/forces_reader.pdf` is a three-page reader written for this
example, so the library has something to search and lessons have something to
cite.

Delete the copied folders before running `setup` for your real school.

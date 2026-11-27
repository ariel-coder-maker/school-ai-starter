# Sample school: Example International School (IB MYP)

A fictional school that teaches the IB Middle Years Programme (MYP), filled in,
so you can see what an IB school's folder looks like and how the kit keeps
the program's own requirements in the school's files.

Its program answer (A8) is `IB MYP`, so setup loaded the IB pack: the program
requirements are in `00_school/program.md`, and the program's checks are in
`05_checks/program_checks.md`. The framework in `01_curriculum/sciences/` has
the real Sciences criteria names and strand codes, but **no strand wording**:
that comes from a school's own licensed subject guide, so every wording cell
says it is a placeholder. The framework is marked `VERIFIED` only so this
sample can run end to end. **Your school's will stay `UNVERIFIED` until you
paste in the wording and check it.**

**To try it** (on a copy of the kit, not your real one): copy the four folders
here (`00_school/`, `01_curriculum/`, `03_resources/`, `05_checks/`) into the
kit's main folder, then set `ENGINE_PRACTICE=1` in `engine/.env`.

Delete the copied folders before running `setup` for your real school.

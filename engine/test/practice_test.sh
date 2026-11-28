#!/usr/bin/env bash
# The engine, end to end, in practice mode: no AI, no cost, no keys.
#
#   bash engine/test/practice_test.sh            (from the kit folder)
#
# Copies the kit to a temporary folder, adds the sample school, starts the
# engine there as its own Docker project (kit_test, on ports 5690 and 3010),
# runs every step and every refusal, checks each result, then removes the test
# project and its data. It never touches your kit folder or your engine.
set -u
KIT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d)"
P=kit_test
pass=0; fail=0
ok()   { pass=$((pass+1)); echo "  pass  $1"; }
bad()  { fail=$((fail+1)); echo "  FAIL  $1"; echo "        got: $(echo "$2" | tail -3 | tr '\n' ' ')"; }
expect() { local name="$1" want="$2"; shift 2; local got; got="$("$@" 2>&1)"; if echo "$got" | grep -qE "$want"; then ok "$name"; else bad "$name" "$got"; fi; }
E() { MSYS_NO_PATHCONV=1 docker exec ${P}-engine-1 "$@"; }

# MSYS_NO_PATHCONV (Git Bash on Windows) stops /paths inside containers being rewritten.
cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then echo "KEEP=1: test project left running in $T (stop: docker compose -p $P -f $T/engine/docker-compose.yml down -v)"; return; fi
  docker compose -f "$T/engine/docker-compose.yml" -p $P down -v >/dev/null 2>&1; rm -rf "$T"
}
trap cleanup EXIT

echo "Copying the kit to $T"
# Only what git would publish: tracked files, plus new ones not ignored. Never
# the maintainer's own school data, .env or node_modules.
(cd "$KIT" && git ls-files -co --exclude-standard -z | tar --null -T - -cf -) | (cd "$T" && tar -xf -)
cp -r "$KIT/examples/sample_school/"{00_school,01_curriculum,02_sources,03_resources,05_checks} "$T/"
cp "$T/engine/.env.example" "$T/engine/.env"
sed -i 's/^N8N_PORT=.*/N8N_PORT=5690/; s/^ENGINE_PORT=.*/ENGINE_PORT=3010/; s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=kit-test-only/' "$T/engine/.env"
echo "ENGINE_PRACTICE=1" >> "$T/engine/.env"

echo "Nothing sensitive in what git would publish"
# The maintainer's publish audit: every file in every commit on this branch.
# Exit 0 is the only pass. A computer with no private-terms file (any kit user)
# runs the general checks with an empty list, and says so.
if command -v python3 >/dev/null 2>&1; then
  TERMS="$KIT/engine/test/.audit_private_terms"; WHAT="the publish audit finds nothing"; MORE=""
  # Without the maintainer's private terms this is a school's own copy: its
  # commits may carry its own email, which is theirs to keep, not a finding.
  if [ ! -f "$TERMS" ]; then TERMS="$T/no_private_terms"; : > "$TERMS"; MORE="--skip-identities"; WHAT="$WHAT (general checks only: no private-terms file on this computer)"; fi
  AUDIT=$(python3 "$KIT/engine/test/publish_audit.py" "$KIT" --ref HEAD --private-terms "$TERMS" $MORE 2>&1)
  if [ $? -eq 0 ]; then ok "$WHAT"; else bad "$WHAT" "$(echo "$AUDIT" | grep -E '^(##|  )' | head -12)"; fi
else
  echo "  skip  the publish audit (no python3 on this computer)"
fi

echo "Starting the engine (first start installs its libraries: about a minute)"
docker compose -f "$T/engine/docker-compose.yml" -p $P down -v >/dev/null 2>&1
docker compose -f "$T/engine/docker-compose.yml" -p $P up -d >/dev/null 2>&1 || { echo "docker compose failed"; exit 1; }
for i in $(seq 1 120); do docker logs ${P}-engine-1 2>&1 | grep -q "Engine ready" && break; sleep 2; done
docker logs ${P}-engine-1 2>&1 | grep -q "Engine ready" || { echo "The engine did not start:"; docker logs ${P}-engine-1 2>&1 | tail -20; exit 1; }

U="--subject science --unit grade_7_t1_forces"
D=01_curriculum/science/units/grade_7_t1_forces
O=06_outputs/test_teacher/science_grade_7_t1_forces
L="--teacher Test_Teacher"

echo "First run"
expect "first_run finds the sample school"           "framework VERIFIED"           E node first_run.js
expect "the practice model is ready"                 "practice"                     E node chain.js

echo "The classroom library"
expect "the sample reader goes into the library"     "added 1"                      E node library.js reindex
expect "a search finds the ferry on page 2"          "science/forces_reader.pdf · p. 2" E node library.js search ferry --subject science
expect "a search with no match says so"              "Nothing in the library matches" E node library.js search zzqxw --subject science

echo "Gates"
expect "sequence refused before an outline exists"   "has not been made yet"        E node step.js sequence $U
expect "outline made, every check passed"            "Every check passed"           E node step.js outline --subject science --grade "Grade 7" --term 1 --topic Forces
expect "sequence refused until outline approved"     "waiting for approval"         E node step.js sequence $U
expect "approval needs a name"                       "Say who is approving"         E node approve.js $D/1_outline.md
expect "outline approved, Word file made"            "1_outline.docx"               E node approve.js $D/1_outline.md --by "Test Teacher"
expect "sequence made, every check passed"           "Every check passed"           E node step.js sequence $U
expect "sequence approved"                           "Approved"                     E node approve.js $D/2_sequence.md --by "Test Teacher"
expect "assessment made"                             "Made .*3_assessment"          E node step.js assessment $U
expect "assessment approved"                         "Approved"                     E node approve.js $D/3_assessment.md --by "Test Teacher"
expect "rubric made"                                 "Made .*3_rubric"              E node step.js rubric $U
expect "worksheet refused before its lesson"         "has not been made yet"        E node step.js worksheet $U --lesson 3 $L
LES=$(E node step.js lesson $U --lesson 3 $L 2>&1)
expect "lesson made, minutes add up"                 "pass  Minutes add up"         echo "$LES"
expect "the lesson quotes only what the library gave" "pass  Quotes only sources the library gave it" echo "$LES"
expect "a citation the library didn't give fails"    "FAIL  Quotes only sources"    E env F="$O/L03_lesson.md" node -e '
  const kit = require("./lib/kit.js"); const checks = require("./lib/checks.js");
  const md = kit.read(process.env.F).replace("[science/forces_reader.pdf, p. 2]", "[science/nope.pdf, p. 1]");
  const ctx = { subject: "science", fw: kit.framework("science"), cal: kit.calendar(), program: kit.program(), ownText: "",
    library: [{ cite: "science/forces_reader.pdf, p. 2" }] };
  for (const c of checks.automatic("lesson", md, ctx)) console.log(`${c.pass ? "pass" : "FAIL"}  ${c.check}`);'
expect "lesson approved, Word file made"             "L03_lesson.docx"              E node approve.js $O/L03_lesson.md --by "Test Teacher"
expect "worksheet made"                              "Made .*L03_worksheet"         E node step.js worksheet $U --lesson 3 $L
expect "slides made"                                 "Made .*L03_slides"            E node step.js slides $U --lesson 3 $L
expect "slides approved, PowerPoint made"            "L03_slides.pptx"              E node approve.js $O/L03_slides.md --by "Test Teacher"
expect "teacher notes made, every check passed"      "Every check passed"           E node step.js notes $U --lesson 3 $L
SET=$(E node step.js setup $U --lesson 3 $L 2>&1)
expect "set-up sheet made for lesson 3 (toy cars)"   "Made .*L03_setup"             echo "$SET"
expect "and every check passed"                      "Every check passed"           echo "$SET"
python3 - "$T/$O/L03_lesson.md" "$T/$O/L05_lesson.md" <<'PY'
import sys, re
s = open(sys.argv[1], encoding='utf-8').read()
open(sys.argv[2], 'w', encoding='utf-8').write(re.sub(r'## Equipment and set-up\n[^\n]+', '## Equipment and set-up\nNone.', s))
PY
E node approve.js $O/L05_lesson.md --by "Test Teacher" >/dev/null 2>&1
expect "no set-up sheet for a lesson with no practical" "has no practical"          E node step.js setup $U --lesson 5 $L
EXP=$(E node export.js $O/L03_lesson.md 2>&1)
expect "the approved lesson exports all four sample fields" "^4$"                   sh -c 'printf "%s\n" "$1" | grep -cE "^(objective|inquiry question|plan with minutes|check for understanding)$" || true' _ "$EXP"
expect "and none is missing"                         "^0$"                          sh -c 'printf "%s\n" "$1" | grep -c "Not found" || true' _ "$EXP"
expect "the CSV starts with the first field"         "^objective,"                  sh -c "MSYS_NO_PATHCONV=1 docker exec ${P}-engine-1 node export.js $O/L03_lesson.md --csv | sed -n 2p"
cp "$T/$O/L03_lesson.md" "$T/$O/L06_lesson.md"
expect "a draft is not exported"                     "Only approved work"           E node export.js $O/L06_lesson.md
expect "order list made from approved sequences"     "Made .*term1"                 E node step.js order_list --term 1
expect "a path outside the kit is refused"           "not a file the engine works"  E node approve.js ../../etc/passwd --by x

echo "Checks catch bad work"
python3 - "$T/$D/2_sequence.md" "$T/06_outputs/bad_sequence.md" <<'PY'
import sys, re
s = open(sys.argv[1], encoding='utf-8').read()
s = s.replace('| I.1, I.2, I.3 | ramps', '| I.1, I.2 | ramps')
s = re.sub(r'\n\| 10 \|[^\n]*', '', s).replace('| low-load |', '| concept |')
open(sys.argv[2], 'w', encoding='utf-8').write(s)
PY
expect "wrong lesson count caught"                   "FAIL  Exactly the number"     E node check.js 06_outputs/bad_sequence.md --kind sequence --subject science
expect "strand assessed without practice caught"     "never practised first: I.3"   E node check.js 06_outputs/bad_sequence.md --kind sequence --subject science
expect "formative missing a strand caught"           "lesson 4 misses I.3"          E node check.js 06_outputs/bad_sequence.md --kind sequence --subject science
expect "no low-load after the summative caught"      "FAIL  The lesson after"       E node check.js 06_outputs/bad_sequence.md --kind sequence --subject science
python3 - "$T/$O/L03_lesson.md" "$T/06_outputs/bad_lesson.md" <<'PY'
import sys
s = open(sys.argv[1], encoding='utf-8').read()
s = s.replace('| 6 | Toy cars | 14 | investigate', '| 6 | Toy cars | 9 | we-do').replace('Students can explain whether', 'Students understand whether')
open(sys.argv[2], 'w', encoding='utf-8').write(s)
PY
expect "minutes that don't add up caught"            "45 minutes planned, 50"       E node check.js 06_outputs/bad_lesson.md --kind lesson --subject science
expect "same kind of work twice caught"              "we-do\" in sections"          E node check.js 06_outputs/bad_lesson.md --kind lesson --subject science
expect "unobservable objective caught"               "FAIL  The objective"          E node check.js 06_outputs/bad_lesson.md --kind lesson --subject science

echo "Out of date"
printf '\n## Added later\nA teacher edited this after approval.\n' >> "$T/$D/1_outline.md"
expect "edited outline reads as changed"             "outline changed since approval" E node status.js
expect "sequence on the old outline: out of date"    "sequence out of date"         E node status.js
expect "rubric two steps down: out of date too"      "rubric out of date"           E node status.js
expect "approving a stale sequence is refused"       "has changed since"            E node approve.js $D/2_sequence.md --by "Test Teacher"
expect "a new lesson waits for re-approval"          "Approve it again"             E node step.js lesson $U --lesson 4 $L
E node approve.js $D/1_outline.md --by "Test Teacher" >/dev/null 2>&1
E node step.js sequence $U >/dev/null 2>&1
expect "same text on a new outline needs approving"  "sequence (draft|changed since approval)" E node status.js

echo "Unit tests"
expect "accounts, school layer and server tests pass" "# fail 0"                    E sh -c 'node --test test/*.test.js'

echo "Sign-in and onboarding"
TP=http://127.0.0.1:3010
J1="$T/admin.cookies"; J2="$T/teacher.cookies"
jpost() { curl -s -b "$1" -c "$1" -X "$2" -H 'Content-Type: application/json' -d "$4" "$TP$3"; }
ADMIN_TOKEN=$(E node users.js invite admin | grep -oE '#/join/[A-Za-z0-9_-]+' | sed 's|#/join/||')
expect "first run would show the admin link"          "Make the admin account|admin\(s\)" E node first_run.js
expect "the admin joins by link"                      '"role":"admin"'               jpost "$J1" POST /api/join "{\"token\":\"$ADMIN_TOKEN\",\"name\":\"Practice Admin\",\"password\":\"practice-test-only\"}"
expect "the admin is signed in"                       '"role":"admin"'               curl -s -b "$J1" $TP/api/me
expect "the same link can't be used twice"            "expired or was already used"  jpost "$T/nobody.cookies" POST /api/join "{\"token\":\"$ADMIN_TOKEN\",\"name\":\"Second Admin\",\"password\":\"practice-test-only\"}"
expect "no session: a step is refused"                "^401$"                        curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' $TP/api/step
TEACHER_TOKEN=$(jpost "$J1" POST /api/invites '{"role":"teacher"}' | grep -oE '#/join/[A-Za-z0-9_-]+' | sed 's|#/join/||')
expect "the teacher joins by the admin's link"        '"role":"teacher"'             jpost "$J2" POST /api/join "{\"token\":\"$TEACHER_TOKEN\",\"name\":\"Practice Teacher\",\"password\":\"practice-test-only\"}"
HOUSE=$(python3 -c 'import json,sys; print(json.dumps({"text": open(sys.argv[1], encoding="utf-8").read()}))' "$T/00_school/house_style.md")
expect "a teacher can't edit the school layer"        "^403$"                        curl -s -o /dev/null -w '%{http_code}' -b "$J2" -X PUT -H 'Content-Type: application/json' -d "$HOUSE" $TP/api/school/house_style.md
expect "the admin can"                                "^200$"                        curl -s -o /dev/null -w '%{http_code}' -b "$J1" -X PUT -H 'Content-Type: application/json' -d "$HOUSE" $TP/api/school/house_style.md
expect "the teacher adds a class"                     '"label":"7B Science"'         jpost "$J2" POST /api/classes '{"subject":"science","grade":"Grade 7","term":1,"label":"7B Science"}'

echo "Teacher page and API"
expect "the teacher page loads"                       "School AI"                    curl -s $TP/
expect "the status API answers, signed in"            "\"school\":true"              curl -s -b "$J2" $TP/api/status
expect "a refused step comes back as a message"       "Waiting"                      jpost "$J2" POST /api/step '{"kind":"worksheet","subject":"science","unit":"grade_7_t1_forces","lesson":"9"}'
expect "n8n is up"                                    "200|302"                      curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5690/
expect "the engine runs as an ordinary user"          "^1000$"                       E id -u
expect "n8n reaches the internal port"                '"ok":true'                    docker exec ${P}-n8n-1 wget -qO- http://engine:3001/health
expect "this computer can't reach the internal port"  "^000$"                        curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/health

echo "The n8n teacher form"
E node approve.js $D/2_sequence.md --by "Test Teacher" >/dev/null 2>&1
SETUP_OUT=$(COMPOSE_PROJECT_NAME=$P bash "$T/engine/n8n_setup.sh" 2>&1)
expect "one command sets up every n8n workflow"      "imported and published  Make a step" echo "$SETUP_OUT"
expect "and none failed"                             "^0$"                          sh -c 'printf "%s\n" "$1" | grep -c "FAILED\|NOT published" || true' _ "$SETUP_OUT"
expect "the admin's workflows wait in the n8n editor" "imported \(run it from the n8n editor\)  School setup" echo "$SETUP_OUT"
for i in $(seq 1 30); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5690/form/make-a-step | grep -q 200 && break; sleep 2; done
expect "the form page loads"                         "What to make"                 curl -s http://127.0.0.1:5690/form/make-a-step
R=$(curl -s -X POST http://127.0.0.1:5690/form/make-a-step -F 'field-0=Order list for a term' -F 'field-4=1' -F 'field-7=Test Teacher')
WAIT=$(echo "$R" | grep -oE '"formWaitingUrl":"[^"]*"' | cut -d'"' -f4)
expect "the result link uses the chosen port"        "localhost:5690/"              echo "$WAIT"
for i in $(seq 1 30); do docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select count(*) from runs where kind='order_list'" | grep -q '^[2-9]' && break; sleep 2; done
expect "the form reached the engine"                 "^[2-9]"                       docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select count(*) from runs where kind='order_list'"
expect "the form's result page says what was made"   "Made: 06_outputs/order_lists/term1.md" curl -s --max-time 30 "${WAIT/localhost/127.0.0.1}"

# n8n answers a form only once its webhook is registered after the restart:
# send again until it hands back the address of the result page.
formpost() { local f=$1; shift; local r=""; for i in $(seq 1 30); do r=$(curl -s -X POST "http://127.0.0.1:5690/form/$f" "$@"); echo "$r" | grep -q formWaitingUrl && break; sleep 2; done; echo "$r" | grep -oE '"formWaitingUrl":"[^"]*"' | cut -d'"' -f4; }
# The result page shows n8n's "waiting" page until the work is done.
resultpage() { local p=""; for i in $(seq 1 60); do p=$(curl -s --max-time 30 "${1/localhost/127.0.0.1}"); echo "$p" | grep -q '<h2>' && break; sleep 2; done; echo "$p"; }

echo "The n8n library and export forms"
for i in $(seq 1 30); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5690/form/add-to-library | grep -q 200 && break; sleep 2; done
NOTES_FILE="$KIT/engine/gen/test/fixtures/sample_notes.docx"
command -v cygpath >/dev/null 2>&1 && NOTES_FILE=$(cygpath -m "$NOTES_FILE")
curl -s -X POST http://127.0.0.1:5690/form/add-to-library -F "field-0=@$NOTES_FILE" -F 'field-1=science' -F 'field-2=Grade 7' -F 'field-3=Form Teacher' >/dev/null
for i in $(seq 1 30); do docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select added_by from library_files where path like '%sample_notes.docx'" | grep -q . && break; sleep 2; done
expect "the add form put the file in the library"     "^Form Teacher \(via n8n\)$"               docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select added_by from library_files where path = '02_sources/science/sample_notes.docx'"
R=$(curl -s -X POST http://127.0.0.1:5690/form/search-library -F 'field-0=balanced forces cancel out' -F 'field-1=science')
WAIT=$(echo "$R" | grep -oE '"formWaitingUrl":"[^"]*"' | cut -d'"' -f4)
expect "the search form shows the passage and its page" "sample_notes.docx · p. 2"   curl -s --max-time 30 "${WAIT/localhost/127.0.0.1}"
CMD=$(E node library.js search ferry --subject science --json 2>&1)
API=$(docker exec ${P}-n8n-1 wget -qO- 'http://engine:3001/api/library/search?q=ferry&subject=science' 2>&1)
expect "the command and n8n's port give the same search" "^same$"                    python3 -c 'import json,sys; print("same" if json.loads(sys.argv[1]) == json.loads(sys.argv[2]) else "different")' "$CMD" "$API"
WAIT=$(formpost export-to-planner -F 'field-0=science' -F 'field-1=grade_7_t1_forces' -F 'field-3=Test Teacher')
expect "the export form shows the unit's planner fields" "<h3>inquiry questions</h3>" resultpage "$WAIT"
CMD=$(E node export.js $D/1_outline.md 2>&1)
API=$(docker exec ${P}-n8n-1 wget -qO- "http://engine:3001/api/export?path=$D/1_outline.md&format=text" 2>&1)
expect "the command and the API give the same export" "^same$"                     python3 -c 'import json,sys; print("same" if sys.argv[1].strip() == json.loads(sys.argv[2])["text"].strip() else "different")' "$CMD" "$API"

echo "Student feedback"
SW="$T/00_school/student_work.md"
cp "$SW" "$T/student_work.sample"
printf '# Student work\n\n| Setting | Value |\n|---|---|\n| Feedback on student work | no |\n' > "$SW"
expect "feedback is refused while it is switched off" "isn't turned on"              E node feedback.js batch $U
cp "$T/student_work.sample" "$SW"
# Earlier sections changed the outline on purpose, so the unit is rebuilt and
# approved step by step before feedback can be written against it.
E node approve.js $D/1_outline.md --by "Test Teacher" >/dev/null 2>&1
for step in sequence assessment rubric; do
  E node step.js $step $U >/dev/null 2>&1
  F=$D/$( [ $step = sequence ] && echo 2_sequence || ([ $step = assessment ] && echo 3_assessment || echo 3_rubric) ).md
  [ $step = rubric ] || E node approve.js $F --by "Test Teacher" >/dev/null 2>&1
done
expect "the rubric approved, so feedback can be drafted" "Approved"                  E node approve.js $D/3_rubric.md --by "Test Teacher"
INBOX="$T/07_student_work/inbox/science/grade_7_t1_forces"
mkdir -p "$INBOX" && cp "$KIT/examples/sample_school/student_work_samples/"*.md "$INBOX/"
FB=$(E node feedback.js batch $U 2>&1)
expect "three pieces of work drafted"                "^3$"                          sh -c 'printf "%s\n" "$1" | grep -c ": drafted" || true' _ "$FB"
expect "the name line was removed"                   "7B-01: drafted.*name line was removed" echo "$FB"
expect "every draft passed its checks"               "^0$"                          sh -c 'printf "%s\n" "$1" | grep -c "check(s) failed" || true' _ "$FB"
expect "no name reached the saved work"              "^0$"                          sh -c "grep -c 'Sample Student' '$T/07_student_work/science/grade_7_t1_forces/7B-01/work.md' || true"
expect "the inbox is empty once saved"               "^0$"                          sh -c "ls '$INBOX' | wc -l"
F2=07_student_work/science/grade_7_t1_forces/7B-02/feedback.md
expect "a teacher approves one piece"                "Approved"                     E node approve.js $F2 --by "Test Teacher"
expect "export holds only the approved piece"        "1 approved piece"             E node feedback.js export $U
expect "the export has its rows"                     "^7B-02,"                      E node feedback.js export $U
expect "and leaves no copy in 07_student_work"       "^none$"                       sh -c "ls '$T/07_student_work/science/grade_7_t1_forces/' | grep -q export && echo kept || echo none"
for i in $(seq 1 30); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5690/form/student-feedback | grep -q 200 && break; sleep 2; done
WAIT=$(formpost student-feedback -F 'field-0=science' -F 'field-1=grade_7_t1_forces' -F 'field-2=7B-09' \
  -F 'field-3=The forces on the cart are balanced, so its speed stays the same.' -F 'field-4=Form Teacher')
expect "the one-student form drafts feedback"        "Feedback · 7B-09"             resultpage "$WAIT"
cp "$KIT/examples/sample_school/student_work_samples/7B-03.md" "$INBOX/7B-08.md"
WAIT=$(formpost student-feedback-batch -F 'field-0=science' -F 'field-1=grade_7_t1_forces' -F 'field-2=Form Teacher')
expect "the folder form drafts what is in the inbox"  "7B-08: drafted"               resultpage "$WAIT"
expect "n8n can't export feedback"                   "^404$"                        docker exec ${P}-n8n-1 sh -c "wget -S -qO- 'http://engine:3001/api/feedback/export?subject=science&unit=grade_7_t1_forces' 2>&1 | grep -oE 'HTTP/1.1 [0-9]+' | grep -oE '[0-9]+$'"
CMD=$(E node feedback.js list $U --json 2>&1)
API=$(curl -s -b "$J1" "$TP/api/feedback?subject=science&unit=grade_7_t1_forces")
expect "the command and the admin's page list the same work" "^same$"               python3 -c 'import json,sys; print("same" if json.loads(sys.argv[1]) == json.loads(sys.argv[2]) else "different")' "$CMD" "$API"
OLD="$T/07_student_work/science/grade_7_t1_forces/7B-03/work.md"
sed -i "s/added=[0-9-]*/added=2000-01-01/" "$OLD"
expect "work past the retention period is deleted"   "7B-03"                        E node feedback.js purge
expect "and is really gone"                          "^gone$"                       sh -c "[ -e '$OLD' ] && echo still-there || echo gone"

echo "Admin and health"
expect "health shows practice mode"                  "practice mode"                E node admin.js health
expect "health asks for a backup"                    "No backup in the last two days" E node admin.js health
expect "the weekly report is written"                "Wrote 06_outputs/reports/"    E node admin.js report
expect "the report holds no student work"            "^0$"                          sh -c "cat '$T'/06_outputs/reports/*.md | grep -c '07_student_work\|7B-' || true"
expect "a backup is made, leaving out student work"   "Left out [1-9][0-9]* row"     E node admin.js backup
LATEST=$(E node admin.js backups --json | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["file"])')
expect "backups are listed"                          "^school_ai_"                  E node admin.js backups
expect "backups are not in the kit folder"           "^none$"                       sh -c "ls '$T/engine/backups' 2>/dev/null | grep -q . && echo some || echo none"
expect "backups are private to the engine"           "^drwx------"                  E ls -ld /backups
expect "a restore needs --yes"                       "with --yes"                   E node admin.js restore "$LATEST"
expect "a teacher can't see health"                  "^403$"                        curl -s -o /dev/null -w '%{http_code}' -b "$J2" $TP/api/admin/health
CMD=$(E node admin.js health --json 2>&1)
API=$(curl -s -b "$J1" $TP/api/admin/health)
expect "the command and the Admin page give the same health" "^same$"               python3 -c 'import json,sys; s=lambda h: (h["models"], h["embeddings"], h["feedback"]["enabled"], h["feedback"]["retentionDays"]); print("same" if s(json.loads(sys.argv[1])) == s(json.loads(sys.argv[2])) else "different")' "$CMD" "$API"
BEFORE=$(E ls /backups | wc -l)
docker exec -e N8N_RUNNERS_BROKER_PORT=5681 ${P}-n8n-1 n8n execute --id=NightlyBackup01 >/dev/null 2>&1
AFTER=$(E ls /backups | wc -l)
expect "the nightly backup job makes a backup"       "^more$"                       sh -c "[ $AFTER -gt $BEFORE ] && echo more || echo same"
rm -f "$T"/06_outputs/reports/*.md
docker exec -e N8N_RUNNERS_BROKER_PORT=5681 ${P}-n8n-1 n8n execute --id=WeeklyReport01 >/dev/null 2>&1
expect "the weekly report job writes the report"     "^1$"                          sh -c "ls '$T/06_outputs/reports/' | wc -l"
GONE="$T/07_student_work/science/grade_7_t1_forces/7B-02"
sed -i "s/added=[^ ]*/added=2000-01-01/" "$GONE/work.md"
docker exec -e N8N_RUNNERS_BROKER_PORT=5681 ${P}-n8n-1 n8n execute --id=ClearStudentWork01 >/dev/null 2>&1
expect "the clearing job deletes expired student work" "^gone$"                    sh -c "[ -e '$GONE' ] && echo still-there || echo gone"

# --- Phase 2: program packs, the loader, and keeping IB out of the way ---
echo "Isolation and the loader (general school)"
expect "no IB term reaches a general school's outline"  "pass  No IB-only terms"        E node check.js $D/1_outline.md --kind outline --subject science
expect "an IB outline fails a general school's check"  "FAIL  No IB-only terms"        E node check.js engine/gen/practice/ib/outline.md --kind outline --subject science
mkdir -p "$T/02_sources"; cp "$KIT/engine/gen/test/fixtures/sample_guide.pdf" "$T/02_sources/"
expect "the loader drafts an UNVERIFIED framework"     "framework.md \(UNVERIFIED\)"    E node curriculum.js load --subject chemistry --from 02_sources/sample_guide.pdf
expect "the framework file says UNVERIFIED"            "UNVERIFIED"                     cat "$T/01_curriculum/chemistry/framework.md"
expect "the IB pack is refused for a general school"   "only for an IB MYP school"      E node curriculum.js pack --subject sciences --group sciences

echo "Parity: the command and n8n give the same result"
# Practice mode returns the same worked example every time, so a part run through
# the command and through its n8n workflow must give the same content. Each pair
# below is made separately; the engine's header line (which holds the time) aside.
body() { sed '/^<!-- engine:/d' "$1"; }
OL="$T/06_outputs/order_lists/term1.md"
rm -f "$OL"
expect "the command makes the order list"            "Made .*term1"                 E node step.js order_list --term 1
body "$OL" > "$T/ol_cmd.md"
expect "and it isn't empty"                          "^yes$"                        sh -c "[ -s '$T/ol_cmd.md' ] && echo yes || echo no"
rm -f "$OL"
resultpage "$(formpost order-list -F 'field-0=1' -F 'field-1=Parity Teacher')" >/dev/null
expect "Order list: the form makes what the command makes" "^same$"                 sh -c "body() { sed '/^<!-- engine:/d' \"\$1\"; }; [ -s '$OL' ] && body '$OL' | cmp -s - '$T/ol_cmd.md' && echo same || echo different"
rm -f "$OL"
resultpage "$(formpost make-a-step -F 'field-0=Order list for a term' -F 'field-4=1' -F 'field-7=Parity Teacher')" >/dev/null
expect "Make a step: the teacher form makes the same"   "^same$"                    sh -c "body() { sed '/^<!-- engine:/d' \"\$1\"; }; [ -s '$OL' ] && body '$OL' | cmp -s - '$T/ol_cmd.md' && echo same || echo different"

CMD=$(E node library.js search ferry --subject science --json 2>&1)
PAGE=$(resultpage "$(formpost search-library -F 'field-0=ferry' -F 'field-1=science')")
expect "Library search: the form shows the command's passages" "^same [1-9]"        python3 -c '
import json, re, sys, html
cmd = [r["path"].replace("02_sources/", "") + " · " + r["label"] for r in json.loads(sys.argv[1])["results"]]
page = [html.unescape(b) for b in re.findall(r"<p><b>(.*?)</b><br>", sys.argv[2])]
print(("same %d" % len(cmd)) if cmd == page and cmd else "different %r %r" % (cmd, page))' "$CMD" "$PAGE"

CMD=$(E node check.js $D/1_outline.md 2>&1)
PAGE=$(resultpage "$(formpost check-a-file -F "field-0=$D/1_outline.md" -F 'field-1=Parity Teacher')")
expect "Check a file: the form gives the command's checks" "^same [1-9]"            python3 -c '
import re, sys, html
cmd = [re.sub(r"^(pass|FAIL)\s+", r"\1 ", l.strip()) for l in sys.argv[1].splitlines() if re.match(r"\s+(pass|FAIL)\s", l)]
page = [re.sub(r"^(?:<b>)?(pass|FAIL)(?:</b>)? · ", r"\1 ", html.unescape(li)) for li in re.findall(r"<li>(.*?)</li>", sys.argv[2])]
print(("same %d" % len(cmd)) if cmd == page and cmd else "different %r %r" % (cmd, page))' "$CMD" "$PAGE"

CMD=$(E node export.js $D/1_outline.md --csv 2>&1)
PAGE=$(resultpage "$(formpost export-to-planner -F 'field-0=science' -F 'field-1=grade_7_t1_forces' -F 'field-3=Parity Teacher')")
expect "Export: the form gives the command's fields and text" "^same [1-9]"          python3 -c '
import csv, io, re, sys, html
rows = list(csv.reader(io.StringIO(sys.argv[1])))[1:]
cmd = [(f, v[1:] if v[:1] == "\x27" and v[1:2] in "=+-@\t\r" else v) for f, v in rows]
page = [(html.unescape(f), html.unescape(v)) for f, v in re.findall(r"<h3>(.*?)</h3><pre[^>]*>(.*?)</pre>", sys.argv[2], re.S)]
print(("same %d" % len(cmd)) if cmd == page and cmd else "different %r %r" % (cmd[:2], page[:2]))' "$CMD" "$PAGE"

# The admin's workflows run from the n8n editor; here, with n8n execute.
NX() { docker exec -e N8N_RUNNERS_BROKER_PORT=5681 ${P}-n8n-1 n8n execute --id="$1" 2>&1; }
# First as shipped: School setup's defaults only show what is filled in, and change nothing.
HOUSE_SUM=$(md5sum < "$T/00_school/house_style.md")
expect "School setup as shipped only shows the school layer" "house_style.md: filled in" NX SchoolSetup01
expect "and changes nothing"                         "^unchanged$"                  sh -c "[ \"\$(md5sum < '$T/00_school/house_style.md')\" = '$HOUSE_SUM' ] && echo unchanged || echo changed"
# Then the test's own copy of each is filled in, and the one command runs again,
# which also proves a second run is safe.
python3 - "$T/engine/workflows" <<'PY'
import json, sys, os
d = sys.argv[1]
def fill(name, values):
    p = os.path.join(d, name)
    w = json.load(open(p, encoding='utf-8'))
    node = next(n for n in w['nodes'] if n['name'] == 'Fill these in')
    for a in node['parameters']['assignments']['assignments']:
        if a['name'] in values: a['value'] = values[a['name']]
    json.dump(w, open(p, 'w', encoding='utf-8'), indent=2)
fill('school_setup.json', {'School file': 'house_style.md', 'New text': '# House style\n\nWritten from the n8n editor, for the parity test.\n'})
fill('load_curriculum.json', {'Subject': 'physics', 'From': '02_sources/sample_guide.pdf'})
PY
SETUP_OUT=$(COMPOSE_PROJECT_NAME=$P bash "$T/engine/n8n_setup.sh" 2>&1)
expect "the one command runs again safely"           "^Done\."                      sh -c 'printf "%s\n" "$1" | tail -1' _ "$SETUP_OUT"
expect "and doesn't make a second copy of any workflow" "^same$"                    sh -c "[ \$(docker exec ${P}-n8n-1 n8n list:workflow 2>/dev/null | grep -c '|') -eq \$(ls '$T/engine/workflows/'*.json | wc -l) ] && echo same || echo different"
for i in $(seq 1 30); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5690/form/check-a-file | grep -q 200 && break; sleep 2; done
LINK=$(NX InviteTeacher01 | grep -oE '#/join/[A-Za-z0-9_-]+' | head -1 | sed 's|#/join/||')
CLI_LINK=$(E node users.js invite teacher | grep -oE '#/join/[A-Za-z0-9_-]+' | sed 's|#/join/||')
expect "Invite: the n8n link is a teacher invite"     '"role":"teacher"'             curl -s $TP/api/invite/$LINK
expect "like the command's"                          '"role":"teacher"'             curl -s $TP/api/invite/$CLI_LINK
HOUSE_BEFORE=$(cat "$T/00_school/house_style.md")
VERSIONS_BEFORE=$(ls "$T/00_school/.versions" 2>/dev/null | wc -l)
expect "School setup: n8n saves the school file"     "Saved 00_school/house_style.md" NX SchoolSetup01
expect "the teacher page reads what n8n saved"       "^same$"                       python3 -c '
import json, sys
f = next(x for x in json.loads(sys.argv[1]) if x["name"] == "house_style.md")
print("same" if f["text"] == "# House style\n\nWritten from the n8n editor, for the parity test.\n" else "different")' "$(curl -s -b "$J1" $TP/api/school)"
expect "and the earlier version is kept"             "^more$"                       sh -c "[ \$(ls '$T/00_school/.versions' | wc -l) -gt $VERSIONS_BEFORE ] && echo more || echo same"
printf '%s\n' "$HOUSE_BEFORE" > "$T/00_school/house_style.md"
expect "Load a curriculum: n8n writes an UNVERIFIED framework" "Wrote 01_curriculum/physics/framework.md \(UNVERIFIED\)" NX LoadCurriculum01
expect "the same framework the command wrote"        "^same$"                       python3 -c '
import sys, re
def norm(p, subject):
    t = open(p, encoding="utf-8").read().replace(subject, "SUBJECT")
    return [l for l in t.splitlines() if not l.startswith("<!--")]
a, b = norm(sys.argv[1], "chemistry"), norm(sys.argv[2], "physics")
print("same" if a == b and any("UNVERIFIED" in l for l in a) else "different")' "$T/01_curriculum/chemistry/framework.md" "$T/01_curriculum/physics/framework.md"

echo "The same kit as an IB MYP school"
# Merge over the general school's files (the templates in 00_school/ stay).
cp -r "$KIT/examples/sample_ib_school/00_school/." "$T/00_school/"
cp -r "$KIT/examples/sample_ib_school/03_resources/." "$T/03_resources/"
cp -r "$KIT/examples/sample_ib_school/05_checks/." "$T/05_checks/"
cp -r "$KIT/examples/sample_ib_school/01_curriculum/sciences" "$T/01_curriculum/"
I=01_curriculum/sciences/units/myp_2_t1_energy
expect "an IB school can't load a document instead"    "use the IB pack"                E node curriculum.js load --subject sciences --from 02_sources/sample_guide.pdf
IB_OUT=$(E node step.js outline --subject sciences --grade "MYP 2" --term 1 --topic Energy 2>&1)
expect "the IB outline names a key concept"            "pass  Names one key concept"    echo "$IB_OUT"
expect "the IB outline names a global context"         "pass  Names one global context" echo "$IB_OUT"
expect "the IB outline has a statement of inquiry"     "pass  Has a statement of inquiry" echo "$IB_OUT"
expect "an IB school isn't checked for IB terms"       "^0$"                            bash -c 'printf "%s" "$0" | grep -c "No IB-only terms" || true' "$IB_OUT"
expect "the IB outline approved"                       "1_outline.docx"                 E node approve.js $I/1_outline.md --by "Test Teacher"
IB_SEQ=$(E node step.js sequence --subject sciences --unit myp_2_t1_energy 2>&1)
expect "the IB sequence made, every check passed"      "Every check passed"             echo "$IB_SEQ"
expect "a general outline fails the IB key concept check" "FAIL  Names one key concept" E node check.js $D/1_outline.md --kind outline --subject sciences

echo
echo "$pass passed, $fail failed."
[ "$fail" -eq 0 ]

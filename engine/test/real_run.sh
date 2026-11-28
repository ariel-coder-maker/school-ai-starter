#!/usr/bin/env bash
# Every part once, with a real AI model, on the fictional sample school, with a
# hard spending cap the engine itself enforces (RUN_LIMIT_USD, default 0.50).
#
#   bash engine/test/real_run.sh            (from the kit folder)
#
# Uses the keys in your engine/.env (never printed, never copied anywhere but a
# throwaway folder that is deleted afterwards). The model chain runs as a school
# would run it, cheapest first. It runs in its own Docker project (kit_real, on
# ports 5692 and 3012), so it never touches your engine or your kit folder, and
# removes the project and its data at the end.
#
# For each part it prints the model that answered, the cost, and every check
# that failed. A part that fails its checks is reported, never hidden.
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -u
KIT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d)"
P=kit_real
LIMIT="${RUN_LIMIT_USD:-0.50}"
E() { MSYS_NO_PATHCONV=1 docker exec ${P}-engine-1 "$@"; }

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then echo "KEEP=1: left running in $T, which holds a copy of your keys in engine/.env. Remove it when you're done: docker compose -p $P -f $T/engine/docker-compose.yml down -v, then delete $T"; return; fi
  docker compose -f "$T/engine/docker-compose.yml" -p $P down -v >/dev/null 2>&1; rm -rf "$T"
}
trap cleanup EXIT

[ -f "$KIT/engine/.env" ] || { echo "No engine/.env: add an AI key first (engine/PROVIDERS.md)."; exit 1; }
echo "Copying the kit to a throwaway folder"
(cd "$KIT" && git ls-files -co --exclude-standard -z | tar --null -T - -cf -) | (cd "$T" && tar -xf -)
cp -r "$KIT/examples/sample_school/"{00_school,01_curriculum,02_sources,03_resources,05_checks} "$T/"
mkdir -p "$T/02_sources" && cp "$KIT/engine/gen/test/fixtures/sample_guide.pdf" "$T/02_sources/"
cp "$T/engine/.env.example" "$T/engine/.env"
# Only the keys and model names come from your engine/.env. Nothing is printed.
python3 - "$KIT/engine/.env" "$T/engine/.env" <<'PY' || { echo "Couldn't read engine/.env."; exit 1; }
import re, sys
mine = {}
for line in open(sys.argv[1], encoding='utf-8', errors='replace').read().splitlines():
    m = re.match(r'^(?:export\s+)?([A-Z0-9_]*_(API_KEY|MODEL|BASE_URL))\s*=\s*(.+)$', line.strip())
    if m and m.group(3).strip().strip('"\''): mine[m.group(1)] = m.group(3).strip().strip('"\'')
out = []
for line in open(sys.argv[2], encoding='utf-8').read().splitlines():
    k = line.split('=', 1)[0]
    out.append(f'{k}={mine.pop(k)}' if k in mine else line)
out += [f'{k}={v}' for k, v in mine.items()]
open(sys.argv[2], 'w', encoding='utf-8', newline='\n').write('\n'.join(out) + '\n')
print(f'keys and model names copied: {len([k for k in out if "_API_KEY=" in k and not k.endswith("=")])} key(s)')
PY
# The run's database is new (down -v first), so everything in it is this run:
# count from the beginning rather than from this computer's clock, which can
# differ from the Docker clock.
STARTED=1970-01-01T00:00:00Z
sed -i 's/^N8N_PORT=.*/N8N_PORT=5692/; s/^ENGINE_PORT=.*/ENGINE_PORT=3012/; s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=kit-real-test/; /^ENGINE_PRACTICE=/d' "$T/engine/.env"
printf 'RUN_LIMIT_USD=%s\nRUN_STARTED_AT=%s\n' "$LIMIT" "$STARTED" >> "$T/engine/.env"

echo "Starting the engine (about a minute)"
docker compose -f "$T/engine/docker-compose.yml" -p $P down -v >/dev/null 2>&1
docker compose -f "$T/engine/docker-compose.yml" -p $P up -d >/dev/null 2>&1 || { echo "docker compose failed"; exit 1; }
for i in $(seq 1 120); do docker logs ${P}-engine-1 2>&1 | grep -q "Engine ready" && break; sleep 2; done
docker logs ${P}-engine-1 2>&1 | grep -q "Engine ready" || { echo "The engine did not start:"; docker logs ${P}-engine-1 2>&1 | tail -20; exit 1; }

echo "Which models can run (a free check, no AI call)"
E node chain.js --check 2>&1 | sed 's/^/  /'

U="--subject science --unit grade_7_t1_forces"
D=01_curriculum/science/units/grade_7_t1_forces
O=06_outputs/real_run/science_grade_7_t1_forces
L="--teacher real_run"
REPORT="$T/real_run_report.md"
printf '| Part | Model | Cost (US$) | Checks failed |\n|---|---|---|---|\n' > "$REPORT"
failed_parts=0

# One part through the engine: its model, cost and failed checks.
part() {
  local name="$1"; shift
  local out; out=$(E "$@" 2>&1)
  local model cost fails
  model=$(echo "$out" | grep -oE '^Made [^ ]+ with [^ ]+' | head -1 | awk '{print $4}')
  cost=$(echo "$out" | grep -oE 'for \$[0-9]+\.[0-9]+' | head -1 | grep -oE '[0-9]+\.[0-9]+')
  fails=$(echo "$out" | grep -E '^\s+FAIL\s' | sed -E 's/^\s+FAIL\s+//' | tr '\n' ';' | sed 's/;$//')
  if [ -z "$model" ]; then
    echo "  $name: NOT MADE: $(echo "$out" | head -3 | tr '\n' ' ')"
    printf '| %s | not made | 0 | %s |\n' "$name" "$(echo "$out" | head -1 | tr '|' '/')" >> "$REPORT"; failed_parts=$((failed_parts+1)); return 1
  fi
  echo "  $name: $model, \$$cost${fails:+, FAILED: $fails}"
  printf '| %s | %s | %s | %s |\n' "$name" "$model" "$cost" "${fails:-none}" | sed 's/|  |/| none |/' >> "$REPORT"
  [ -z "$fails" ] || failed_parts=$((failed_parts+1))
}
approve() { E node approve.js "$1" --by "Real run" >/dev/null 2>&1; }

echo "Every part, once"
E node library.js reindex >/dev/null 2>&1
part "Unit outline"        node step.js outline --subject science --grade "Grade 7" --term 1 --topic Forces; approve $D/1_outline.md
part "Lesson sequence"     node step.js sequence $U;     approve $D/2_sequence.md
part "Assessment"          node step.js assessment $U;   approve $D/3_assessment.md
part "Rubric"              node step.js rubric $U;       approve $D/3_rubric.md
part "Lesson plan (3)"     node step.js lesson $U --lesson 3 $L; approve $O/L03_lesson.md
part "Worksheet"           node step.js worksheet $U --lesson 3 $L
part "Slides"              node step.js slides $U --lesson 3 $L
part "Teacher notes"       node step.js notes $U --lesson 3 $L
if E node -e 'const s=require("./step.js");const k=require("./lib/kit.js");process.exit(s.hasPractical(k.read(process.argv[1]))?0:1)' "$O/L03_lesson.md"; then
  part "Practical set-up"  node step.js setup $U --lesson 3 $L
else
  echo "  Practical set-up: lesson 3 has no practical, so none is made"; printf '| Practical set-up | none needed | 0 | lesson 3 has no practical |\n' >> "$REPORT"
fi
part "Order list (term 1)" node step.js order_list --term 1
LOADED=$(E node curriculum.js load --subject chemistry --from 02_sources/sample_guide.pdf 2>&1)
echo "  Curriculum loader: $(echo "$LOADED" | grep -E 'Wrote|framework.md|FAIL|Refused|wrong' | head -3 | tr '\n' ' ')"
LFAILS=$(echo "$LOADED" | grep -E '^\s+FAIL' | sed -E 's/^\s+FAIL\s+//' | tr '\n' ';' | tr '|' '/' | sed 's/;$//')
printf '| Curriculum loader | %s | %s | %s |\n' "$(echo "$LOADED" | grep -oE 'with [^ ]+' | head -1 | cut -c6-)" "$(echo "$LOADED" | grep -oE '\$[0-9]+\.[0-9]+' | head -1 | tr -d '$')" "${LFAILS:-none}" >> "$REPORT"
echo "  Student feedback: skipped. The sample school allows only a local model for student work (00_school/student_work.md), and none runs here."
printf '| Student feedback | skipped | 0 | the sample school allows only a local model for student work |\n' >> "$REPORT"
echo "  Library search: $(E node library.js search ferry --subject science 2>&1 | head -1)"
echo "  Check a file: $(E node check.js $O/L03_lesson.md 2>&1 | tail -1)"
echo "  Export to planner: $(E node export.js $O/L03_lesson.md 2>&1 | head -1)"

TOTAL=$(docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select round(coalesce(sum(cost_usd),0)::numeric, 4) from ai_calls" | tr -d ' ')
CALLS=$(docker exec ${P}-postgres-1 psql -U school_ai -d school_ai -tAc "select count(*) from ai_calls where ok" | tr -d ' ')
echo
echo "Total: US\$$TOTAL in $CALLS answered AI call(s) (the limit was US\$$LIMIT)."
printf '\nTotal: US$%s in %s answered AI call(s); limit US$%s.\n' "$TOTAL" "$CALLS" "$LIMIT" >> "$REPORT"
echo
echo "The report:"
cat "$REPORT"
[ -n "${REPORT_TO:-}" ] && cp "$REPORT" "$REPORT_TO" && echo "(also copied to $REPORT_TO)"
echo
if [ $failed_parts -eq 0 ]; then echo "Every part was made and passed its checks."; else echo "$failed_parts part(s) were not made or failed a check: see above."; fi

#!/usr/bin/env bash
# Import every n8n workflow in engine/workflows/ and publish the ones n8n can
# run by themselves (forms and schedules), then restart n8n so they answer.
#
#   bash engine/n8n_setup.sh            (from the kit folder, with the engine running)
#
# Safe to run again after an update: each workflow is imported over its old
# copy (same id). That also undoes changes made to these workflows inside n8n
# (a schedule's time, values typed into "Fill these in"), and publishes again a
# job you had switched off. The admin's workflows (school setup, invite a
# teacher, load a curriculum) are imported but not published: run them from
# the n8n editor.
#
# For another Docker project name, set COMPOSE_PROJECT_NAME first.
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -u
# Work from this folder and name the compose file relatively: on Windows (Git
# Bash) a /c/... path given to docker isn't understood.
cd "$(dirname "$0")" || exit 1
DC=(docker compose -f docker-compose.yml)
# Inside the n8n container, keep /workflows as it is (Git Bash would rewrite it).
in_n8n() { MSYS_NO_PATHCONV=1 "${DC[@]}" exec -T n8n "$@" </dev/null; }

if ! ERR=$("${DC[@]}" config -q 2>&1); then
  echo "Couldn't read engine/docker-compose.yml: $ERR"
  exit 1
fi
if ! in_n8n true >/dev/null 2>&1; then
  echo "n8n isn't running. Start the engine first: docker compose -f engine/docker-compose.yml up -d"
  exit 1
fi

# Each workflow's id, name, and whether n8n can publish it (it has a form,
# webhook or schedule trigger), read from the files inside the n8n container.
LIST=$(in_n8n node -e '
  const fs = require("fs");
  for (const f of fs.readdirSync("/workflows").filter(f => f.endsWith(".json")).sort()) {
    const w = JSON.parse(fs.readFileSync("/workflows/" + f, "utf8"));
    const live = w.nodes.some(n => /formTrigger|webhook|scheduleTrigger/.test(n.type));
    console.log([f, w.id, live ? "publish" : "editor", w.name].join("\t"));
  }') || { echo "Couldn't read the workflows in /workflows."; exit 1; }

fail=0
while IFS=$'\t' read -r file id mode name; do
  [ -n "$file" ] || continue
  if ! in_n8n n8n import:workflow --input="/workflows/$file" >/dev/null 2>&1; then
    echo "  FAILED to import  $name ($file)"; fail=1; continue
  fi
  if [ "$mode" = publish ]; then
    if in_n8n n8n publish:workflow --id="$id" >/dev/null 2>&1; then
      echo "  imported and published  $name"
    else
      echo "  imported, NOT published  $name"; fail=1
    fi
  else
    echo "  imported (run it from the n8n editor)  $name"
  fi
done <<< "$LIST"

echo "Restarting n8n so the forms and schedules answer..."
if ! "${DC[@]}" restart n8n >/dev/null 2>&1; then echo "n8n didn't restart. Try: docker compose -f engine/docker-compose.yml restart n8n"; exit 1; fi
up=0
for i in $(seq 1 60); do
  if in_n8n wget -qO- http://localhost:5678/healthz >/dev/null 2>&1; then up=1; break; fi
  sleep 2
done
if [ $up -ne 1 ]; then
  echo "n8n didn't come back after the restart. Look at: docker compose -f engine/docker-compose.yml logs n8n"
  exit 1
fi
if [ $fail -ne 0 ]; then echo "Some workflows were not set up: see above."; exit 1; fi
PORT=$(grep -E '^N8N_PORT=' .env 2>/dev/null | cut -d= -f2 | tr -d '\r')
echo "Done. The forms are at http://localhost:${PORT:-5678}/form/<name> (give them a few seconds after a restart); the admin's workflows are in the n8n editor."

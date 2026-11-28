# Hosting the engine for a school (Level 3)

**For whoever looks after the school's servers (question D8).** Do Level 1,
and ideally Level 2 on one laptop, for one course first. Host it for everyone
only once it has made something a teacher actually taught.

## What runs

Three containers, defined in `engine/docker-compose.yml`:

| Container | What it is | Holds |
|---|---|---|
| `postgres` | PostgreSQL 16 | approvals, runs and the cost of every AI call (volume `postgres_data`) |
| `engine` | Node 22 running `engine/gen/` | nothing of its own; reads and writes the kit folder mounted at `/kit` |
| `n8n` | n8n 2.28.6 | its own accounts and workflows (volume `n8n_data`) |

The **kit folder** is the school's real data: `00_school/` to `06_outputs/`.
It's plain files, so back it up and version it like any shared drive.

A small machine is enough: 2 CPU cores, 4 GB RAM, 10 GB disk. The AI runs at
the providers, not on your server.

## Where to run it

| Option | Good for | Watch out for |
|---|---|---|
| A school server or NAS with Docker | Most schools | Make sure it stays on during school hours |
| A small cloud machine | Schools without on-site servers | The kit folder then lives in the cloud: check your data policy |
| One teacher's laptop | A pilot | Only that teacher can use the teacher page |

## Before anyone else can reach it: sign-in

**The teacher page has its own sign-in:** people join only by a one-use
invite link from the admin, passwords are stored scrypt-hashed, and sessions
last 12 hours. To sign someone out at once and stop them signing in:
`docker compose -f engine/docker-compose.yml exec engine node users.js disable "Name"`, or Disable on the Admin page. That
is enough for a school's own computer or network. It is **not** enough for the
open internet: there's no rate limit on sign-in attempts and no two-factor
sign-in. That's why `docker-compose.yml` publishes it on `127.0.0.1` only.
Before you open it beyond this computer:

1. Put it behind a reverse proxy that requires sign-in. For example, Caddy
   or nginx with your school's single sign-on (through `oauth2-proxy`), or at
   minimum basic authentication over HTTPS.
2. Or reach it only over a VPN (for example Tailscale or WireGuard) that
   staff already use.
3. Only then change `127.0.0.1:` in the `ports` lines to the address the
   proxy reaches it on.

n8n has its own sign-in: the first person to open it creates the owner
account. Create accounts for colleagues from n8n's settings.

n8n talks to the engine on a second, **internal port (3001)** that is never
published: only containers on the engine's Docker network can reach it, and
what n8n makes is recorded as "(via n8n)". n8n's own form pages are public to
anyone who can reach n8n's port, so keep that port on `127.0.0.1` or behind
the same proxy.

## Keys and spending

- Keys live only in `engine/.env` on the server. Make it readable by the
  service account alone (`chmod 600` on Linux).
- Name one budget holder (question D6). They set `MONTHLY_LIMIT_USD` and a
  matching limit on every provider's website. The provider's limit is the one
  that actually stops charges.
- Use only the providers your school's policy allows. Remove the others from
  `engine/config/model_chain.json`.
- Spend is logged per call: `docker compose -f engine/docker-compose.yml exec engine node status.js`.

## Privacy

- **No student data goes in the kit folder.** Not names, grades, reports or
  photos. Learning needs are written in general terms only.
- The AI providers receive the school layer, curriculum files and the
  request. Check each provider's data terms (training, retention, region)
  against your school's policy before adding its key.

## Backups

The engine backs up its database every night once the **Nightly backup** n8n
job is imported (`engine/workflows/nightly_backup.json`), or by hand:

```bash
docker compose -f engine/docker-compose.yml exec engine node admin.js backup
```

Backups go to the engine's own Docker volume (`backups`, at `/backups` inside
the engine), never into the kit folder, because a school may share that
folder. The newest 14 are kept (`BACKUP_KEEP` in `engine/.env`), and they never
hold student work. **They hold password hashes**, so only the engine can read
them. To keep a copy off the computer, copy them to a private place (not the
shared kit folder):

```bash
docker compose -f engine/docker-compose.yml cp engine:/backups <a private folder>
```

Back up the kit folder itself with your normal file backups: the school's
files live there, not in the database. To restore from a copy, put the file
back first: `docker compose -f engine/docker-compose.yml cp <file> engine:/backups/`.

To restore one (it replaces the database's contents, and everyone signs in
again):

```bash
docker compose -f engine/docker-compose.yml exec engine node admin.js backups
```

```bash
docker compose -f engine/docker-compose.yml exec engine node admin.js restore school_ai_<date>.json.gz --yes
```

Then rebuild library search: `docker compose -f engine/docker-compose.yml exec engine node library.js reindex --force`. A full
database copy is still possible with `pg_dump` from the postgres container.
**Never run `docker compose down -v`**: the `-v` deletes the database volume,
and every approval with it.

## Several teachers at once

The engine makes one step at a time and queues the rest, so two teachers
can't overwrite each other's files. Each step takes one to three minutes. If
a department works at the same time and the queue gets long, run one engine
per department, each with its own kit folder.

## Updating

Images are pinned to exact versions in `docker-compose.yml`. To update, change
the version deliberately, back up first, then run:

```bash
docker compose -f engine/docker-compose.yml pull
docker compose -f engine/docker-compose.yml up -d
```

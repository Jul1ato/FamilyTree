<p align="center">
  <img src="docs/github/logo.png" width="72" alt="Stamboom mark: two ancestors above one descendant">
</p>

<h1 align="center">Stamboom</h1>

<p align="center">
  <strong>A private family tree for families who actually use it.</strong><br>
  Invite-only. Dutch, English, and Polish.<br>
  Pedigree, archive research, sources, photos, and collaboration — with the family data kept out of git.
</p>

<p align="center">
  <a href="https://app.stamboom.xyz">Live app</a> ·
  <a href="https://app.stamboom.xyz/login">Sign in</a> ·
  <a href="#getting-started">Run locally</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs" alt="Next.js 15">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3FCF8E?logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
</p>

<p align="center">
  <img src="docs/github/login.png" alt="Stamboom sign-in: Google or email, English / Dutch / Polish" width="720">
</p>

Access is by invitation. There is no public tree in this repository.

## What you can do

| | |
| --- | --- |
| **Tree** | Pan-and-zoom pedigree built for large families, not a toy demo. Person pages, partners, print. |
| **Research** | Archive search, record hints, sourced facts, and a workspace to accept or reject finds. |
| **Evidence** | Citations, original scans, History notes that explain *what changed and why*. |
| **Family** | Photos, albums, captions, 3D portraits, and Weerzien — talk with someone who has died, from the sources you already keep. |
| **Together** | Invites, roles, inbox, discussions, presence, weekly digest. Members see a family, not a spreadsheet. |
| **Careful** | Medical notes behind MFA and encryption. Trash with restore. GEDCOM export. Branch sharing without handing over the whole tree. |

Ask AI is on the tree, not a chatbot bolted on the side. It proposes edits; people still confirm them.

## How it is built

```mermaid
flowchart LR
  subgraph clients [Clients]
    Web[Next.js app]
    CLI[HZB / GEDCOM importer]
  end
  subgraph data [Supabase]
    Auth[Auth + WebAuthn MFA]
    DB[(Postgres + RLS)]
    Storage[Private storage]
  end
  subgraph optional [Optional services]
    AI[Anthropic / OpenAI]
    Mail[Resend]
    Redis[Upstash]
  end
  Web --> Auth
  Web --> DB
  Web --> Storage
  CLI --> DB
  Web -.-> AI
  Web -.-> Mail
  Web -.-> Redis
```

Every family row is scoped by tree membership. The service role stays on the server. Losing a client never means losing the database: encrypted dumps live in a **separate private** repository, not here.

## Repository

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The product: UI, APIs, auth, research, reunion. |
| [`apps/importer`](apps/importer) | CLI that loads a `.hzb` backup into Supabase. |
| [`packages/hzb-parser`](packages/hzb-parser) | Haza-Data parser, shared by the app and the importer. |
| [`packages/gedcom`](packages/gedcom) | GEDCOM 5.5.1 reader/writer with a hostile-input test corpus. |
| [`supabase/`](supabase) | Schema, RLS, RPCs, migrations. |
| [`.github/workflows/`](.github/workflows) | CI, deploy, keepalive. |

Production people, photos, and medical files are **not** in this git history. Keep your own `.hzb` / `.ged` outside the working tree (see `.gitignore`).

## Getting started

```bash
cp .env.example .env.local   # Supabase URL and keys — never commit this
# Apply supabase/migrations to a local or hosted project
# (see supabase/README.md)

cd apps/web
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Sign-in, invites, and tree data all go through that Supabase project.

Import a backup you already have (the file stays on your machine):

```bash
cd apps/importer
npm install
npm run import -- /absolute/path/to/backup.hzb
```

## Security posture

- **Row Level Security** on family data; medical rows also require a second factor.
- **WebAuthn** security keys and authenticators, not SMS.
- **AES-256-GCM** for medical document files before they reach storage.
- Rate limits on auth and expensive AI routes.
- Invite-only signup. The live app does not harvest a public family graph.

If you fork this, treat `SUPABASE_SERVICE_ROLE_KEY` as a root password. It never belongs in `NEXT_PUBLIC_*`.

## This repository

The application source is public so the work can be read and forked. Family data is not in git. Keep living people's records, photos, and backups out of any fork you publish.

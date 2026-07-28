# Family Tree

A private, self-hosted family tree app: import genealogical data from HZB
(Haza-Data) backup files, browse an interactive pedigree, and manage
access per tree with invites and roles.

## Structure

- `apps/web` — the Next.js app (UI, auth, Supabase RLS-backed data access).
- `apps/importer` — CLI (`ft-import`) that parses `.hzb` backups and loads
  them into Supabase.
- `packages/hzb-parser` — the HZB file-format parser, shared by the web
  app and the importer.
- `supabase/` — Postgres schema, RLS policies, and migrations. See
  [supabase/README.md](supabase/README.md) for local dev setup.
- `.github/workflows/` — CI (audit/typecheck/lint), Supabase keepalive
  ping, and Vercel deploy. See
  [.github/workflows/README.md](.github/workflows/README.md).

## Getting started

```bash
cp .env.example .env.local   # fill in Supabase project URL/keys
cd apps/web
npm install
npm run dev
```

The app expects a Supabase project with the schema in `supabase/`
applied — see [supabase/README.md](supabase/README.md) to run one
locally via the Supabase CLI, or point `.env.local` at a hosted project.

## Importing data

```bash
cd apps/importer
npm install
npm run import -- <path-to-backup.hzb>
```

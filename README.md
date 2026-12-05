# Bot Fleet Check

Import `bot_details.xlsx`, compare every bot with baseline 1.0, keep each import as a snapshot in Postgres, and see what changed between imports.

Stack: Next.js 14 (App Router, plain JavaScript), Prisma 5, Postgres. No login.

## Run it

1. Create a Postgres database (Neon, Supabase or Vercel Postgres, free plans are enough).
2. `cp .env.example .env` and paste the connection string into `DATABASE_URL`.
3. `npm install`
4. `npm run db:push` (creates the tables)
5. `npm run dev`, then open http://localhost:3000

## Deploy on Vercel

1. Push this folder to a Git repo and import it in Vercel (framework: Next.js).
2. Add the environment variable `DATABASE_URL` (use the pooled connection string).
3. Run `npm run db:push` once from your computer with the same `DATABASE_URL` in `.env`.
4. Deploy. The build runs `prisma generate && next build`.

## How it works

- **Import** reads the xlsx in the browser (the 24 MB sheet is streamed, nothing large is uploaded). Only the columns the app uses are sent to `/api/imports`.
- Each import is **appended** as a new snapshot (`Import` + one `BotSnapshot` per bot). Nothing is overwritten.
- Before saving, the Import page compares the new file with the latest saved import and shows: version moves grouped by "N bots went A -> B", status changes (for example ready -> dead_bot), new bots and every change bot by bot. Bots that are in the database but not in the new sheet are ignored.
- A bot that is `dead_bot` in either import only reports its status (its other values are blank anyway).
- **History and compare** lets you compare any two imports. **Analysis** shows the spread of versions and values plus a trend over time. **/bots/ID** shows one bot's timeline.
- **Settings** holds the baselines (editable) and extra columns to track, for example `fw.hardware.basic.max_speed`. Extra columns are read from the next import onwards.

## Files

- `lib/parse.js` streaming xlsx/csv reader, `lib/analysis.js` baseline check and distributions, `lib/diff.js` import comparison, `lib/xlsx-export.js` Excel report, `lib/service.js` all database work.
- `prisma/schema.prisma` tables: `Import`, `BotSnapshot`, `Setting`.

## Notes

- Amber cells mean "differs from what most bots of that type show". The lidar, camera and obs_error_time settings have no expected values, so the most common value is the reference.
- Vercel limits a request body to 4.5 MB. A normal import (about 156 bots) is a few hundred KB.

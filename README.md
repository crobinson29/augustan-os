# ATLAS OS

**Advanced Technology & Logistics Automation System**: an AI-powered business operating system.
The current goal is **ATLAS V1**, a financial intelligence and business management app.

## Run it on your computer

You need Node.js (LTS) and PostgreSQL running locally, plus a `.env` file in this folder
with `DATABASE_URL` pointing at the `atlas` database (the file is private and never
committed).

```powershell
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Then open http://localhost:3000 in your browser.

## Database commands

- `npm run db:migrate`: apply database changes after editing `prisma/schema.prisma`
  (add `-- --name what_changed` when you make a new change)
- `npm run db:seed`: add demo data (a demo company with four shops)
- `npm run db:studio`: browse and edit the database in your web browser

## Folders

| Folder | What goes there |
|---|---|
| `src/app` | Pages and screens (one folder per page) |
| `src/components` | Reusable screen pieces |
| `src/lib` | Shared logic (money math, database connection) |
| `src/modules/finance` | V1 accounting, ledgers, reports, models |
| `src/modules/operations` | V1 business management |
| `prisma` | Database layout (coming soon) |
| `tests` | Automatic checks |
| `docs` | Notes, decisions, roadmap |

## Useful commands

- `npm run dev`: start the app while developing
- `npm run build`: check that the app builds for production
- `npm run lint`: check the code for common mistakes
- `npm test`: run the automatic checks once (`npm run test:watch` re-runs them as you edit)

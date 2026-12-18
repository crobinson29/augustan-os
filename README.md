# ATLAS OS

**Advanced Technology & Logistics Automation System**: an AI-powered business operating system.
The current goal is **ATLAS V1**, a financial intelligence and business management app.

## Run it on your computer

```powershell
npm install
npm run dev
```

Then open http://localhost:3000 in your browser.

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

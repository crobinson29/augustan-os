# prisma

The database: PostgreSQL through Prisma 7.

- `schema.prisma`: every table. The generated client goes to `src/generated/prisma`.
- `migrations/`: one folder per change, applied in order with `npm run db:migrate` (locally) or on each deploy.
- `seed.ts` and `demo-*.ts`: the fictional Demo Creamery Group (`npm run db:seed`, safe to run twice; `npm run db:reset-demo` rebuilds only the demo).

After editing `schema.prisma`: `npm run db:migrate -- --name what_changed`, then restart `npm run dev`.

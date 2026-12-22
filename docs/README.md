# docs

Notes and decisions about Augustan OS: architecture, the technology stack and why we chose it, and the roadmap.

- [V1 plan](V1-plan.md): goals, audience, positioning and milestones for Augustan V1
- [Deploy guide](DEPLOY.md): putting the app online (Vercel Hobby and Neon free), Stripe and platform admin set-up
- [Sample files](samples/): example bank, POS and bill files for trying the imports

## Roadmap

1. **V1 — Financial intelligence & business management** (current)
2. AI and general research capabilities
3. Company databases and internal knowledge
4. Automated workflows and AI agents
5. Enterprise integrations and security

## Stack

Next.js (App Router) + TypeScript, Tailwind CSS, PostgreSQL through Prisma, Better Auth for sign-in
(email and password), our own SVG charts (no chart library), Vitest for tests. Hosted on Vercel with a
Neon database. See the stack table in [CLAUDE.md](../CLAUDE.md).

# Putting Augustan online (Vercel + Neon)

About an hour, once. You create the accounts and enter payment details; everything else is
already set up in the code. Steps marked **(you)** happen in a web browser.

| Piece | What it does | Cost |
|---|---|---|
| **GitHub** (private repository) | Keeps a backup of the code; Vercel builds from it | Free |
| **Neon** | The online database (PostgreSQL), with backups | Free to start; about $19/month later |
| **Vercel** | Runs the app at a web address | Free to try; **Pro $20/month** once real business use starts (the free plan is for non-commercial use) |

## What's already done in the code

- **Invite only.** Open sign-up is off unless `ALLOW_SIGNUP="true"` (only set on your computer).
  Admins add people in **Settings → Add a person**; Augustan shows a temporary password once.
- **Change password** link at the bottom of the menu.
- **Database updates run by themselves.** Each production deploy runs `prisma migrate deploy`
  first (`scripts/vercel-build.mjs`); preview deploys never touch the database.
- **Security headers** on every page (no embedding in other sites, HTTPS only).
- **No one-click demo online.** The "Try the demo" button only exists on your computer.

## 1. Put the code on GitHub (you, ~10 min)

1. On github.com, click **New repository**. Name: `augustan-os`. Choose **Private**. Don't add a README.
2. In a terminal in the project folder, run these (use the address GitHub shows you):

```powershell
git remote add origin https://github.com/crobinson29/augustan-os.git
```

```powershell
git push -u origin main
```

A browser window asks you to sign in to GitHub the first time. `.env` (your passwords) is
never uploaded: it's in `.gitignore`.

## 2. Create the database on Neon (you, ~10 min)

1. Sign up at **neon.tech** (signing in with GitHub is easiest).
2. **Create project**: name `augustan`, Postgres version **17 or newer**, region **AWS US East (N. Virginia)**
   (next to Vercel's servers, so pages load fast).
3. On the project dashboard, click **Connect**. You need two addresses:
   - **Pooled** (the host name contains `-pooler`): this is `DATABASE_URL`.
   - **Direct** (turn the "Connection pooling" switch off): this is `DIRECT_URL`.
4. Keep them somewhere private for the next steps (a password manager is ideal). They contain
   the database password: don't paste them into chats or emails.

## 3. Create the app on Vercel (you, ~15 min)

1. Sign up at **vercel.com** with GitHub. Click **Add New → Project** and import `augustan-os`.
2. Before clicking Deploy, open **Environment Variables** and add these (Production + Preview):

| Name | Value |
|---|---|
| `DATABASE_URL` | Neon's **pooled** address |
| `DIRECT_URL` | Neon's **direct** address |
| `BETTER_AUTH_SECRET` | A **new** random secret (see below). Don't reuse the one in your `.env`. |
| `BETTER_AUTH_URL` | `https://augustan-os.vercel.app` (the address Vercel gives the project; fix it after step 3 if it differs) |
| `DEMO_USER_PASSWORD` | Only if you want the demo online: a **new** long password, different from your computer's |

Make a new secret by running this and copying what it prints:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

**Don't** add `ALLOW_SIGNUP`. Leaving it out is what makes the online version invite only.

3. Click **Deploy**. The build creates the database tables, then builds the app (about 2 minutes).
   If the web address isn't the one you put in `BETTER_AUTH_URL`, change that variable and click
   **Redeploy**.

## 4. Make the first login (you + a command, ~5 min)

Open the site: it should show the sign-in page. Sign-up says "invite only", which is correct.
Create the first login (you) from your computer, pointing at the **online** database. Paste
Neon's **direct** address between the quotes in the first command:

```powershell
$env:DATABASE_URL = "PASTE-NEON-DIRECT-ADDRESS-HERE"
```

```powershell
npm run user:create -- --name "Your Name" --email you@example.com
```

It prints a temporary password once. Sign in on the website, set up the organization (your
father's company), then **Change password** at the bottom of the menu. Close the terminal
afterwards so the online address doesn't linger.

To add your father: **Settings → Add a person**, role **Owner**. Give him the temporary
password in person or by phone, not by email.

## 5. Optional: the demo company online

Lets you show Augustan to people with fake data. It's a separate organization, so it never sees
real companies. In a **new** terminal, with the direct address and the same demo password you
put in Vercel:

```powershell
$env:DATABASE_URL = "PASTE-NEON-DIRECT-ADDRESS-HERE"; $env:DEMO_USER_PASSWORD = "SAME-AS-IN-VERCEL"
```

```powershell
npm run db:seed
```

The demo login is `demo@augustan.test` with that password. Don't give it to anyone you wouldn't
show the demo to: they can change the demo company's data.

## Day to day

- **Updating the site:** commit, then `git push`. Vercel rebuilds and updates the database by itself.
- **Backups:** Neon keeps a restore history; the free plan's is short, paid plans keep longer.
  Before your father relies on it, move to a paid plan, or ask me to add a nightly export.
- **If a deploy fails:** Vercel → the project → **Deployments** → the red one → **Build Logs**.
  The site keeps running the previous version until a build succeeds.

## Still to do later

- **Password reset by email** (needs an email service such as Resend; free for low volumes).
  Until then, an admin can't reset a password, so keep a second owner on every organization.
- **Your own address** (e.g. `app.augustan-os.com`, about $12/year): add it in Vercel → Domains,
  then update `BETTER_AUTH_URL`.
- Removing people and changing their roles from Settings.

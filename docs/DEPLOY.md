# Putting Augustan online (Vercel + Neon)

About 45 minutes, once. You create the accounts and paste the secrets into their websites;
everything else is already set up in the code. Steps marked **(you)** happen in a web browser.

| Piece | What it does | Cost |
|---|---|---|
| **GitHub** (private repository `crobinson29/augustan-os`) | Keeps the code; Vercel builds from it | Free (already done) |
| **Neon** | The online database (PostgreSQL) | Free plan: 0.5 GB, plenty for years of one business |
| **Vercel** | Runs the app at a web address, plus the nightly Toast fetch | Hobby plan: free |

Vercel's Hobby plan is meant for personal and non-commercial use. We're using it while
Augustan earns nothing; move to Pro ($20/month) once it does.

## What's already done in the code

- **Invite only.** Open sign-up is off unless `ALLOW_SIGNUP="true"` (only on your computer).
  Admins add people in **Settings → Add a person**; Augustan shows a temporary password once.
- **Database updates run by themselves.** Each production deploy runs `prisma migrate deploy`
  first (`scripts/vercel-build.mjs`); preview deploys never touch the database.
- **Everyone sees "Updating" during a deploy.** The production build signs everyone out and
  shows an "Updating" page (sign-in shut) until the new version is serving, then sign-in opens
  again by itself. If the build fails, the old version comes back. A stuck flag clears after 30 minutes.
- **Nightly Toast fetch** at 11:00 UTC (5 am Chicago in winter, 6 am in summer), set in
  `vercel.json`. It only runs when `CRON_SECRET` is set, and only for companies that saved a Toast
  connection on **Settings → POS Connection**.
- **Security headers** on every page, strong passwords, lockout after 5 wrong passwords.
- **No demo online.** The "Try the demo" button only exists on your computer, and the online
  database never gets the demo company.

Rehearsed on 2026-12-19 against a brand-new empty database with the production build: all
database updates applied, the first login, company setup and the nightly job's lock worked.

## 1. Create the database on Neon (you, ~10 min)

1. Sign up at **neon.tech** (signing in with GitHub is easiest). Choose the **Free** plan.
2. **Create project**: name `augustan`, Postgres version **17 or newer**, region
   **AWS US East (N. Virginia)** (next to Vercel's servers, so pages load fast).
3. On the project dashboard, click **Connect**. You need two addresses:
   - **Pooled** (the host name contains `-pooler`): this is `DATABASE_URL`.
   - **Direct** (turn the "Connection pooling" switch off): this is `DIRECT_URL`.
4. Keep them in a password manager. They contain the database password: don't paste them
   into chats, emails or files in the project folder.

## 2. Create the app on Vercel (you, ~15 min)

1. On vercel.com (Hobby), click **Add New → Project** and import `augustan-os` from GitHub.
2. Before clicking Deploy, open **Environment Variables** and add these (environment:
   **Production** only):

| Name | Value |
|---|---|
| `DATABASE_URL` | Neon's **pooled** address |
| `DIRECT_URL` | Neon's **direct** address |
| `BETTER_AUTH_SECRET` | A **new** random secret (command below). Not the one in your `.env`. |
| `BETTER_AUTH_URL` | `https://augustan-os.vercel.app` (fix it after step 3 if Vercel gives a different address) |
| `CRON_SECRET` | Another **new** random secret (same command, run again) |

Toast's details are **not** environment variables: each company enters them on the website (step 4).
Keep `BETTER_AUTH_SECRET` the same once set: it also locks the saved Toast credentials, so changing it
means typing them in again.

Make each secret by running this and copying what it prints:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

**Don't** add `ALLOW_SIGNUP`, `DEMO_USER_PASSWORD` or `ANTHROPIC_API_KEY`. Leaving them out keeps
the site invite only, without the demo, and without paid AI.

3. Click **Deploy**. The build creates the database tables, then builds the app (about 2 minutes).
   If the address isn't the one you put in `BETTER_AUTH_URL`, change that variable, then
   **Deployments → ⋯ → Redeploy**. (A wrong `BETTER_AUTH_URL` makes sign-in fail.)

## 3. Make the first login and set up the company (you + a command, ~10 min)

Open the site: it should show the sign-in page, and Create account says "invite only".

Create your own login from your computer, pointing at the **online** database. Paste Neon's
**direct** address between the quotes:

```powershell
$env:DATABASE_URL = "PASTE-NEON-DIRECT-ADDRESS-HERE"
```

Then this (with your name and the company email):

```powershell
npm run user:create -- --name "Your Name" --email you@example.com
```

It prints a temporary password once. Close that terminal afterwards so the online address
doesn't linger. Then on the website:

1. Sign in, and set up the organization the same way you did on your computer: the
   organization name, the company (the LLC), the **Food & beverage franchise** chart of accounts, and the
   four shops, one per line. (The company on your computer has no transactions yet, so
   starting fresh online loses nothing.)
2. **Change password** at the bottom of the menu.
3. **Settings → Add a person**: your father, role **Owner**. Give him the temporary password in
   person or by phone, not by email or text. He changes it after signing in.
4. Enter the franchise fee rates (**Franchise fees**) and the opening balances as of
   Nov 30, 2025 (**Chart of accounts → Opening balances**).

## 4. Connect Toast (when the credentials arrive)

1. Signed in as an Owner or Admin, open **Settings → POS Connection** → **1. Connection**. Type the
   API hostname, the shops' time zone, and the client ID and secret from Toast Web (type them straight
   into the page: never in email, chat or a file). **Save**, then **Test connection**. The secret is
   never shown again; to change one, type just that one.
2. Paste each shop's restaurant GUID, then fetch from the first day you want (at most 31 days at a time).
3. From then on the nightly fetch adds yesterday by itself (and catches up on up to 14 missed
   days). Vercel → the project → **Settings → Cron Jobs** shows each run.

## 5. Turn on subscriptions (Stripe test mode, when you're ready)

Billing stays **off** until both Stripe variables are set: every division is open, as before.
Organizations that existed when billing was added (yours, your dad's) are **pilots**: free
forever, never asked for a card. Stripe test mode costs nothing and moves no real money.

1. Make a free account at stripe.com. Stay in **Test mode** (the toggle at the top).
2. **Developers → API keys**: copy the **Secret key** (starts with `sk_test_`). Don't paste it in
   chat or email.
3. In Vercel: Project → Settings → Environment Variables → add `STRIPE_SECRET_KEY` (Production)
   with that key.
4. Stripe: **Developers → Webhooks → Add endpoint**. Address:
   `https://<your site>/api/stripe/webhook`. Events: `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy its
   **Signing secret** (`whsec_…`) into Vercel as `STRIPE_WEBHOOK_SECRET`.
5. Stripe: **Settings → Billing → Customer portal**: click **Save** once (this turns on the page
   "Manage billing" opens).
6. Redeploy in Vercel (Deployments → ⋯ → Redeploy) so the new variables are read.

Try it with a new account: sign up → set up the organization → **Choose a plan** → Subscribe →
Stripe's test card `4242 4242 4242 4242`, any future date, any CVC → back on Select a division
with Finance open. Augustan makes the Stripe product and the $25/month price itself the first time.
Live keys (`sk_live_`, real money) later: same steps outside Test mode; prices are made again.

## 6. Platform admin (division prices)

`/platform` is only for you: add `PLATFORM_ADMIN_EMAILS` in Vercel's environment variables with the
email you sign in with (several: separate with commas), then redeploy. Everyone else gets "not found".
A link appears on Select a division. Enter each division's monthly costs there; it shows the price the
rule gives (2.5 × cost per paying subscriber, rounded up to a dollar, at least $25) and changes nothing
until you click **Apply new price**. Existing subscribers are emailed first and move at their first
renewal at least 30 days later: until an email service is set up, they stay on their old price.

## 7. Email (Resend, free)

Needed for emailing pay stubs (while direct deposit is live) and the 30-day price notices. Resend's free plan
sends 3,000 emails a month (100 a day) and costs $0.

1. Sign up at resend.com (any email).
2. **Domains → Add domain**: a domain you own (e.g. the company's website address). Resend shows a few DNS
   records: add them where the domain is managed (GoDaddy, Namecheap, Squarespace…), then click Verify. Until a
   domain is verified, Resend only delivers to your own email address.
3. **API Keys → Create API key** (permission "Sending access"). Copy it: it's shown once. Don't paste it in chat.
4. In Vercel → the project → Settings → Environment Variables, add `RESEND_API_KEY` (the key) and `EMAIL_FROM`
   (e.g. `Augustan <no-reply@yourdomain.com>`, on the verified domain), then redeploy.
5. Check: Platform admin shows "Email: connected". Each employee needs an email on their page to get stubs.

## 8. Texting staff their schedules (Twilio, paid)

About a cent per text, plus a phone number (about $1–2 a month) and a one-time carrier registration that Twilio
walks you through (US carriers require it for business texts; it can take a few days to a few weeks).

1. Sign up at twilio.com and add a little credit (Billing).
2. Buy a phone number that can send SMS (a toll-free number is simplest: Twilio asks you to verify it, which is
   free). Fill in the registration Twilio asks for: the business, and that the texts are work schedules sent to
   staff who agreed in the staff app or told a manager.
3. From the Twilio console home, copy the **Account SID** and **Auth Token**. Don't paste them in chat.
4. In Vercel → Settings → Environment Variables add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM`
   (the number, e.g. `+13125550100`), then redeploy.
5. Check: Schedule shows **Text staff their shifts** on a published week. Staff turn texts on themselves in the
   staff app ("Text me my shifts"), or a manager records their number and that they agreed on their employee page.

## Day to day

- **Updating the site:** commit, then `git push`. Vercel rebuilds and updates the database by itself.
- **Backups:** Neon's free plan only keeps a short restore history. Once a week (and before big
  changes), save a copy to your computer, **outside** the project folder. Set the direct address
  first, as in step 3:

```powershell
$env:DATABASE_URL = "PASTE-NEON-DIRECT-ADDRESS-HERE"
```

```powershell
New-Item -ItemType Directory -Force "$HOME\Documents\Augustan backups"
```

```powershell
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --dbname="$env:DATABASE_URL" --format=custom --file="$HOME\Documents\Augustan backups\augustan-$(Get-Date -Format yyyy-MM-dd).dump"
```

  Each file is the whole database (real financial data: keep it private). Ask me if you ever
  need to restore one.
- **If a deploy fails:** Vercel → the project → **Deployments** → the red one → **Build Logs**.
  The site keeps running the previous version until a build succeeds.
- **Someone locked out** (5 wrong passwords): it unlocks by itself after 15 minutes, then 1 hour,
  then 24 hours.

## Still to do later

- **Password reset by email** (Resend's free plan). Until then, a forgotten password can't be
  reset from the app: ask me to reset it from your computer. Keep two owners (you and your
  father) on the organization.
- **Your own address** (e.g. `app.augustan-os.com`, about $12/year): add it in Vercel → Domains,
  then update `BETTER_AUTH_URL`.
- Removing people and changing their roles from Settings.

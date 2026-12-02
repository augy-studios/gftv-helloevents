# Email verification retrofit (GFTV)

**To use it:** put this file in a GFTV project's repo (for example as
`docs/email-verification.md`) and tell Claude Code:

> Retrofit `docs/email-verification.md` into this project.

The retrofit adds email to the project as it stands. Existing members,
accounts, pages, sign-in and reset keep working, and gain:

- **Confirming an address.** A member confirms their account's email with a
  six-digit code or a link emailed to it. Accounts that never had an email
  address get a form to add one.
- **Password reset by email**, for projects whose accounts have passwords.
  A forgotten password is reset with a code or link sent to the confirmed
  address. When 2FA is on, the reset also needs the second factor.
- **A backup sign-in step**, for projects that already have 2FA. Once 2FA is
  on, an emailed code is accepted as the second step, as Telegram is.
- **The daily quota.** The free plan allows 100 emails a day across every
  GFTV project. Every project shares one quota row, so the email buttons are
  greyed out before the account runs dry, and the last 10 emails of the day
  are kept for password resets.

Members whose address the project had already verified keep that status
(section 5.3). A project that already sends email keeps its own email code
and joins the shared quota (section 2.7).

**This file is self-contained.** Every migration, server file, browser file,
page fragment, string (en, ms, ta, zh-SG), environment variable and test is
written out in full below. Nothing has to be copied from another
repository.

**Claude Code: read the whole file first, then follow section 2 in order.**
Section 1 is the behaviour you are building. Sections 3 to 12 hold the files,
which are the source of truth: use them as written, changing only the lines
marked CHANGE, `host.js`, and what section 2 says to adapt.

It is the email system of GFTV HelloEvents (`events.globalfurry.tv`), made
portable. HelloEvents built it against its own accounts, challenges and
sessions tables. Here, those dependencies are replaced by tables of the
spec's own and one adapter file (`host.js`) that each project writes.

---

## Contents

1. [What it does](#1-what-it-does)
2. [Retrofit procedure](#2-retrofit-procedure)
3. [Resend and DNS](#3-resend-and-dns)
4. [Environment variables](#4-environment-variables)
5. [Database](#5-database)
6. [Server files](#6-server-files)
7. [Routes](#7-routes)
8. [Browser files](#8-browser-files)
9. [Pages](#9-pages)
10. [Strings](#10-strings)
11. [Tests](#11-tests)
12. [Checks once it is live](#12-checks-once-it-is-live)
13. [HelloEvents, the worked example](#13-helloevents-the-worked-example)

---

## 1. What it does

### 1.1 Confirming an address

The account page has an **Email** box. It shows the account's address masked
(`o***r@example.com`, never whole) and whether it is confirmed.

1. **Confirm my email** asks for the password again, then emails a code and a
   link to the account's current address. An account with no password (a
   Telegram-only sign-in, say) is asked for nothing, but it must have signed
   in recently (`host.sessionFresh`). Otherwise the page says to sign in
   again (`reauth_needed`).
2. Typing the code on the account page confirms it. So does pressing the
   button in the email, from any browser that is signed in to the same
   account. Opened while signed out, the link goes to sign-in and comes back.
3. **Stop email codes** asks for the password again and removes the
   confirmation.

**Adding or changing the address** is offered only in projects that had no
way to set an email before the retrofit (`host.canSetEmail`). **Add an email
address** or **Change email** opens a form for the address and the password.
Saving it drops any old confirmation and emails a code to the new address
straight away. If the email cannot go out now (the quota, say), the address
is still saved, and **Confirm my email** is offered again later. A project
with its own email form keeps it. Its accounts' addresses are confirmed here
all the same.

Only the exact address that was confirmed counts. If the account's email
changes later, the confirmation stops holding until the new one is
confirmed. If the address changes between sending the code and typing it,
the confirmation is refused (`email_changed`).

### 1.2 Password reset by email

The reset page has three steps:

1. **The name.** The member types a username or email and presses **Email me
   a code**. The answer is the same whether or not that account exists or has
   a confirmed address ("If that account has a confirmed email, a code is on
   its way"), so the page never says which accounts exist.
2. **The code** from the email. Instead, the button in the email can be
   pressed in the same browser. That skips straight to step 3, and the
   original tab's flow stops working.
3. **The new password.** When 2FA is on, the account's second factor too (an
   authenticator or backup code, checked by `host.js`). A stolen mailbox
   alone is not enough.

Finishing sets the password, signs every other device out, signs this
browser in, and emails a "your password was reset" notice to the confirmed
address.

### 1.3 Email as a backup sign-in step

This is only for projects whose sign-in already has a second step (an
authenticator app, a passkey, Telegram).

- **Email never turns 2FA on by itself.** An account with email as its only
  factor has no 2FA, and the project's "has a second factor" check must
  leave email out.
- **Once 2FA is on**, a confirmed address is offered as one of the second
  steps, as Telegram is: **Email me a code**, then type the code in the same
  field as an authenticator code, or press the button in the email in the
  same browser.

The project's own sign-in route calls the helpers in
`api/_lib/email/sign-in.js` (section 9.3). Nothing else changes in its
sign-in.

### 1.4 The code and the link

Every email carries both. They expire together after **10 minutes**, and
**five wrong tries** end them.

| | Code | Link |
| --- | --- | --- |
| Where it works | anywhere it is typed, for the flow it was sent for | sign-in and reset: only the browser that asked for the email; confirm: any browser signed in to the same account |
| Stored as | scrypt with a random salt (a million possible codes is too few for a fast hash) | SHA-256 of a 32-byte token |
| After use | the row is deleted when the step it guards is done | the link is spent at once |

**Why the link is tied to a browser.** The browser that asked for a sign-in
or reset email gets a random value in an HttpOnly `__Host-` cookie. The code
row stores its SHA-256. A link that is forwarded, opened on another device,
or fetched by a mail scanner therefore does nothing. Opening the link only
loads a page, which then asks the server with a POST: a GET never signs
anyone in.

The sign-in and reset links carry the token after `#` (`/login#email=…`,
`/reset#email=…`), so it never reaches a server log. The page removes it
from the address bar before doing anything else.

**One live code per account and purpose.** Asking again replaces the
earlier code.

### 1.5 Resend's quota, shared by every GFTV project

**What Resend can and cannot tell us.** These details come from Resend's
documentation ("Usage Limits", "Errors", "Account quotas and limits"), read
on 2026-12-02:

- **There is no quota endpoint.** No API call says how many emails are left.
- **Each send's response carries usage headers.** `x-resend-daily-quota` is
  the emails used today (free plan only). `x-resend-monthly-quota` is the
  emails used this month.
- **Over the limit, sending answers HTTP 429** with one of these names:
  `daily_quota_exceeded` (the day's 100 are used up),
  `monthly_quota_exceeded` (the month's 3,000 are used up), or
  `rate_limit_exceeded` (more than 10 requests a second, which is not a
  quota and must not grey anything out).
- **The daily quota resets at 00:00 UTC** (08:00 Singapore time). It is a
  calendar day, not a rolling 24 hours. The monthly quota follows the
  billing cycle.
- **The quotas belong to the whole Resend account**, not to a key or a
  domain. Every GFTV project draws on the same 100 a day.

**Two kinds of email:**

| Kind | Emails | Greyed out at |
| --- | --- | --- |
| Ordinary | Confirm my email, sign-in codes | `EMAIL_DAILY_LIMIT − EMAIL_RESERVE` used today (90) |
| Reserved | Reset codes, the "your password was reset" notice | `EMAIL_DAILY_LIMIT` used today (100), or after a quota 429 |

The last 10 of the day are kept for resets. A member who forgot their
password may have no other way back in. A member signing in has their
authenticator, and confirming an address can wait until tomorrow.

**One shared row.** Every GFTV project on the same Supabase project reads
and writes the same row, `gftv_email_quota` with id `resend`. Each project
therefore sees the others' sends at once, not only on its own next send.
The row is written through `gftv_email_quota_record`, which merges in the
database: on the same UTC day the higher daily figure wins, so two projects
writing at once never lower each other's figures.

A project on a **different Supabase project** runs the same migration and
gets its own copy of the table. It then sees other projects' usage only
through the headers on its own sends. The reserve and the 429 handling
still protect it.

**Sending, every time:**

1. **Check first.** Refuse locally, without calling Resend, when the row's
   `blocked_until` is in the future, or when today's figure has reached
   this kind's cut-off. The refusal is `email_quota_reached` (503), which
   carries `until`.
2. **Send.**
3. **Record.** After any answer, save both headers when they are whole
   numbers. A missing or odd header (any paid plan) leaves its column alone.
4. **On a quota 429:**
   - `daily_quota_exceeded` blocks all email until the next 00:00 UTC.
   - `monthly_quota_exceeded` blocks for 24 hours. When that passes, the
     next email of either kind goes through as a probe. If it succeeds, the
     block is cleared. If it gets another 429, another 24 hours. This finds
     the monthly reset without knowing the billing date.
   - `rate_limit_exceeded`, or any other error, blocks nothing. The answer
     is `email_send_failed`.

When the row cannot be read or saved, the problem is logged and email is
offered as before: Resend's 429 still stops it. Two sends that both read 89
may both go out; the reserve absorbs that. Nothing has to run at midnight,
because a row from an earlier UTC day counts as 0.

**What the pages show.** Each answer that decides whether a page offers
email also says whether that email is resting:

```json
{ "resting": false, "until": null }
{ "resting": true, "until": "2026-12-03T00:00:00.000Z" }
```

| Answer | Field | Kind |
| --- | --- | --- |
| `GET /api/email/address` | `resting`, `until` | ordinary |
| `POST /api/email/reset` `status` | `emailQuota` | reserved |
| the project's sign-in step (section 9.3) | `emailQuota` | ordinary |

When email is resting:

- The email button (**Confirm my email**, **Email me a code**) stays in
  place but is disabled. Email is never removed from a list of ways in, so
  nobody wonders where it went.
- One line under the button says: "Email codes are unavailable until
  8:00 am. Use another way to continue, or try again then." The time is in
  the reader's own time zone, with the weekday when it is not today there.
  The line is redrawn when the language changes.
- If the server answers `email_quota_reached` anyway (the state changed
  after the page loaded), the page switches to the same disabled button and
  line, with no other error.

### 1.6 Security notes

- **Nothing secret is stored readable.** Codes are scrypt hashes; links,
  flows and the browser value are SHA-256 hashes of 32-byte tokens.
- **Rate limits** (`limits.js`), each counted per connection and per
  account or flow: 3 emails per 15 minutes, 10 code or link tries per 15
  minutes, 8 password re-entries per 15 minutes, 10 reset lookups per 15
  minutes. A broken limiter lets requests through and logs it, so it cannot
  lock everyone out.
- **The reset never says whether an account exists.** Unknown names, names
  with no confirmed address, and real ones all get `{ sent: true, flow }`.
  "Resting" is decided before the name is looked up, so it is said to
  everyone alike. Two leaks remain, both small. A real account's send can
  fail with `email_send_failed` when Resend is down. A real send takes a
  few hundred milliseconds longer. Put the project's bot check (Turnstile
  on GFTV sites) in `host.refusedAsBot` to keep lookups expensive.
- **Changing the address needs the member again**: the password, or for an
  account with no password a recent sign-in. A stolen session alone cannot
  point the account's email somewhere else.
- **A reset needs the second factor when 2FA is on**, so taking over an
  inbox is not taking over the account.
- **Cross-site requests are refused** by SameSite=Strict cookies, an Origin
  check on every POST, and a JSON content type, which a plain HTML form
  cannot send.
- **The audit log** (`host.audit`) gets one line per confirmation, address
  change, removal, reset email, reset and email sign-in. It never gets a
  code, a password or a whole address.

---

## 2. Retrofit procedure

Steps for Claude Code, run inside the project's repo, in order. Each step
says what to read or write. The files themselves are in sections 3 to 11.

### 2.1 Ground rules

- **A retrofit, not a rebuild.** Existing members, accounts, sessions,
  routes, pages and data keep working exactly as before. Do not rename,
  restyle or remove anything that exists, beyond what a step below says.
  Do not touch code that has nothing to do with accounts or email.
- **The files in this document are the source of truth.** Create each one
  as written. Change only the lines marked `CHANGE`, write `host.js`, and
  adapt what a step names (paths, table names, imports, page markup).
- **Ask, don't guess.** When something is genuinely ambiguous and the answer
  changes what you build, ask the user, offering choices (a picker where the
  tool exists). For example: which table holds the accounts, whether a column
  really proves an address was verified, or which page is the account page.
  Recommend one choice. Do not ask about things this document already
  decides.
- **Nothing live.** Do not run SQL against any real database, set Vercel
  variables, create Resend keys, send real email, or deploy. Write the files
  and run the local checks. The final report (2.12) lists what the user does
  by hand.
- **Commit and push to a working branch.** When the checks in 2.11 pass,
  commit the retrofit (one commit is fine) and push it to the current
  working branch. If that is the default branch (`main`, `master`), create a
  branch first (`email-verification-retrofit`) and push that. Never push to
  the default branch, never force-push, and open no pull request unless the
  user asks.
- **The project's style wins inside its own files.** When editing an
  existing file (a sign-in route, a page, a locale file), follow its
  conventions. The spec's own files stay as written. They already follow the
  GFTV code style (help desk #18): no ternaries, no `&&`, `||`, `??` or `?.`
  producing a value, braces on every block, and names of two letters or
  more. Code you add to the project's files follows it too.

### 2.2 Survey the project (read only)

Read before writing anything, and keep notes; the report repeats them.

| Find | Where to look |
| --- | --- |
| **Runtime** | `package.json` (`"type": "module"`, Node version, dependencies, Next.js?), `vercel.json`, where the API routes live (`api/`, `<site>/api/`, `app/api/`, `pages/api/`), and a route's handler signature: Node `(request, response)`, or Web-standard `Request` in, `Response` out. |
| **Database** | `@supabase/supabase-js` usage, the server-side client and the variable names it reads, the migrations folder and how files are numbered, the table prefix. |
| **Accounts** | The accounts table: its primary key and type, and columns for email (lowercased? unique?), password hash, username or display name, and language. Find sign-up, the profile or account page, and account deletion. Note accounts that live elsewhere (GFTV staff accounts on gftv.asia) and must be left out. |
| **Sign-in** | The sign-in route(s) and the session cookie. Is there a second step, and with what (authenticator, passkey, Telegram, backup codes)? How is a sign-in challenge identified, and which function decides "this account has 2FA"? |
| **Password reset** | An existing reset page and route, and the ways back in they offer. |
| **Existing email** | Any `api.resend.com`, `resend` package, nodemailer, SMTP or Supabase Auth mail. Any quota handling, confirmation table, verification columns, and email buttons or pages. |
| **Verification evidence** | Columns such as `email_verified_at` or `email_confirmed_at`, a table of confirmed addresses, or `auth.users.email_confirmed_at` when accounts are Supabase Auth users. For each, check in the code whether it is cleared or re-proven when the email changes. |
| **Front end** | The account, sign-in and reset pages; how scripts load (`<script type="module">`?); the CSS classes for buttons and fields; the i18n runtime and its locale files; the service worker, its precache list and its version constant; clean-URL rewrites. |
| **Helpers** | Existing rate limiter, request helpers, bot check (Cloudflare Turnstile), audit log. |
| **Checks** | Test runner, linter, i18n key check script, `.env.example`, setup docs (`SETUP.md`, `README.md`). |

### 2.3 Stop conditions

Stop, change nothing, and report what you found and which condition
stopped the retrofit when any of these holds:

- The project's API is not JavaScript or TypeScript running on Vercel's
  Node.js runtime. Examples: a Python or Telethon bot, a site on another
  host, or an API that runs only on the Edge runtime. Node `(request,
  response)` functions and Web-standard handlers (Next.js App Router route
  handlers, `export function POST(request)`) both qualify; for the second,
  the routes go through `web.js` (2.6).
- It does not use Supabase Postgres.
- It has no user accounts of its own. Examples: a static site, or a site
  whose only sign-in is accounts held by another GFTV site.

### 2.4 Decide what to build

| Part | Build it when | Otherwise |
| --- | --- | --- |
| Shared quota (1.5) | always | — |
| Confirming an address (1.1) | always | — |
| Adding or changing the address (`host.canSetEmail`) | the accounts have no email column, or members have no way to set one | leave it off; the project's own email form stays |
| Password reset by email (1.2) | the accounts have passwords | skip it: nothing to reset |
| …as a new page | there is no reset page | |
| …as one more way on the existing page | there is a reset page | |
| Sign-in step (1.3) | the sign-in already has a second step | skip it; never add 2FA as part of this retrofit |
| Projects with their own email code | — | section 2.7 decides, part by part |

Accounts with no password (a Telegram-only sign-in) get
`asksPassword: false` and a `sessionFresh` written from the project's
session (signed in within the last 10 minutes). Accounts the project does not
own (staff accounts from gftv.asia) get `null` from `findAccountForReset`
and `false` from `canSetEmail`.

### 2.5 Database

Write one new migration in the project's migrations folder, numbered after
the last one, from section 5:

1. **Section 5.1, the tables.** Replace every `myproject_` with the
   project's prefix. If the accounts' id is not `uuid`, change the two
   `user_id` columns to its type. Uncomment the two `references` lines and
   point them at the accounts table.
2. **Section 5.2, only when adding an email column** (2.4). Take its
   statements, adapted to the accounts table.
3. **Section 5.3, the backfill**, when the survey found real verification
   evidence. Write the matching statement, following that section's rules.
   Add a comment saying which evidence it uses.

Leave a project's existing per-project quota table where it is (2.7).

### 2.6 Server

1. **Create the files** in sections 6 and 7 inside the project's functions
   folder (`api/` or `<site>/api/`). Create every library file in section 6,
   even `sign-in.js` without a sign-in step: nothing calls it then, and the
   tests import it. Leave out the route `api/email/reset.js` when reset is
   not built, and `api/email/cleanup.js` when the project does not want a
   cron. In a TypeScript project, keep them as `.js` files if `allowJs` is
   on; otherwise rename them to `.ts` and add only the types it demands.

   **Web-standard handlers** (Next.js App Router and the like): put the
   library files and the three route modules where the project keeps
   server-only code (for example `lib/email/` and `lib/email/routes/`),
   fixing their relative imports. Then give each route a route file at its
   URL, wrapping it with `webHandler` from `web.js` (section 6.12):
   `app/api/email/address/route.js`, `app/api/email/reset/route.js` and
   `app/api/email/cleanup/route.js`, each with
   `export const runtime = 'nodejs'`. In `host.signIn`, set the session
   cookie on `response` with `setCookie` from `http.js`, not through a
   framework helper, so it reaches the Web `Response`. A project with
   `pages/api/` routes is Node-style already and needs no wrapper.
2. **Set `config.js`:** `PREFIX` (as in the migration), `APP_TAG`, and
   `LINK_PATHS` for the project's real account, sign-in and reset pages.
3. **Reuse where it is the same thing.** If the project already has a
   server-side Supabase client, export it from `db.js`. If it reads a
   differently named service key, make `db.js` read that name. Keep the
   spec's `http.js` and `limits.js` unless the project's helpers behave the
   same way.
4. **Write `host.js`** against the project's own code. Section 13 shows
   HelloEvents' mapping as an example. Each function's comment is its
   contract.
5. **Wire into what exists:**
   - Sign-in step: in the project's sign-in route, as in section 9.3.
     Remove email from its "has a second factor" check if it would count.
   - Existing reset page: in its route or page script, call the three
     `/api/email/reset` steps (`send`, `check` or `link`, `finish`) as one
     more way back in. Keep its own ways as they are.
   - Account deletion: nothing to do when the `references` lines are in.
     Otherwise, delete the account's rows in both email tables there.

### 2.7 Projects with their own email code

When the survey found email the project already sends:

1. **Keep it.** Its sender, templates, confirmation tables, routes and pages
   stay as they are.
2. **Join the shared quota.** Add part 4 of section 5.1 to the migration.
   - If the project has a quota module with the same contract as
     `quota.js`, put `quota.js` in its place: same file name, imports
     pointed at the project's own modules, and `gftv_email_quota` and
     `gftv_email_quota_record` used by name (or through the project's map of
     table names, if it keeps one). The contract is
     `EMAIL_KINDS`, `EmailQuotaError`, `emailQuotaState(kind)` and
     `recordSend({ ok, headers, errorName })`. HelloEvents'
     `api/_lib/email-quota.js` has it.
   - If the project has no quota handling, add `quota.js`. Around its Resend
     call, refuse when `emailQuotaState(kind)` is resting, and call
     `recordSend` after every answer, with the kinds in 1.5. Then grey out its
     email buttons as 1.5 describes, with `showEmailResting` from
     `email-ui.js`.
   - Leave its old quota table in place. The report says it can be dropped
     once the new code is live.
3. **Add only the parts it lacks** (2.4), from this document's files. When
   the project has its own table of confirmed addresses, point
   `confirmedEmail`, `saveConfirmedEmail` and `removeConfirmedEmail` in
   `codes.js` at that table instead of `<prefix>_email_confirmed`, and leave
   that table out of the migration. One list of confirmed addresses, not two.

### 2.8 Browser and pages

1. **Create the files** in section 8 in the folder the site serves its
   scripts from, leaving out those for parts not built.
2. **Strings at start-up:** on a site with i18n, call `setEmailUi` once
   (section 8.1).
3. **Pages** (section 9): add the Email box to the account page, the reset
   page (or the email way on the existing one), and the sign-in step pieces.
   Restyle the fragments with the project's own classes. Keep every `id`,
   which the scripts use, and every `data-i18n`. Pick `email.note-2fa` or
   `email.note-reset` for the box's note. When adding a reset page, link to
   it from the sign-in page ("Forgot your password?") and add its clean-URL
   rewrite if the site uses them.
4. **Service worker:** add each new script (and the reset page) to its
   precache list and bump its version constant, so members get the new code
   (see `update-bar-spec.md`).

### 2.9 Strings

Add the keys in section 10 to every locale file the site has. Leave a key
the project already has with the same meaning as it is. A locale beyond the
four gets the English values, and the report lists it for translation. Run
the project's key check, if it has one.

### 2.10 Settings and docs

Add the block in section 4 to `.env.example`. In the project's setup docs,
add a short section on email: the Resend steps (section 3), the variables
(section 4), the migration to run, and a pointer to this file.

### 2.11 Checks

1. Copy section 11 to `tests/email.test.js` and fix its import paths for
   where the files went. Run it with `node --test tests/email.test.js`.
   Where the reset route was not built, remove its import and the tests
   under "Password reset", and say so in the report. Where a project's
   `host.js` replaces a default the tests rely on, the tests' own stand-in
   `host` still covers the spec's behaviour; leave them as they are.
2. Run the project's own tests, linter and i18n check. Fix what the
   retrofit broke. Report anything that was already failing before it.

### 2.12 Report

End with a report to the user:

- **Built**, part by part, and **skipped**, with the reason.
- **Files** created and changed, and the branch and commit pushed.
- **Decisions** taken, and what the user answered.
- **Backfill:** which evidence was used. Include a `select count(*)` the
  user can run first to see how many members it will mark confirmed.
- **For the user to do**, in order:
  1. Make the project's Resend key (section 3).
  2. Set the variables in Vercel (section 4).
  3. Run the migration in the Supabase SQL editor.
  4. Deploy.
  5. Run the checks in section 12.
  6. When 2.7 applied, drop the old quota table once the new code is live.
- **Locales** that need translating, and anything left unresolved.

---

## 3. Resend and DNS

All GFTV email goes through one Resend account on the free plan (100
emails a day, 3,000 a month, one domain). It sends from the subdomain
`noreply.globalfurry.tv`, which leaves the main domain's mail alone.

**If `noreply.globalfurry.tv` is not yet verified in Resend** (first project
only):

1. Sign in at resend.com, go to **Domains > Add domain**, add
   `noreply.globalfurry.tv`, and pick a region close to Singapore (Tokyo).
2. Resend lists DNS records: a DKIM TXT record, and an MX and an SPF TXT
   record on `send.noreply`. Add each one, exactly as shown, wherever
   globalfurry.tv's DNS is managed. Then press **Verify DNS Records** and
   wait until the domain says **Verified**.

**For every project:**

1. **API Keys > Create API Key.** Name it after the project, choose
   permission **Sending access**, and limit it to `noreply.globalfurry.tv`.
   Copy it: it is shown only once.
2. Pick the sender: a display name and an address of the project's own on
   that domain, for example `GFTV Tickets <tickets@noreply.globalfurry.tv>`.
   The display name is used in the emails' words and footer.

Give each project its own key rather than sharing one. Revoking a key, or a
key leaking, then touches only that project. Every key still draws on the
same daily quota.

---

## 4. Environment variables

Set these in Vercel > Project > Settings > Environment Variables
(Production, and Preview if previews should send email), then redeploy.

| Variable | Required | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | for email | This project's Resend key (section 3). Tick **Sensitive**. With it or `EMAIL_FROM` blank, nothing offers email. |
| `EMAIL_FROM` | for email | The sender, for example `GFTV Tickets <tickets@noreply.globalfurry.tv>`. |
| `SITE_URL` | yes | The public origin, for example `https://tickets.globalfurry.tv`. Used for the links in emails and the Origin check. Falls back to Vercel's production hostname. |
| `SUPABASE_URL` | yes | Supabase > Project Settings > API. Most projects already have it. |
| `SUPABASE_SERVICE_KEY` | yes | The service role key (`SUPABASE_SERVICE_ROLE_KEY` is read too). Server only. |
| `EMAIL_DAILY_LIMIT` | no | The Resend account's daily quota. Blank: `100`, the free plan. |
| `EMAIL_RESERVE` | no | How many of those are kept for password resets. Blank: `10`. |
| `IP_HASH_SALT` | no | Any long random string. Salts the hashed addresses the rate limits count. Most GFTV projects already have it. |
| `CRON_SECRET` | for clean-up | Any long random string. Vercel Cron sends it to `/api/email/cleanup`. |

`EMAIL_DAILY_LIMIT` and `EMAIL_RESERVE` must be the same in every project
sharing the quota row. On a paid plan there is no daily header and no daily
quota, so the daily checks never trigger; the 429 path still covers the
monthly limit.

For the project's `.env.example`:

```sh
# Email verification (docs/email-verification.md). Leave RESEND_API_KEY or
# EMAIL_FROM blank to switch email off; nothing then offers it.
# This project's own Resend key, sending access only, limited to
# noreply.globalfurry.tv. Mark it Sensitive in Vercel.
RESEND_API_KEY=
# The sender on the verified domain. Its display name appears in the emails.
EMAIL_FROM=GFTV Myproject <myproject@noreply.globalfurry.tv>
# The public origin, for the links in emails.
SITE_URL=https://myproject.globalfurry.tv
# Optional: the Resend account's daily quota, and how many are kept for
# password resets. Blank: 100 and 10 (the free plan). Same in every project.
EMAIL_DAILY_LIMIT=
EMAIL_RESERVE=
# Optional: salts the hashed addresses the rate limits count.
IP_HASH_SALT=
# For /api/email/cleanup, called daily by Vercel Cron.
CRON_SECRET=
```

---

## 5. Database

One new migration file, numbered after the project's last one (for example
`migrations/0NN_email_verification.sql`). It holds section 5.1, then 5.2 and
5.3 where section 2.5 says so. Everything in it is safe to run twice.

### 5.1 The tables

Replace every `myproject_` with the project's prefix. Part 4 (the shared
quota) is identical in every project: the first project creates it and the
others find it there.

```sql
-- Email verification (docs/email-verification.md): confirmed addresses,
-- emailed codes and links, their rate limits, and Resend's shared quota.
--
-- Before running: replace every "myproject_" with this project's table
-- prefix (the same as PREFIX in api/_lib/email/config.js), and, if the
-- project has an accounts table, uncomment the two "references" lines and
-- point them at it. Safe to run twice.
--
-- RLS on, no policies: only the API, with the service role key, reads or
-- writes any of this.

begin;

-- 1. The address each account confirmed. Only that exact address counts:
--    when the account's email changes, the confirmation stops holding.
create table if not exists myproject_email_confirmed (
  user_id       uuid primary key, -- references myproject_accounts (id) on delete cascade,
  email         text not null check (char_length(email) <= 254),
  confirmed_at  timestamptz not null default now()
);
alter table myproject_email_confirmed enable row level security;

-- 2. One live emailed code and link per account and purpose.
--    code_hash     scrypt of the six digits ("s1:<salt>:<key>")
--    link_hash     SHA-256 of the link's token; null once the link is used
--    browser_hash  SHA-256 of the random value in the asking browser's
--                  cookie (sign-in and reset); null for confirm
--    flow_hash     SHA-256 of the caller's flow reference (sign-in, reset)
--    address       where it was sent; confirming refuses a changed address
--    verified_at   the email is proven (link followed, or code right) and
--                  the flow may finish
create table if not exists myproject_email_codes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null, -- references myproject_accounts (id) on delete cascade,
  purpose       text not null check (purpose in ('confirm', 'sign-in', 'reset')),
  address       text not null check (char_length(address) <= 254),
  flow_hash     text,
  code_hash     text not null,
  link_hash     text,
  browser_hash  text,
  attempts      integer not null default 0 check (attempts >= 0),
  verified_at   timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  unique (user_id, purpose)
);
create unique index if not exists myproject_email_codes_link_idx
  on myproject_email_codes (link_hash) where link_hash is not null;
create index if not exists myproject_email_codes_flow_idx
  on myproject_email_codes (flow_hash) where flow_hash is not null;
create index if not exists myproject_email_codes_expires_idx
  on myproject_email_codes (expires_at);
alter table myproject_email_codes enable row level security;

-- 3. Rate limits: one counter per bucket and window.
create table if not exists myproject_email_rate_limits (
  bucket        text primary key,
  hits          integer not null default 0,
  window_start  timestamptz not null default now()
);
alter table myproject_email_rate_limits enable row level security;

create or replace function myproject_email_rate_hit(p_bucket text, p_window_seconds integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hits integer;
begin
  insert into myproject_email_rate_limits as r (bucket, hits, window_start)
  values (p_bucket, 1, now())
  on conflict (bucket) do update
    set hits = case
                 when r.window_start < now() - make_interval(secs => p_window_seconds) then 1
                 else r.hits + 1
               end,
        window_start = case
                         when r.window_start < now() - make_interval(secs => p_window_seconds) then now()
                         else r.window_start
                       end
  returning hits into v_hits;
  return v_hits;
end;
$$;
revoke all on function myproject_email_rate_hit(text, integer) from public, anon, authenticated;
grant execute on function myproject_email_rate_hit(text, integer) to service_role;

-- 4. Resend's quota, shared by every GFTV project on this Supabase project
--    (one Resend account, one quota). Not prefixed: the first project to
--    run this creates it, the others find it there. Keep this part
--    identical in every project.
--
--    day              the UTC date daily_used belongs to; on any other day
--                     it counts as 0, so nothing has to run at midnight
--    daily_used       the highest x-resend-daily-quota seen that day
--    monthly_used     the last x-resend-monthly-quota seen
--    blocked_until    after a quota 429: no email of any kind until then
--    monthly_blocked  after monthly_quota_exceeded, until a send succeeds
--    updated_by       the hostname of the site that wrote last
create table if not exists gftv_email_quota (
  id               text primary key check (id = 'resend'),
  day              date not null,
  daily_used       integer not null default 0 check (daily_used >= 0),
  monthly_used     integer check (monthly_used is null or monthly_used >= 0),
  blocked_until    timestamptz,
  monthly_blocked  boolean not null default false,
  updated_by       text,
  updated_at       timestamptz not null default now()
);
alter table gftv_email_quota enable row level security;

-- After each send: merges what Resend said into the shared row, so two
-- projects writing at once never lower each other's figures. On the same
-- day the higher daily figure wins; a new day starts from what this send
-- saw; a late write about an earlier day changes nothing about the day.
-- Null parameters leave their column as it is.
create or replace function gftv_email_quota_record(
  p_day date,
  p_daily_used integer,
  p_monthly_used integer,
  p_blocked_until timestamptz,
  p_monthly_blocked boolean,
  p_sender text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into gftv_email_quota as q (id, day, daily_used, monthly_used, blocked_until, monthly_blocked, updated_by, updated_at)
  values ('resend', p_day, coalesce(p_daily_used, 0), p_monthly_used, p_blocked_until, coalesce(p_monthly_blocked, false), p_sender, now())
  on conflict (id) do update
    set daily_used = case
                       when q.day = p_day then greatest(q.daily_used, coalesce(p_daily_used, q.daily_used))
                       when q.day < p_day then coalesce(p_daily_used, 0)
                       else q.daily_used
                     end,
        day = greatest(q.day, p_day),
        monthly_used = coalesce(p_monthly_used, q.monthly_used),
        blocked_until = case
                          when p_blocked_until is null then q.blocked_until
                          else greatest(coalesce(q.blocked_until, p_blocked_until), p_blocked_until)
                        end,
        monthly_blocked = coalesce(p_monthly_blocked, q.monthly_blocked),
        updated_by = p_sender,
        updated_at = now();
end;
$$;
revoke all on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) to service_role;

commit;

-- Rollback (this project's part only; leave the shared quota table and
-- function while any other project uses them):
-- begin;
-- drop function if exists myproject_email_rate_hit(text, integer);
-- drop table if exists myproject_email_rate_limits;
-- drop table if exists myproject_email_codes;
-- drop table if exists myproject_email_confirmed;
-- commit;
```

### 5.2 Adding an email column

Only when the accounts have no email column (section 2.4). Put it before
5.1 in the migration. With it, `host.setEmail` saves the address there and
turns a unique-index violation (Postgres error `23505`) into
`email_in_use`.

```sql
-- Only when the accounts have no email column (section 2.4). Use the
-- project's accounts table in place of myproject_accounts. Addresses are
-- stored lowercased, at most one account per address.
alter table myproject_accounts add column if not exists email text
  check (email is null or (char_length(email) <= 254 and email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
create unique index if not exists myproject_accounts_email_idx
  on myproject_accounts (email) where email is not null;
```

### 5.3 Carrying over addresses already verified

Members whose address the project had already verified keep that status:
the migration copies them into `<prefix>_email_confirmed`, after 5.1. Copy
only **real evidence**:

- **It counts** when the project recorded it only after the member proved
  the address. That means a code or link they received, Supabase Auth's
  `email_confirmed_at`, or an identity provider's "verified" flag stored
  for that address.
- **It does not count** when the address was only typed (at sign-up, by an
  admin), imported from elsewhere, or marked verified without a code. When
  in doubt, ask the user (2.1) and copy nothing until they answer.
- **It must still be about the current address.** Either the record stores
  the address and it matches the account's email, or the project's code
  clears or re-proves the record whenever the email changes. Check that code
  before using a column. If neither holds, copy nothing and say so in the
  report.

Pick the statement that matches the evidence, with the project's names. Each
keeps the evidence's own time as `confirmed_at`, and never overwrites a
row already there. Before running it, the user can count what it would copy
by running its `select … where …` as `select count(*) … where …`.

```sql
-- A. A column on the accounts table, set only once the member proved the
--    address, and cleared (or re-proven) whenever the email changes.
insert into myproject_email_confirmed (user_id, email, confirmed_at)
select id, lower(email), email_verified_at
from myproject_accounts
where email is not null and email_verified_at is not null
on conflict (user_id) do nothing;
```

```sql
-- B. A table of confirmed addresses that stores the address itself: only
--    rows whose address is still the account's email count.
insert into myproject_email_confirmed (user_id, email, confirmed_at)
select c.user_id, lower(c.email), c.confirmed_at
from myproject_old_confirmations c
join myproject_accounts a on a.id = c.user_id
where a.email is not null and lower(c.email) = lower(a.email)
on conflict (user_id) do nothing;
```

```sql
-- C. Accounts that are Supabase Auth users (the accounts' id is auth.users'
--    id), with the address confirmed by Supabase Auth.
insert into myproject_email_confirmed (user_id, email, confirmed_at)
select a.id, lower(a.email), u.email_confirmed_at
from myproject_accounts a
join auth.users u on u.id = a.id
where a.email is not null and u.email_confirmed_at is not null and lower(u.email) = lower(a.email)
on conflict (user_id) do nothing;
```

When section 2.7 points `codes.js` at the project's own table of confirmed
addresses, there is nothing to carry over.

---

## 6. Server files

Every file under `api/_lib/` is a library, not a route: Vercel does not
serve paths that start with `_`.

| File | What it is |
| --- | --- |
| `api/_lib/email/config.js` | The lines a project changes, and environment access |
| `api/_lib/email/host.js` | The adapter the project writes: accounts, password, session |
| `api/_lib/email/db.js` | The Supabase client |
| `api/_lib/email/http.js` | Request and response helpers |
| `api/_lib/email/crypto.js` | Tokens, hashes, codes |
| `api/_lib/email/limits.js` | Rate limits |
| `api/_lib/email/text.js` | The emails' words in four languages |
| `api/_lib/email/quota.js` | The shared quota |
| `api/_lib/email/send.js` | Sending through Resend, and the two email bodies |
| `api/_lib/email/codes.js` | Confirmed addresses, codes and links |
| `api/_lib/email/sign-in.js` | Helpers for a sign-in step (projects with 2FA) |
| `api/_lib/email/web.js` | Runs the routes inside Web-standard handlers (Next.js App Router) |

### 6.1 `api/_lib/email/config.js`

```js
// Everything a project sets when it adopts docs/email-verification.md, and
// the environment variables the email files read. Change the lines marked
// CHANGE; leave the rest alone.

// CHANGE: this project's table prefix, the same one its other tables use
// (HelloEvents uses "gftvevents_"). It must match the prefix used in the
// migration.
const PREFIX = 'myproject_';

// CHANGE: a short lowercase tag for log lines and the browser cookie's name.
export const APP_TAG = 'myproject';

// CHANGE (only if this project's pages live elsewhere): where each email's
// link lands. The sign-in and reset links carry the token after "#", so it
// never reaches a server log; the account page reads its token from the
// query string.
export const LINK_PATHS = Object.freeze({
  'sign-in': (token) => `/login#email=${token}`,
  reset: (token) => `/reset#email=${token}`,
  confirm: (token) => `/account?emailConfirm=${token}`,
});

// CHANGE (optional): the colour of the button inside each email. Mail
// clients ignore CSS variables, so it is a plain hex value.
export const EMAIL_BUTTON_COLOUR = '#e8590c';

export const TABLES = Object.freeze({
  confirmed: `${PREFIX}email_confirmed`,
  codes: `${PREFIX}email_codes`,
  rateLimits: `${PREFIX}email_rate_limits`,
  // Shared by every GFTV project on the same Supabase project: one Resend
  // account, one quota, one row. Never prefixed.
  quota: 'gftv_email_quota',
});

export const RPC = Object.freeze({
  rateHit: `${PREFIX}email_rate_hit`,
  quotaRecord: 'gftv_email_quota_record',
});

// Each emailed code and link lasts this long; five wrong codes end it.
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;

// The browser that asked for a sign-in or reset email holds a random value
// in this cookie; only that browser can use the email's link.
export const BROWSER_COOKIE = `__Host-${APP_TAG}_email_browser`;
export const BROWSER_COOKIE_SECONDS = 30 * 60;

export function optionalEnv(name, fallback = '') {
  const value = process.env[name];
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  return fallback;
}

export function requiredEnv(name) {
  const value = optionalEnv(name);
  if (value === '') {
    throw new Error(`missing environment variable ${name}`);
  }
  return value;
}

// The public origin, with no trailing slash: SITE_URL, or Vercel's
// production hostname when SITE_URL is not set.
export function siteUrl() {
  let url = optionalEnv('SITE_URL');
  if (url === '' && optionalEnv('VERCEL_PROJECT_PRODUCTION_URL') !== '') {
    url = `https://${optionalEnv('VERCEL_PROJECT_PRODUCTION_URL')}`;
  }
  if (url === '') {
    throw new Error('missing environment variable SITE_URL');
  }
  return url.replace(/\/+$/, '');
}

export function siteOrigin() {
  return new URL(siteUrl()).origin;
}

export function siteHost() {
  return new URL(siteUrl()).host;
}

// The sender's display name ("GFTV Tickets" from
// "GFTV Tickets <tickets@noreply.globalfurry.tv>"), used in the emails'
// words and footer. The site's hostname when EMAIL_FROM has no name.
export function appName() {
  const from = optionalEnv('EMAIL_FROM');
  const match = /^\s*"?([^"<]+?)"?\s*</.exec(from);
  if (match) {
    return match[1].trim();
  }
  return siteHost();
}

export function logTag() {
  return `[${APP_TAG}]`;
}
```

### 6.2 `api/_lib/email/host.js`

Write each function against the project's own code. Section 13 has
HelloEvents' version as an example.

```js
// The one file that knows this project's accounts and sessions. Every
// other email file talks to the project only through `host`, so adopting
// the spec means writing these functions against the project's own code
// and leaving everything else as it is.
//
// An account, as these functions hand it back:
//   { id, email, username, locale }
//   id        the account's primary key (uuid in GFTV projects)
//   email     its current address, or null; compared lowercased
//   username  how the emails name it ("Someone is signing in as {username}")
//   locale    "en", "ms", "ta" or "zh-SG"; anything else means English
//
// Functions marked REQUIRED must be written before the routes work. The
// others have defaults that suit a project without 2FA or an audit log.

function notAdapted(name) {
  return new Error(`api/_lib/email/host.js: ${name}() is not written for this project yet`);
}

export const host = {
  // REQUIRED. (request) -> the signed-in account for this request, or null.
  async currentAccount() {
    throw notAdapted('currentAccount');
  },

  // REQUIRED. (userId) -> the account with this id, or null when there is
  // none or it may not sign in any more (suspended, deleted).
  async loadAccount() {
    throw notAdapted('loadAccount');
  },

  // REQUIRED. (account, password) -> whether password is the account's
  // current password, by the project's own check (bcrypt or whatever it
  // uses), ideally taking as long when wrong as when right.
  async passwordRight() {
    throw notAdapted('passwordRight');
  },

  // (account) -> whether adding or removing an address asks for the
  // password again. Return false for accounts that have no password (a
  // Telegram-only sign-in, say): sessionFresh then decides instead.
  async asksPassword() {
    return true;
  },

  // (request, account) -> for an account with no password: whether this
  // session signed in recently enough (within 10 minutes, say) to add or
  // remove an address. When false, the page says to sign in again.
  async sessionFresh() {
    return false;
  },

  // (account) -> whether the account page may set or change the account's
  // email. Turn it on only where the project had no way to set an email
  // before the retrofit; a project with its own email form keeps that.
  async canSetEmail() {
    return false;
  },

  // Only when canSetEmail. (account, address) -> saves address (already
  // lowercased and checked for shape) as the account's email and returns
  // null, or returns an error code: "email_in_use" when another account
  // has it, or the project's own.
  async setEmail() {
    throw notAdapted('setEmail');
  },

  // REQUIRED for password reset. (identifier) -> the account a typed
  // username or email names, or null. Return null for every account that
  // must not reset its password here (staff accounts managed elsewhere,
  // suspended accounts).
  async findAccountForReset() {
    throw notAdapted('findAccountForReset');
  },

  // REQUIRED for password reset. (account, newPassword) -> null when the
  // password is acceptable, otherwise the project's own error code for it
  // ("password_too_short"), which the page looks up under error.<code>.
  async passwordProblem() {
    throw notAdapted('passwordProblem');
  },

  // REQUIRED for password reset. (account, newPassword) -> hashes and saves
  // the new password the project's way, and signs the account out on every
  // other device.
  async setPassword() {
    throw notAdapted('setPassword');
  },

  // REQUIRED for password reset and for the sign-in link. (request,
  // response, account, how) -> signs this browser in as account with the
  // project's own session cookie. how: "email" (the sign-in step) or
  // "email-reset".
  async signIn() {
    throw notAdapted('signIn');
  },

  // (account) -> whether the account has 2FA on. A reset by email then also
  // needs the second factor, so a stolen mailbox alone cannot take it.
  async secondFactorRequired() {
    return false;
  },

  // (account, body) -> whether body carries a right second factor, for
  // example body.factorCode as an authenticator or backup code. Asked only
  // when secondFactorRequired is true.
  async secondFactorRight() {
    return false;
  },

  // (request, response, body) -> true after answering, when the project's
  // "are you a person" check (Cloudflare Turnstile on GFTV sites) refuses
  // the reset form. Starting a reset emails someone, so put the check here
  // if the project has one.
  async refusedAsBot() {
    return false;
  },

  // One security event. Never pass a code, a password or a whole address.
  async audit(request, action, account, details = {}) {
    let accountId = null;
    if (account) {
      accountId = account.id;
    }
    console.info(`[email] ${action}`, { account: accountId, ...details });
  },
};
```

### 6.3 `api/_lib/email/db.js`

```js
// The Supabase client the email files use, with the service role key (it
// bypasses RLS, so it never reaches browser code). If the project already
// has a server-side client, export that one from here instead and delete
// the rest of this file.

import { createClient } from '@supabase/supabase-js';
import { requiredEnv, optionalEnv } from './config.js';

let client = null;
let testClient = null;

export function database() {
  if (testClient) {
    return testClient;
  }
  if (!client) {
    let key = optionalEnv('SUPABASE_SERVICE_KEY');
    if (key === '') {
      key = requiredEnv('SUPABASE_SERVICE_ROLE_KEY');
    }
    client = createClient(requiredEnv('SUPABASE_URL'), key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

// For tests: a stand-in client, or null to go back to the real one.
export function useTestClient(fake) {
  testClient = fake;
}
```

### 6.4 `api/_lib/email/http.js`

```js
// The request and response helpers the email routes use. They follow the
// GFTV convention: errors go out as a short code ({ ok: false, error:
// "code_wrong" }) that the page looks up under error.<code> in its own
// language. If the project has its own helpers with the same behaviour, the
// routes can import those instead.
//
// Cross-site requests are refused by three things together: SameSite=Strict
// cookies, an Origin check on every POST, and a JSON content type, which a
// plain HTML form cannot send.

import { siteOrigin, logTag } from './config.js';

const MAX_BODY_BYTES = 16 * 1024;

// One request header as a string, or '' when it is missing.
export function headerText(request, name) {
  const value = request.headers[name];
  if (value === undefined || value === null) {
    return '';
  }
  return String(value);
}

export function errorDetail(cause) {
  if (cause && typeof cause.message === 'string') {
    return cause.message;
  }
  return cause;
}

export function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(body));
}

export function ok(response, data = {}) {
  send(response, 200, { ok: true, ...data });
}

export function fail(response, status, error, extra = {}) {
  send(response, status, { ok: false, error, ...extra });
}

// Wraps a route so anything thrown becomes a plain 500 with no detail sent.
export function route(name, handler) {
  return async (request, response) => {
    try {
      await handler(request, response);
    } catch (cause) {
      console.error(`${logTag()} ${name}:`, errorDetail(cause));
      if (!response.headersSent) {
        fail(response, 500, 'server_error');
      }
    }
  };
}

// `vercel dev` on localhost, where SITE_URL is still the production origin.
function isLocalDev(origin) {
  if (process.env.VERCEL_ENV === 'production' || typeof origin !== 'string') {
    return false;
  }
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

// Method, origin and content type in one call at the top of a route.
// Returns true when the request has been answered and the route must stop.
export function guard(request, response, methods) {
  if (!methods.includes(request.method)) {
    response.setHeader('Allow', methods.join(', '));
    fail(response, 405, 'method_not_allowed');
    return true;
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    return false;
  }
  const origin = request.headers.origin;
  if (origin !== siteOrigin() && !isLocalDev(origin)) {
    fail(response, 403, 'bad_origin');
    return true;
  }
  const contentType = headerText(request, 'content-type').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    fail(response, 415, 'bad_content_type');
    return true;
  }
  return false;
}

function readStream(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

// The JSON body as an object, or null after answering 400. Vercel parses
// JSON bodies itself; the stream is read only when it has not.
export async function readJson(request, response) {
  try {
    let body = request.body;
    if (body === undefined) {
      body = await readStream(request);
    }
    if (Buffer.isBuffer(body)) {
      body = body.toString('utf8');
    }
    if (body === '') {
      body = {};
    } else if (typeof body === 'string') {
      body = JSON.parse(body);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body;
  } catch {
    fail(response, 400, 'bad_request');
    return null;
  }
}

// The caller's address: the first in X-Forwarded-For (set by Vercel), then
// X-Real-IP, then the socket's.
export function clientIp(request) {
  const forwarded = headerText(request, 'x-forwarded-for').split(',')[0].trim();
  if (forwarded) {
    return forwarded;
  }
  const realIp = headerText(request, 'x-real-ip').trim();
  if (realIp) {
    return realIp;
  }
  if (request.socket && request.socket.remoteAddress) {
    return request.socket.remoteAddress;
  }
  return 'unknown';
}

// One cookie's value, or '' when it is missing or cannot be decoded.
export function readCookie(request, name) {
  const header = headerText(request, 'cookie');
  for (const part of header.split(';')) {
    const equalsIndex = part.indexOf('=');
    if (equalsIndex < 0 || part.slice(0, equalsIndex).trim() !== name) {
      continue;
    }
    try {
      return decodeURIComponent(part.slice(equalsIndex + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

// A __Host- cookie: Secure, Path=/, no Domain (no other subdomain can read
// or set it), HttpOnly (no script can read it), SameSite=Strict. Any
// Set-Cookie the response already has is kept.
export function setCookie(response, name, value, maxAgeSeconds) {
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
  const existing = response.getHeader('Set-Cookie');
  let cookies = [];
  if (Array.isArray(existing)) {
    cookies = existing;
  } else if (existing) {
    cookies = [String(existing)];
  }
  response.setHeader('Set-Cookie', [...cookies, cookie]);
}
```

### 6.5 `api/_lib/email/crypto.js`

```js
// Tokens, hashes and the emailed codes. Node's own crypto only: no package.
//
//   link tokens, flow tokens,   32 random bytes each, stored as SHA-256: a
//   the browser cookie          fast hash is enough for that much entropy,
//                               and a lookup stays one index hit.
//   six-digit codes             scrypt with a random salt: a million
//                               possible codes is few enough that a fast
//                               hash would fall to a table.

import { randomBytes, createHash, timingSafeEqual, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEY_BYTES = 32;

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

// Compares two strings in constant time.
export function safeEqual(left, right) {
  const leftBytes = Buffer.from(String(left), 'utf8');
  const rightBytes = Buffer.from(String(right), 'utf8');
  if (leftBytes.length !== rightBytes.length) {
    return false;
  }
  return timingSafeEqual(leftBytes, rightBytes);
}

// Six digits, every value equally likely: 4,294,000,000 is the largest
// multiple of a million below 2^32, and values from there up are drawn again.
export function randomDigits() {
  let value;
  do {
    value = randomBytes(4).readUInt32BE(0);
  } while (value >= 4294000000);
  return String(value % 1000000).padStart(6, '0');
}

// "s1:<salt>:<key>", both base64url.
export async function hashCode(code) {
  const salt = randomBytes(16);
  const key = await scrypt(String(code), salt, KEY_BYTES);
  return `s1:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

export async function codeMatches(code, stored) {
  if (typeof stored !== 'string') {
    return false;
  }
  const [version, salt, expected] = stored.split(':');
  if (version !== 's1' || !salt || !expected) {
    return false;
  }
  const expectedBytes = Buffer.from(expected, 'base64url');
  const key = await scrypt(String(code), Buffer.from(salt, 'base64url'), KEY_BYTES);
  if (expectedBytes.length !== key.length) {
    return false;
  }
  return timingSafeEqual(key, expectedBytes);
}
```

### 6.6 `api/_lib/email/limits.js`

```js
// Rate limits for the email routes, counted in Postgres
// (<prefix>_email_rate_hit), since serverless functions keep no memory
// between requests. Each limit is counted per connection (a salted hash of
// the address) and per subject (an account, a flow). If the project
// already has a limiter with the same behaviour, use it here instead.
//
// A limiter that fails lets the request through and logs it: a broken
// limiter must not lock everybody out of signing in.

import { database } from './db.js';
import { RPC, APP_TAG, optionalEnv, logTag } from './config.js';
import { sha256 } from './crypto.js';
import { clientIp, fail, errorDetail } from './http.js';

// [allowed hits, window in seconds]
export const LIMITS = Object.freeze({
  // Three emails per account (and per connection) in 15 minutes. With the
  // free plan's 100 a day shared by every GFTV project, this is what keeps
  // one person from eating the day's quota.
  emailSend: [3, 900],
  // Typed codes and followed links.
  codeCheck: [10, 900],
  // The password asked for again before adding or removing the address.
  reauth: [8, 900],
  // Looking a name up to reset its password.
  resetLookup: [10, 900],
});

function hashIp(ipAddress) {
  return sha256(`${optionalEnv('IP_HASH_SALT', APP_TAG)}:${ipAddress}`);
}

// True after answering 429 rate_limited; the route stops.
export async function limited(request, response, name, subjects = []) {
  const [allowedHits, windowSeconds] = LIMITS[name];
  const buckets = [`${name}:ip:${hashIp(clientIp(request))}`, ...subjects.map((subject) => `${name}:${subject}`)];
  try {
    for (const bucket of buckets) {
      const { data: hits, error } = await database().rpc(RPC.rateHit, { p_bucket: bucket, p_window_seconds: windowSeconds });
      if (error) {
        throw error;
      }
      if (Number(hits) > allowedHits) {
        response.setHeader('Retry-After', String(windowSeconds));
        fail(response, 429, 'rate_limited');
        return true;
      }
    }
  } catch (cause) {
    console.error(`${logTag()} email rate limiter:`, errorDetail(cause));
  }
  return false;
}
```

### 6.7 `api/_lib/email/text.js`

Most of these strings come from HelloEvents. Two things are new in this
spec. `email.confirm-reason` has new wording, since HelloEvents' version
mentioned sign-in codes, which a project without 2FA does not send. And
`email.reset-notice` and `email.footer` say `{app}` (the display name in
`EMAIL_FROM`) where HelloEvents' versions said "GFTV HelloEvents".

```js
// The emails' words in the four GFTV languages. English is the source of
// truth and the fallback. Each email goes out in the account's own
// language (account.locale), English when it has none or one not listed.
//
// {placeholders} are filled in; a {count} picks the plural form by CLDR
// category (".one", ".other"), with ".other" as the fallback.

const en = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'Your sign-in code',
  'email.sign-in-heading': 'Sign-in code',
  'email.sign-in-reason': 'Someone is signing in to {site} as {username}.',
  'email.sign-in-button': 'Sign in',
  'email.reset-subject': 'Your password reset code',
  'email.reset-heading': 'Password reset code',
  'email.reset-reason': 'Someone asked to reset the password of the account {username} on {site}.',
  'email.reset-button': 'Reset my password',
  'email.confirm-subject': 'Confirm your email address',
  'email.confirm-heading': 'Confirm your email',
  'email.confirm-reason': 'Someone asked to confirm this address for the account {username} on {site}.',
  'email.confirm-button': 'Confirm my email',
  'email.code': 'Code: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'The button works only in the browser where you asked for this email. On any other device, type the code.',
  'email.expires.one': 'Both expire in {count} minute.',
  'email.expires.other': 'Both expire in {count} minutes.',
  'email.not-you': 'If this was not you, ignore this email and do not share the code. If you did not try to sign in, change your password.',
  'email.reset-notice-subject': 'Your password was reset',
  'email.reset-notice-heading': 'Password reset',
  'email.reset-notice': 'The password for your {app} account {username} was just reset, and every other device was signed out. If this was not you, reset it again now and check your second step.',
  'email.footer': '{app}, {site}',
};

const ms = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'Kod log masuk anda',
  'email.sign-in-heading': 'Kod log masuk',
  'email.sign-in-reason': 'Seseorang sedang log masuk ke {site} sebagai {username}.',
  'email.sign-in-button': 'Log masuk',
  'email.reset-subject': 'Kod tetapan semula kata laluan anda',
  'email.reset-heading': 'Kod tetapan semula kata laluan',
  'email.reset-reason': 'Seseorang meminta untuk menetapkan semula kata laluan akaun {username} di {site}.',
  'email.reset-button': 'Tetapkan semula kata laluan saya',
  'email.confirm-subject': 'Sahkan alamat e-mel anda',
  'email.confirm-heading': 'Sahkan e-mel anda',
  'email.confirm-reason': 'Seseorang meminta untuk mengesahkan alamat ini bagi akaun {username} di {site}.',
  'email.confirm-button': 'Sahkan e-mel saya',
  'email.code': 'Kod: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'Butang ini hanya berfungsi dalam pelayar tempat anda meminta e-mel ini. Pada peranti lain, masukkan kod.',
  'email.expires.other': 'Kedua-duanya tamat tempoh dalam {count} minit.',
  'email.not-you': 'Jika ini bukan anda, abaikan e-mel ini dan jangan kongsikan kod. Jika anda tidak cuba log masuk, tukar kata laluan anda.',
  'email.reset-notice-subject': 'Kata laluan anda telah ditetapkan semula',
  'email.reset-notice-heading': 'Kata laluan ditetapkan semula',
  'email.reset-notice': 'Kata laluan akaun {app} anda {username} baru sahaja ditetapkan semula, dan semua peranti lain telah dilog keluar. Jika ini bukan anda, tetapkan semula sekali lagi sekarang dan semak langkah kedua anda.',
  'email.footer': '{app}, {site}',
};

const ta = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'உங்கள் உள்நுழைவுக் குறியீடு',
  'email.sign-in-heading': 'உள்நுழைவுக் குறியீடு',
  'email.sign-in-reason': '{username} என்ற பெயரில் ஒருவர் {site}-இல் உள்நுழைகிறார்.',
  'email.sign-in-button': 'உள்நுழை',
  'email.reset-subject': 'உங்கள் கடவுச்சொல் மீட்டமைப்புக் குறியீடு',
  'email.reset-heading': 'கடவுச்சொல் மீட்டமைப்புக் குறியீடு',
  'email.reset-reason': '{site}-இல் உள்ள {username} கணக்கின் கடவுச்சொல்லை மீட்டமைக்க ஒருவர் கேட்டுள்ளார்.',
  'email.reset-button': 'என் கடவுச்சொல்லை மீட்டமை',
  'email.confirm-subject': 'உங்கள் மின்னஞ்சல் முகவரியை உறுதிப்படுத்தவும்',
  'email.confirm-heading': 'உங்கள் மின்னஞ்சலை உறுதிப்படுத்தவும்',
  'email.confirm-reason': '{site}-இல் உள்ள {username} கணக்கிற்காக இந்த முகவரியை உறுதிப்படுத்த ஒருவர் கேட்டுள்ளார்.',
  'email.confirm-button': 'என் மின்னஞ்சலை உறுதிப்படுத்து',
  'email.code': 'குறியீடு: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'இந்த மின்னஞ்சலைக் கேட்ட உலாவியில் மட்டுமே இந்தப் பொத்தான் செயல்படும். வேறு எந்தச் சாதனத்திலும் குறியீட்டை உள்ளிடவும்.',
  'email.expires.one': 'இரண்டும் {count} நிமிடத்தில் காலாவதியாகும்.',
  'email.expires.other': 'இரண்டும் {count} நிமிடங்களில் காலாவதியாகும்.',
  'email.not-you': 'இது நீங்கள் இல்லையென்றால், இந்த மின்னஞ்சலைப் புறக்கணித்து, குறியீட்டைப் பகிர வேண்டாம். நீங்கள் உள்நுழைய முயலவில்லை என்றால், உங்கள் கடவுச்சொல்லை மாற்றவும்.',
  'email.reset-notice-subject': 'உங்கள் கடவுச்சொல் மீட்டமைக்கப்பட்டது',
  'email.reset-notice-heading': 'கடவுச்சொல் மீட்டமைக்கப்பட்டது',
  'email.reset-notice': 'உங்கள் {app} கணக்கு {username}-இன் கடவுச்சொல் இப்போதுதான் மீட்டமைக்கப்பட்டது, மற்ற எல்லாச் சாதனங்களிலிருந்தும் வெளியேற்றப்பட்டது. இது நீங்கள் இல்லையென்றால், இப்போதே மீண்டும் மீட்டமைத்து, உங்கள் இரண்டாவது படியைச் சரிபார்க்கவும்.',
  'email.footer': '{app}, {site}',
};

const zhSG = {
  'email.subject-code': '{subject}：{code}',
  'email.sign-in-subject': '你的登录验证码',
  'email.sign-in-heading': '登录验证码',
  'email.sign-in-reason': '有人正在以 {username} 的身份登录 {site}。',
  'email.sign-in-button': '登录',
  'email.reset-subject': '你的密码重置验证码',
  'email.reset-heading': '密码重置验证码',
  'email.reset-reason': '有人请求重置 {site} 上账户 {username} 的密码。',
  'email.reset-button': '重置我的密码',
  'email.confirm-subject': '确认你的电子邮箱地址',
  'email.confirm-heading': '确认你的电子邮箱',
  'email.confirm-reason': '有人请求为 {site} 上的账户 {username} 确认此邮箱地址。',
  'email.confirm-button': '确认我的电子邮箱',
  'email.code': '验证码：{code}',
  'email.button-link': '{button}：{link}',
  'email.same-device': '此按钮仅在你请求此邮件的浏览器中有效。在其他设备上，请输入验证码。',
  'email.expires.other': '两者均将在 {count} 分钟后失效。',
  'email.not-you': '如果这不是你本人的操作，请忽略此邮件，切勿分享验证码。如果你没有尝试登录，请更改密码。',
  'email.reset-notice-subject': '你的密码已被重置',
  'email.reset-notice-heading': '密码已重置',
  'email.reset-notice': '你的 {app} 账户 {username} 的密码刚刚已被重置，所有其他设备均已退出登录。如果这不是你本人的操作，请立即再次重置密码，并检查你的两步验证设置。',
  'email.footer': '{app}, {site}',
};

const TABLES = { en, 'zh-SG': zhSG, ms, ta };
const DEFAULT_LOCALE = 'en';

// One of the four codes, matched without regard to case, or English.
export function emailLocale(code) {
  if (typeof code === 'string') {
    const match = Object.keys(TABLES).find((each) => each.toLowerCase() === code.toLowerCase());
    if (match) {
      return match;
    }
  }
  return DEFAULT_LOCALE;
}

function lookup(locale, key) {
  const table = TABLES[locale];
  if (table && Object.prototype.hasOwnProperty.call(table, key)) {
    return table[key];
  }
  return undefined;
}

function interpolate(text, params) {
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (params && name in params) {
      return String(params[name]);
    }
    return whole;
  });
}

export function emailText(locale, key, params) {
  const code = emailLocale(locale);
  let chosen = key;
  if (params && typeof params.count === 'number') {
    const category = new Intl.PluralRules(code).select(params.count);
    if (lookup(code, `${key}.${category}`) !== undefined) {
      chosen = `${key}.${category}`;
    } else {
      chosen = `${key}.other`;
    }
  }
  let text = lookup(code, chosen);
  if (text === undefined) {
    text = lookup(DEFAULT_LOCALE, chosen);
  }
  if (text === undefined) {
    return key;
  }
  return interpolate(text, params);
}

// emailText with the language fixed: const say = translator('ms').
export function translator(locale) {
  const code = emailLocale(locale);
  return (key, params) => emailText(code, key, params);
}

// For tests: every language's strings.
export function allTables() {
  return TABLES;
}
```

### 6.8 `api/_lib/email/quota.js`

```js
// Resend's sending quota: stop offering email before the account runs out,
// instead of failing after.
//
// Resend has no endpoint that says how much is left. Each send's answer
// carries x-resend-daily-quota (emails used today, free plan only) and
// x-resend-monthly-quota (used this month), and once the account is over
// it answers 429 with daily_quota_exceeded or monthly_quota_exceeded. The
// daily quota is a UTC calendar day.
//
// The quota belongs to the whole Resend account, which every GFTV project
// shares, so every project keeps it in one shared row (gftv_email_quota,
// id "resend"), merged in the database by gftv_email_quota_record: on the
// same UTC day the higher daily figure wins, so a late write from one
// project never lowers what another has just seen.
//
// Two kinds of email:
//   ordinary  confirming an address, a sign-in code. Stops at
//             EMAIL_DAILY_LIMIT - EMAIL_RESERVE (90 of 100).
//   reserved  a password-reset code, the "your password was reset" notice.
//             Stops at EMAIL_DAILY_LIMIT (100), or after a quota 429.
//
// After daily_quota_exceeded, nothing is sent until the next 00:00 UTC.
// After monthly_quota_exceeded, nothing for 24 hours; then one email is let
// through to see whether the month has reset (the billing date is not known
// here), and each further 429 waits another 24 hours.
//
// When the row cannot be read or saved, email is offered as before: the
// 429 still stops it.

import { database } from './db.js';
import { TABLES, RPC, optionalEnv, siteHost, logTag } from './config.js';
import { errorDetail } from './http.js';

const ROW_ID = 'resend';
const DAY_MS = 24 * 60 * 60 * 1000;
const WHOLE_NUMBER = /^\d{1,9}$/;

export const EMAIL_KINDS = Object.freeze({ ordinary: 'ordinary', reserved: 'reserved' });

// Thrown when the quota is reached, before sending or from Resend's 429.
// until: when email is expected back, as an ISO time.
export class EmailQuotaError extends Error {
  constructor(until) {
    super('email quota reached');
    this.code = 'email_quota_reached';
    this.until = until;
  }
}

function wholeNumberEnv(name, fallback) {
  const text = optionalEnv(name);
  if (!WHOLE_NUMBER.test(text)) {
    return fallback;
  }
  return Number(text);
}

function dailyLimit() {
  return wholeNumberEnv('EMAIL_DAILY_LIMIT', 100);
}

function reserve() {
  return Math.min(wholeNumberEnv('EMAIL_RESERVE', 10), dailyLimit());
}

function utcDay(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function nextUtcMidnight(now) {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString();
}

async function readRow() {
  const { data, error } = await database()
    .from(TABLES.quota)
    .select('id, day, daily_used, blocked_until')
    .eq('id', ROW_ID)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// Emails used today by the row: none when the row is from an earlier day.
function usedToday(row, now) {
  if (!row || row.day !== utcDay(now) || !Number.isInteger(row.daily_used)) {
    return 0;
  }
  return row.daily_used;
}

function stateOf(row, kind, now) {
  if (row && row.blocked_until && new Date(row.blocked_until).getTime() > now) {
    return { resting: true, until: new Date(row.blocked_until).toISOString() };
  }
  let cutoff = dailyLimit() - reserve();
  if (kind === EMAIL_KINDS.reserved) {
    cutoff = dailyLimit();
  }
  if (usedToday(row, now) >= cutoff) {
    return { resting: true, until: nextUtcMidnight(now) };
  }
  return { resting: false, until: null };
}

// { resting, until } for one kind of email. Pages use it to grey out the
// button; sendEmail uses it to refuse without calling Resend.
export async function emailQuotaState(kind, now = Date.now()) {
  let row;
  try {
    row = await readRow();
  } catch (cause) {
    console.warn(`${logTag()} email quota not read:`, errorDetail(cause));
    return { resting: false, until: null };
  }
  return stateOf(row, kind, now);
}

// A quota header as a whole number, or null when missing or not one.
function headerCount(headers, name) {
  if (!headers || typeof headers.get !== 'function') {
    return null;
  }
  const value = headers.get(name);
  if (typeof value !== 'string' || !WHOLE_NUMBER.test(value.trim())) {
    return null;
  }
  return Number(value.trim());
}

// After any answer from Resend: keeps the quota headers, and blocks email
// after a quota 429. errorName: the "name" in Resend's error body, or null.
// Returns the time email is blocked until when this answer blocked it.
export async function recordSend({ ok, headers, errorName }, now = Date.now()) {
  let daily = headerCount(headers, 'x-resend-daily-quota');
  const monthly = headerCount(headers, 'x-resend-monthly-quota');
  let blockedUntil = null;
  let monthlyBlocked = null; // null: leave as it is
  if (errorName === 'daily_quota_exceeded') {
    blockedUntil = nextUtcMidnight(now);
    if (daily === null) {
      daily = 0;
    }
    daily = Math.max(daily, dailyLimit());
  } else if (errorName === 'monthly_quota_exceeded') {
    blockedUntil = new Date(now + DAY_MS).toISOString();
    monthlyBlocked = true;
  } else if (ok) {
    monthlyBlocked = false;
  }
  try {
    const { error } = await database().rpc(RPC.quotaRecord, {
      p_day: utcDay(now),
      p_daily_used: daily,
      p_monthly_used: monthly,
      p_blocked_until: blockedUntil,
      p_monthly_blocked: monthlyBlocked,
      p_sender: siteHost(),
    });
    if (error) {
      throw error;
    }
  } catch (cause) {
    console.warn(`${logTag()} email quota not saved:`, errorDetail(cause));
  }
  return blockedUntil;
}
```

### 6.9 `api/_lib/email/send.js`

```js
// Sending email through Resend's HTTP API with fetch: no package.
//
//   RESEND_API_KEY  this project's own key (Resend > API Keys), sending
//                   access only, limited to the sending domain
//   EMAIL_FROM      the sender on the verified domain, for example
//                   "GFTV Tickets <tickets@noreply.globalfurry.tv>"
//
// With either blank, emailConfigured() is false and nothing offers email.
// Before each send the shared quota is checked, and after it what Resend
// said is kept (quota.js): an email over the quota throws EmailQuotaError
// without reaching Resend. Every email is in the account's language
// (text.js) and carries a plain text part with the same content as the HTML.

import { optionalEnv, siteHost, appName, EMAIL_BUTTON_COLOUR } from './config.js';
import { translator, emailLocale } from './text.js';
import { EMAIL_KINDS, EmailQuotaError, emailQuotaState, recordSend } from './quota.js';

const RESEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10000;

export function emailConfigured() {
  if (optionalEnv('RESEND_API_KEY') === '' || optionalEnv('EMAIL_FROM') === '') {
    return false;
  }
  return true;
}

// The "name" in a Resend error answer ("daily_quota_exceeded"), or null.
async function errorName(response) {
  try {
    const body = await response.json();
    if (body && typeof body.name === 'string') {
      return body.name;
    }
  } catch {
    // Not JSON: no name.
  }
  return null;
}

// Sends one email. The address is checked by the caller. kind: "ordinary"
// or "reserved" (quota.js). Throws EmailQuotaError when the quota is
// reached, and an Error when Resend refuses otherwise or does not answer
// in time.
export async function sendEmail({ to, subject, html, text, kind }) {
  if (!emailConfigured()) {
    throw new Error('email is not set up');
  }
  if (kind !== EMAIL_KINDS.ordinary && kind !== EMAIL_KINDS.reserved) {
    throw new Error('email kind missing');
  }
  const quota = await emailQuotaState(kind);
  if (quota.resting) {
    throw new EmailQuotaError(quota.until);
  }
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${optionalEnv('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: optionalEnv('EMAIL_FROM'), to: [to], subject, html, text }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  let name = null;
  if (!response.ok) {
    name = await errorName(response);
  }
  const blockedUntil = await recordSend({ ok: response.ok, headers: response.headers, errorName: name });
  if (blockedUntil !== null) {
    throw new EmailQuotaError(blockedUntil);
  }
  if (!response.ok) {
    let reason = '';
    if (name) {
      reason = ` (${name})`;
    }
    throw new Error(`resend answered ${response.status}${reason}`);
  }
}

const HTML_SPECIAL = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => HTML_SPECIAL[character]);
}

// The HTML around every email: inline styles only (mail clients drop style
// sheets), readable in a dark mail client, marked with its language.
function wrapHtml(heading, inner, locale) {
  const say = translator(locale);
  return [
    `<!doctype html><html lang="${escapeHtml(emailLocale(locale))}"><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">`,
    '<div style="max-width:480px;margin:0 auto">',
    `<h1 style="font-size:22px;margin:0 0 16px">${escapeHtml(heading)}</h1>`,
    inner,
    `<p style="font-size:13px;color:#777;margin-top:32px">${escapeHtml(say('email.footer', { app: appName(), site: siteHost() }))}</p>`,
    '</div></body></html>',
  ].join('');
}

// Each purpose's words, as text.js keys.
const PURPOSE_KEYS = {
  'sign-in': { subject: 'email.sign-in-subject', heading: 'email.sign-in-heading', reason: 'email.sign-in-reason', button: 'email.sign-in-button' },
  reset: { subject: 'email.reset-subject', heading: 'email.reset-heading', reason: 'email.reset-reason', button: 'email.reset-button' },
  confirm: { subject: 'email.confirm-subject', heading: 'email.confirm-heading', reason: 'email.confirm-reason', button: 'email.confirm-button' },
};

// A code email: the six-digit code, a link that does the same, and when
// both expire. purpose: "sign-in", "reset" or "confirm".
export function codeEmail({ purpose, username, code, link, minutes, locale }) {
  const say = translator(locale);
  const keys = PURPOSE_KEYS[purpose];
  const reason = say(keys.reason, { username, site: siteHost() });
  const button = say(keys.button);
  let linkNote = say('email.expires', { count: minutes });
  if (purpose !== 'confirm') {
    linkNote = `${say('email.same-device')} ${linkNote}`;
  }
  const warning = say('email.not-you');
  const inner = [
    `<p>${escapeHtml(reason)}</p>`,
    `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:24px 0;font-family:'Courier New',monospace">${escapeHtml(code)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${EMAIL_BUTTON_COLOUR};color:#ffffff;text-decoration:none;font-weight:bold">${escapeHtml(button)}</a></p>`,
    `<p style="font-size:14px">${escapeHtml(linkNote)}</p>`,
    `<p style="font-size:14px;color:#777">${escapeHtml(warning)}</p>`,
  ].join('');
  const text = [reason, '', say('email.code', { code }), '', say('email.button-link', { button, link }), linkNote, '', warning].join('\n');
  return {
    subject: say('email.subject-code', { subject: say(keys.subject), code }),
    html: wrapHtml(say(keys.heading), inner, locale),
    text,
  };
}

// After a password reset: a notice to the confirmed address.
export function resetNoticeEmail({ username, locale }) {
  const say = translator(locale);
  const body = say('email.reset-notice', { username, app: appName() });
  return {
    subject: say('email.reset-notice-subject'),
    html: wrapHtml(say('email.reset-notice-heading'), `<p>${escapeHtml(body)}</p>`, locale),
    text: body,
  };
}
```

### 6.10 `api/_lib/email/codes.js`

```js
// Confirmed addresses, and the codes and links emailed to them.
//
// An account first confirms its address (a code or a link emailed to it).
// Only that exact address counts: when the account's email changes, the
// confirmation stops holding. Sign-in codes and reset codes go only to a
// confirmed address.
//
// Each email carries a six-digit code and a link, kept as one row in
// <prefix>_email_codes (scrypt of the code, SHA-256 of the link's token),
// both expiring after CODE_MINUTES, five wrong codes ending it. One live
// row per account and purpose: sending again replaces it.
//
//   code  works anywhere it is typed, for the flow it was sent for.
//   link  for sign-in and reset, works only in the browser that asked for
//         the email: that browser holds a random value in an HttpOnly
//         cookie, and the row its SHA-256. A link opened elsewhere,
//         forwarded, or fetched by a mail scanner does nothing; opening it
//         only shows a page, which then asks with a POST. For confirming an
//         address, the link needs no cookie: it needs the signed-in session
//         of the same account.
//
// flow: the caller's own reference for what the code belongs to (a sign-in
// challenge's id, a reset flow's token). Only its SHA-256 is stored, and a
// code is accepted only with the same flow.
//
// An account, everywhere in these files: { id, email, username, locale },
// email lowercased (host.js builds it).

import { database } from './db.js';
import { TABLES, CODE_MINUTES, CODE_ATTEMPTS, BROWSER_COOKIE, BROWSER_COOKIE_SECONDS, LINK_PATHS, siteUrl } from './config.js';
import { randomDigits, randomToken, safeEqual, sha256, hashCode, codeMatches } from './crypto.js';
import { readCookie, setCookie, fail } from './http.js';
import { emailConfigured, sendEmail, codeEmail } from './send.js';
import { EMAIL_KINDS, EmailQuotaError, emailQuotaState } from './quota.js';

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const CODE_COLUMNS = 'id, user_id, purpose, address, flow_hash, code_hash, link_hash, browser_hash, attempts, verified_at, expires_at';

export { EMAIL_KINDS, EmailQuotaError };

// ---------------------------------------------------------------------------
// Confirmed addresses
// ---------------------------------------------------------------------------

export function normaliseEmail(address) {
  if (typeof address !== 'string') {
    return null;
  }
  const trimmed = address.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) || trimmed.length > 254) {
    return null;
  }
  return trimmed;
}

// The address the account confirmed, while it is still the account's
// email; otherwise null.
export async function confirmedEmail(account) {
  if (!account) {
    return null;
  }
  const current = normaliseEmail(account.email);
  if (!current) {
    return null;
  }
  const { data, error } = await database().from(TABLES.confirmed).select('email').eq('user_id', account.id).maybeSingle();
  if (error) {
    throw error;
  }
  if (!data || normaliseEmail(data.email) !== current) {
    return null;
  }
  return current;
}

// Whether email can be used for this account now: sending is set up and
// its address is confirmed.
export async function emailUsable(account) {
  if (!emailConfigured()) {
    return false;
  }
  return Boolean(await confirmedEmail(account));
}

export async function saveConfirmedEmail(account, address) {
  const { error } = await database()
    .from(TABLES.confirmed)
    .upsert({ user_id: account.id, email: address, confirmed_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) {
    throw error;
  }
}

export async function removeConfirmedEmail(userId) {
  const { error } = await database().from(TABLES.confirmed).delete().eq('user_id', userId);
  if (error) {
    throw error;
  }
}

// "otter@example.com" as "o***r@example.com". Pages never show the whole
// address.
export function maskEmail(address) {
  if (typeof address !== 'string' || !address.includes('@')) {
    return null;
  }
  const at = address.lastIndexOf('@');
  const name = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (name.length <= 2) {
    return `${name.charAt(0)}***@${domain}`;
  }
  return `${name.charAt(0)}***${name.charAt(name.length - 1)}@${domain}`;
}

// ---------------------------------------------------------------------------
// The browser that asked
// ---------------------------------------------------------------------------

// This browser's random value, made and set if it has none yet (a browser
// that has one keeps it, so its sign-in and reset links both work).
function browserValue(request, response) {
  let value = readCookie(request, BROWSER_COOKIE);
  if (!TOKEN.test(value)) {
    value = randomToken(32);
  }
  setCookie(response, BROWSER_COOKIE, value, BROWSER_COOKIE_SECONDS);
  return value;
}

export function sameBrowser(request, row) {
  const value = readCookie(request, BROWSER_COOKIE);
  if (!TOKEN.test(value) || !row.browser_hash) {
    return false;
  }
  return safeEqual(sha256(value), row.browser_hash);
}

// ---------------------------------------------------------------------------
// Codes and links
// ---------------------------------------------------------------------------

// Reset codes keep the last of the day's quota; the rest are ordinary.
export function emailKindFor(purpose) {
  if (purpose === 'reset') {
    return EMAIL_KINDS.reserved;
  }
  return EMAIL_KINDS.ordinary;
}

function live(row, now = Date.now()) {
  if (!row) {
    return false;
  }
  if (row.attempts >= CODE_ATTEMPTS) {
    return false;
  }
  return new Date(row.expires_at).getTime() > now;
}

async function deleteRow(id) {
  const { error } = await database().from(TABLES.codes).delete().eq('id', id);
  if (error) {
    throw error;
  }
}

export async function deleteEmailCode(row) {
  await deleteRow(row.id);
}

async function updateRow(row, fields) {
  const { error } = await database().from(TABLES.codes).update(fields).eq('id', row.id);
  if (error) {
    throw error;
  }
}

async function countWrongTry(row) {
  await updateRow(row, { attempts: row.attempts + 1 });
}

// The live row for a purpose, found by flow or by account, or null. A dead
// row (expired, out of tries) is deleted on sight.
async function findRow(purpose, { flow = null, userId = null }) {
  let lookup = database().from(TABLES.codes).select(CODE_COLUMNS).eq('purpose', purpose);
  if (flow !== null) {
    if (typeof flow !== 'string' || flow.length < 8 || flow.length > 200) {
      return null;
    }
    lookup = lookup.eq('flow_hash', sha256(flow));
  } else if (userId !== null) {
    lookup = lookup.eq('user_id', userId);
  } else {
    return null;
  }
  const { data, error } = await lookup.maybeSingle();
  if (error) {
    throw error;
  }
  if (data && !live(data)) {
    await deleteRow(data.id);
    return null;
  }
  return data;
}

// Emails a fresh code and link, replacing any earlier one for this account
// and purpose. purpose: "sign-in", "reset" or "confirm". flow: required for
// sign-in and reset, none for confirm. Throws when the email could not be
// sent (and leaves no live code): EmailQuotaError when the quota is
// reached (answer with quotaFailure), otherwise answer email_send_failed.
export async function sendEmailCode({ request, response, purpose, account, address, flow = null }) {
  if (purpose !== 'confirm' && (typeof flow !== 'string' || flow.length < 8)) {
    throw new Error(`a ${purpose} code needs a flow`);
  }
  const code = randomDigits();
  const token = randomToken(32);
  let flowHash = null;
  if (flow !== null) {
    flowHash = sha256(flow);
  }
  let browserHash = null;
  if (purpose !== 'confirm') {
    browserHash = sha256(browserValue(request, response));
  }
  const row = {
    user_id: account.id,
    purpose,
    address,
    flow_hash: flowHash,
    code_hash: await hashCode(code),
    link_hash: sha256(token),
    browser_hash: browserHash,
    attempts: 0,
    verified_at: null,
    expires_at: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
  };
  const { data, error } = await database().from(TABLES.codes).upsert(row, { onConflict: 'user_id,purpose' }).select('id').single();
  if (error) {
    throw error;
  }
  const link = `${siteUrl()}${LINK_PATHS[purpose](token)}`;
  try {
    await sendEmail({
      to: address,
      kind: emailKindFor(purpose),
      ...codeEmail({ purpose, username: account.username, code, link, minutes: CODE_MINUTES, locale: account.locale }),
    });
  } catch (cause) {
    await deleteRow(data.id);
    throw cause;
  }
}

function digitsOf(typed) {
  if (typed === null || typed === undefined) {
    return '';
  }
  return String(typed).replace(/\D/g, '');
}

// The live row when typed is its code, otherwise null. A wrong code counts
// a try. Give flow (sign-in, reset) or userId (confirm). Nothing is deleted:
// the caller deletes the row once the step it guards is done.
export async function checkEmailCode({ purpose, flow = null, userId = null, typed }) {
  const row = await findRow(purpose, { flow, userId });
  if (!row) {
    return null;
  }
  const digits = digitsOf(typed);
  if (digits.length !== 6 || !(await codeMatches(digits, row.code_hash))) {
    await countWrongTry(row);
    return null;
  }
  return row;
}

// A link token as a page sends it back, or null when it cannot be one.
export function linkToken(value) {
  if (typeof value !== 'string' || !TOKEN.test(value)) {
    return null;
  }
  return value;
}

// The emailed link, sent back by the page it landed on. -> { row } with the
// row now marked verified and the link spent, or { error } with
// "email_link_expired" or "email_link_other_browser" (which counts a try).
// For sign-in and reset the request must come from the browser that asked.
export async function useEmailLink({ request, purpose, token }) {
  const link = linkToken(token);
  if (!link) {
    return { error: 'email_link_expired' };
  }
  const { data, error } = await database()
    .from(TABLES.codes)
    .select(CODE_COLUMNS)
    .eq('purpose', purpose)
    .eq('link_hash', sha256(link))
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!live(data)) {
    return { error: 'email_link_expired' };
  }
  if (purpose !== 'confirm' && !sameBrowser(request, data)) {
    await countWrongTry(data);
    return { error: 'email_link_other_browser' };
  }
  const verifiedAt = new Date().toISOString();
  await updateRow(data, { verified_at: verifiedAt, link_hash: null });
  return { row: { ...data, verified_at: verifiedAt, link_hash: null } };
}

// The live row for a flow once its email is proven: the link was followed,
// or the code was right (which also marks it verified). Otherwise null.
export async function proveEmail({ purpose, flow, typed }) {
  const found = await findRow(purpose, { flow });
  if (found && found.verified_at) {
    return found;
  }
  if (typed === undefined || typed === null || typed === '') {
    return null;
  }
  const row = await checkEmailCode({ purpose, flow, typed });
  if (!row) {
    return null;
  }
  const verifiedAt = new Date().toISOString();
  await updateRow(row, { verified_at: verifiedAt });
  return { ...row, verified_at: verifiedAt };
}

// Gives a row a new flow token (the old one stops working) and returns it.
// For a reset whose link was followed in a new tab: that tab carries on.
export async function renewFlow(row) {
  const flow = randomToken(32);
  await updateRow(row, { flow_hash: sha256(flow) });
  return flow;
}

// Counts a wrong try against a flow's row (a wrong second factor at the
// end of a reset, say), so five of anything end it.
export async function failFlowTry(row) {
  await countWrongTry(row);
}

// ---------------------------------------------------------------------------
// What pages are told
// ---------------------------------------------------------------------------

// { resting, until } for one kind of email, so a page can grey out its
// button. Never resting when email is off.
export async function emailQuotaView(kind) {
  if (!emailConfigured()) {
    return { resting: false, until: null };
  }
  return emailQuotaState(kind);
}

// Answers 503 email_quota_reached, with until, when cause is the quota;
// returns whether it did.
export function quotaFailure(response, cause) {
  if (!(cause instanceof EmailQuotaError)) {
    return false;
  }
  fail(response, 503, 'email_quota_reached', { until: cause.until });
  return true;
}

// Expired rows, for a daily clean-up. Live rows are never touched.
export async function sweepEmailCodes() {
  const { error } = await database().from(TABLES.codes).delete().lt('expires_at', new Date().toISOString());
  if (error) {
    throw error;
  }
}
```

### 6.11 `api/_lib/email/sign-in.js`

Only for projects whose sign-in has a second step. How to call it is in
section 9.3.

```js
// Email as a backup sign-in step, for a project whose sign-in already has
// a second step (an authenticator app, a passkey, Telegram). These helpers
// are called from the project's own sign-in route; nothing here creates a
// sign-in challenge or a session by itself.
//
// Email is never enough to turn 2FA on: an account whose only "factor"
// would be email has no 2FA. Once 2FA is on, email is accepted as the
// second step, as Telegram is: offer it when emailUsable(account).
//
// flow: the sign-in challenge's own reference (its id, or the token the
// page holds), so a code only works for the sign-in it was sent for.

import { errorDetail, fail, ok } from './http.js';
import { limited } from './limits.js';
import { host } from './host.js';
import { logTag } from './config.js';
import { emailConfigured } from './send.js';
import { sha256 } from './crypto.js';
import {
  EMAIL_KINDS,
  confirmedEmail,
  emailUsable,
  sendEmailCode,
  checkEmailCode,
  useEmailLink,
  deleteEmailCode,
  emailQuotaView,
  quotaFailure,
} from './codes.js';

// What the sign-in step's answer says about email, next to the project's
// other methods: { email, emailQuota }. email: offer it. emailQuota:
// { resting, until }, to grey out "Email me a code".
export async function emailSignInOffer(account) {
  const email = await emailUsable(account);
  let emailQuota = { resting: false, until: null };
  if (email) {
    emailQuota = await emailQuotaView(EMAIL_KINDS.ordinary);
  }
  return { email, emailQuota };
}

// "Email me a code" on the sign-in step: answers { sent: true } or an
// error (email_off, email_not_confirmed, rate_limited,
// email_quota_reached, email_send_failed).
export async function sendSignInEmail(request, response, { account, flow }) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  const address = await confirmedEmail(account);
  if (!address) {
    return fail(response, 400, 'email_not_confirmed');
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  try {
    await sendEmailCode({ request, response, purpose: 'sign-in', account, address, flow });
  } catch (cause) {
    if (quotaFailure(response, cause)) {
      return;
    }
    console.error(`${logTag()} sign-in email:`, errorDetail(cause));
    return fail(response, 502, 'email_send_failed');
  }
  return ok(response, { sent: true });
}

// Whether typed is the code emailed for this sign-in. When it is, the code
// is spent; the caller then signs the account in as it does for its other
// second steps. A wrong code counts a try on the code as well.
export async function signInCodeRight({ account, flow, typed }) {
  if (!(await emailUsable(account))) {
    return false;
  }
  const row = await checkEmailCode({ purpose: 'sign-in', flow, typed });
  if (!row || row.user_id !== account.id) {
    return false;
  }
  await deleteEmailCode(row);
  return true;
}

// The emailed sign-in link, sent back from /login#email=<token> by the
// page it landed on. Signs that browser in (host.signIn) and answers
// { ok: true }, or answers an error. flowStillLive(account, flowHash):
// optional, the project's own check that the sign-in the email was sent
// for is still open; flowHash is the SHA-256 (hex, crypto.js sha256) of the
// flow given to sendSignInEmail. The project then ends that sign-in
// challenge itself, as after any other second step.
export async function signInWithLink(request, response, token, { flowStillLive = async () => true } = {}) {
  if (await limited(request, response, 'codeCheck', [`l:${sha256(String(token))}`])) {
    return;
  }
  const used = await useEmailLink({ request, purpose: 'sign-in', token });
  if (used.error) {
    return fail(response, 401, used.error);
  }
  await deleteEmailCode(used.row);
  const account = await host.loadAccount(used.row.user_id);
  if (!account || (await confirmedEmail(account)) !== used.row.address || !(await flowStillLive(account, used.row.flow_hash))) {
    return fail(response, 401, 'email_link_expired');
  }
  await host.signIn(request, response, account, 'email');
  await host.audit(request, 'auth.signed_in', account, { method: 'email-link' });
  return ok(response);
}
```

### 6.12 `api/_lib/email/web.js`

Only for projects whose API routes are Web-standard handlers (section 2.6).
A route file then looks like this, here `app/api/email/address/route.js`:

```js
import address from '../../../../lib/email/routes/address.js';
import { webHandler } from '../../../../lib/email/web.js';

export const runtime = 'nodejs';

const handler = webHandler(address);
export { handler as GET, handler as POST };
```

`reset/route.js` exports `handler as POST` only, and `cleanup/route.js`
`handler as GET` only.

```js
// Runs the email routes (written as Node (request, response) handlers)
// inside Web-standard handlers that take a Request and return a Response:
// Next.js App Router route handlers (app/api/.../route.js), and Vercel
// functions written as `export function POST(request)`.
//
//   import address from '<path>/email/address.js';
//   import { webHandler } from '<path>/email/web.js';
//
//   export const runtime = 'nodejs'; // Next.js: never 'edge'
//   const handler = webHandler(address);
//   export { handler as GET, handler as POST };
//
// The Node.js runtime is needed (the codes use node:crypto's scrypt): a
// route on the Edge runtime will not work. Cookies the routes set (the
// asking browser's cookie, and the session cookie host.signIn sets on
// `response`) arrive on the Response as Set-Cookie headers, so host.signIn
// must set its cookie on `response` (http.js setCookie) rather than through
// a framework helper.

// The Request's headers as Node's request.headers: lowercase names.
function nodeHeaders(webRequest) {
  const headers = {};
  for (const [name, value] of webRequest.headers) {
    headers[name.toLowerCase()] = value;
  }
  return headers;
}

// A response object with the parts of Node's ServerResponse the email
// routes use. finish(status, headers, text) is called once, by end().
function nodeResponse(finish) {
  const stored = new Map();
  return {
    statusCode: 200,
    headersSent: false,
    setHeader(name, value) {
      stored.set(name.toLowerCase(), value);
    },
    getHeader(name) {
      return stored.get(name.toLowerCase());
    },
    end(text) {
      if (this.headersSent) {
        return;
      }
      this.headersSent = true;
      const headers = new Headers();
      for (const [name, value] of stored) {
        if (Array.isArray(value)) {
          for (const each of value) {
            headers.append(name, String(each));
          }
        } else {
          headers.set(name, String(value));
        }
      }
      let body = null;
      if (text !== undefined && text !== null) {
        body = text;
      }
      finish(this.statusCode, headers, body);
    },
  };
}

// (nodeHandler) -> async (Request) => Response
export function webHandler(nodeHandler) {
  return async (webRequest) => {
    const url = new URL(webRequest.url);
    let body;
    if (webRequest.method !== 'GET' && webRequest.method !== 'HEAD') {
      body = await webRequest.text();
    }
    const request = {
      method: webRequest.method,
      url: url.pathname + url.search,
      query: Object.fromEntries(url.searchParams),
      headers: nodeHeaders(webRequest),
      body,
      socket: null,
    };
    let answered = null;
    const response = nodeResponse((status, headers, text) => {
      answered = new Response(text, { status, headers });
    });
    await nodeHandler(request, response);
    if (answered === null) {
      return new Response(JSON.stringify({ ok: false, error: 'server_error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    return answered;
  };
}
```

---

## 7. Routes

Every answer is JSON: `{ ok: true, ... }`, or `{ ok: false, error: "<code>" }`
with an HTTP status. Each error code has a sentence under `error.<code>` in
section 10.

| Error | Status | When |
| --- | --- | --- |
| `signed_out` | 401 | `/api/email/address` with nobody signed in |
| `password_wrong` | 401 | the password asked for again was wrong |
| `reauth_needed` | 401 | an account with no password has not signed in recently enough to change its address |
| `email_invalid` | 400 | the address given to `set` is not an email address |
| `email_in_use` | 409 | another account has that address (from `host.setEmail`) |
| `email_off` | 400 | `RESEND_API_KEY` or `EMAIL_FROM` is blank |
| `email_missing` | 400 | the account has no email address |
| `email_not_confirmed` | 400 | a sign-in code asked for an account with no confirmed address |
| `code_wrong` | 401 | wrong, expired or used-up code; a wrong second factor at the end of a reset |
| `email_link_expired` | 400/401 | the link expired, was used, or belongs to another account |
| `email_link_other_browser` | 401 | a sign-in or reset link opened in another browser |
| `email_changed` | 409 | the account's address changed after the code was sent |
| `flow_expired` | 401 | a reset finished without a proven email, or after too long |
| `email_quota_reached` | 503 | the quota is used up; carries `until` |
| `email_send_failed` | 502 | Resend refused for another reason, or did not answer |
| `rate_limited` | 429 | too many tries; carries a `Retry-After` header |
| `bad_request`, `bad_origin`, `bad_content_type`, `method_not_allowed`, `server_error` | 400, 403, 415, 405, 500 | the usual |

A password the project refuses at the end of a reset answers 400 with the
project's own code from `host.passwordProblem` (for example
`password_short`). The project's locale files already have those.

### 7.1 `api/email/address.js`

```js
// /api/email/address  Confirming the signed-in account's email address.
//
// GET                                   -> status (below)
// POST { action: "start", password }    -> { sent: true }  emails a code and
//                                          a link to the account's address
// POST { action: "confirm", code }      -> status          the emailed code
// POST { action: "confirm", link }      -> status          the link's token,
//                                          from /account?emailConfirm=
// POST { action: "remove", password }   -> status          email codes stop
// POST { action: "set", email, password }
//                                       -> status + { sent, sendError }
//                                          only where host.canSetEmail: saves
//                                          the account's email and emails a
//                                          code to confirm it
//
// status: { available, confirmed, address, resting, until, asksPassword,
//           canSetEmail }
//   available     the site sends email (RESEND_API_KEY and EMAIL_FROM set)
//   confirmed     the account's current address is confirmed
//   address       the address masked ("o***r@example.com"), never whole
//   resting       the quota for ordinary email is used up until "until", so
//                 Confirm my email is greyed out
//   asksPassword  the page asks for the password before a change; false for
//                 an account with no password (host.sessionFresh decides)
//   canSetEmail   the page offers to add or change the address
//
// The password is asked for again before adding, changing or removing the
// address. The confirmation is for the address the code was sent to: if
// the account's email changed in between, it is refused (email_changed).

import { route, guard, readJson, ok, fail, errorDetail } from '../_lib/email/http.js';
import { limited } from '../_lib/email/limits.js';
import { host } from '../_lib/email/host.js';
import { emailConfigured } from '../_lib/email/send.js';
import { logTag } from '../_lib/email/config.js';
import {
  EMAIL_KINDS,
  EmailQuotaError,
  normaliseEmail,
  confirmedEmail,
  saveConfirmedEmail,
  removeConfirmedEmail,
  maskEmail,
  sendEmailCode,
  checkEmailCode,
  useEmailLink,
  deleteEmailCode,
  emailQuotaView,
} from '../_lib/email/codes.js';

async function status(account) {
  const [confirmed, quota, asksPassword, canSetEmail] = await Promise.all([
    confirmedEmail(account),
    emailQuotaView(EMAIL_KINDS.ordinary),
    host.asksPassword(account),
    host.canSetEmail(account),
  ]);
  return {
    available: emailConfigured(),
    confirmed: Boolean(confirmed),
    address: maskEmail(normaliseEmail(account.email)),
    resting: quota.resting,
    until: quota.until,
    asksPassword,
    canSetEmail,
  };
}

// The password again, under its own limit; for an account with no
// password, a recent sign-in instead. True when it holds; otherwise false
// after answering.
async function reauthenticated(request, response, body, account) {
  if (await limited(request, response, 'reauth', [`u:${account.id}`])) {
    return false;
  }
  if (!(await host.asksPassword(account))) {
    if (await host.sessionFresh(request, account)) {
      return true;
    }
    fail(response, 401, 'reauth_needed');
    return false;
  }
  if (typeof body.password !== 'string' || !(await host.passwordRight(account, body.password))) {
    fail(response, 401, 'password_wrong');
    return false;
  }
  return true;
}

// Emails a confirming code to address. Returns null when it went, or the
// error code when it did not (the caller decides whether that fails).
async function sendConfirmCode(request, response, account, address) {
  try {
    await sendEmailCode({ request, response, purpose: 'confirm', account, address });
  } catch (cause) {
    if (cause instanceof EmailQuotaError) {
      return { code: 'email_quota_reached', until: cause.until };
    }
    console.error(`${logTag()} confirm email:`, errorDetail(cause));
    return { code: 'email_send_failed' };
  }
  return null;
}

async function start(request, response, body, account) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  const address = normaliseEmail(account.email);
  if (!address) {
    return fail(response, 400, 'email_missing');
  }
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  const failure = await sendConfirmCode(request, response, account, address);
  if (failure && failure.code === 'email_quota_reached') {
    return fail(response, 503, failure.code, { until: failure.until });
  }
  if (failure) {
    return fail(response, 502, failure.code);
  }
  return ok(response, { sent: true });
}

// "set": a new address for the account, where the project had no way to set
// one. Saved even when the confirming email cannot go out now: the page
// then offers Confirm my email again later.
async function setAddress(request, response, body, account) {
  if (!(await host.canSetEmail(account))) {
    return fail(response, 400, 'bad_request');
  }
  const address = normaliseEmail(body.email);
  if (!address) {
    return fail(response, 400, 'email_invalid');
  }
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  if (address !== normaliseEmail(account.email)) {
    const problem = await host.setEmail(account, address);
    if (problem) {
      return fail(response, 409, problem);
    }
    await removeConfirmedEmail(account.id);
    await host.audit(request, 'email.changed', account);
  }
  const updated = { ...account, email: address };
  if ((await confirmedEmail(updated)) || !emailConfigured()) {
    return ok(response, { ...(await status(updated)), sent: false, sendError: null });
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  const failure = await sendConfirmCode(request, response, updated, address);
  let sendError = null;
  if (failure) {
    sendError = failure.code;
  }
  return ok(response, { ...(await status(updated)), sent: failure === null, sendError });
}

async function confirm(request, response, body, account) {
  if (await limited(request, response, 'codeCheck', [`u:${account.id}`])) {
    return;
  }
  let row;
  if (body.link !== undefined) {
    const used = await useEmailLink({ request, purpose: 'confirm', token: body.link });
    if (used.error || used.row.user_id !== account.id) {
      return fail(response, 400, 'email_link_expired');
    }
    row = used.row;
  } else {
    row = await checkEmailCode({ purpose: 'confirm', userId: account.id, typed: body.code });
    if (!row) {
      return fail(response, 401, 'code_wrong');
    }
  }
  await deleteEmailCode(row);
  if (normaliseEmail(account.email) !== row.address) {
    return fail(response, 409, 'email_changed');
  }
  await saveConfirmedEmail(account, row.address);
  await host.audit(request, 'email.confirmed', account);
  return ok(response, await status(account));
}

async function remove(request, response, body, account) {
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  await removeConfirmedEmail(account.id);
  await host.audit(request, 'email.removed', account);
  return ok(response, await status(account));
}

const ACTIONS = new Map([
  ['start', start],
  ['confirm', confirm],
  ['remove', remove],
  ['set', setAddress],
]);

export default route('email/address', async (request, response) => {
  if (guard(request, response, ['GET', 'POST'])) {
    return;
  }
  const account = await host.currentAccount(request);
  if (!account) {
    return fail(response, 401, 'signed_out');
  }
  if (request.method === 'GET') {
    return ok(response, await status(account));
  }
  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  const action = ACTIONS.get(body.action);
  if (!action) {
    return fail(response, 400, 'bad_request');
  }
  await action(request, response, body, account);
});
```

### 7.2 `api/email/reset.js`

```js
// /api/email/reset  A forgotten password, reset with a code or link emailed
// to the account's confirmed address. POST { action, ... }.
//
//   status   {}                            -> { available, emailQuota }
//            available: the site sends email. emailQuota: { resting, until }
//            for reset emails, so the page can grey out its button first.
//   send     { identifier }                -> { sent: true, flow }
//            Emails a code and a link when the name belongs to an account
//            that may reset here and has a confirmed address. The answer is
//            the same either way (a flow nobody can finish when nothing was
//            sent), so it never says whether an account exists.
//   check    { flow, code }                -> { proven: true, secondFactor }
//            The code from the email. secondFactor: finish also needs the
//            account's second factor (2FA is on).
//   link     { link }                      -> { proven: true, flow, secondFactor }
//            The link's token, from /reset#email=, in the browser that asked
//            for the email. That tab carries on with the new flow; the old
//            one stops working.
//   finish   { flow, newPassword, factorCode? } -> { signedIn: true }
//            Once the email is proven: sets the new password, signs every
//            other device out, signs this one in, and emails a notice.
//
// Reset emails are reserved email (quota.js): they keep the last of the
// day's quota, after sign-in and confirming emails have stopped.

import { route, guard, readJson, ok, fail, errorDetail } from '../_lib/email/http.js';
import { limited } from '../_lib/email/limits.js';
import { host } from '../_lib/email/host.js';
import { emailConfigured, sendEmail, resetNoticeEmail } from '../_lib/email/send.js';
import { randomToken, sha256 } from '../_lib/email/crypto.js';
import { logTag } from '../_lib/email/config.js';
import {
  EMAIL_KINDS,
  confirmedEmail,
  sendEmailCode,
  useEmailLink,
  proveEmail,
  renewFlow,
  failFlowTry,
  deleteEmailCode,
  emailQuotaView,
  quotaFailure,
} from '../_lib/email/codes.js';

async function status(response) {
  return ok(response, { available: emailConfigured(), emailQuota: await emailQuotaView(EMAIL_KINDS.reserved) });
}

async function send(request, response, body) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  let typed = '';
  if (body.identifier !== undefined && body.identifier !== null) {
    typed = String(body.identifier);
  }
  const identifier = typed.trim().toLowerCase().slice(0, 254);
  if (identifier === '') {
    return fail(response, 400, 'bad_request');
  }
  if (await limited(request, response, 'resetLookup', [`id:${sha256(identifier)}`])) {
    return;
  }
  if (await host.refusedAsBot(request, response, body)) {
    return;
  }
  // Resting is said to everyone alike, before the name is looked up.
  const quota = await emailQuotaView(EMAIL_KINDS.reserved);
  if (quota.resting) {
    return fail(response, 503, 'email_quota_reached', { until: quota.until });
  }
  const flow = randomToken(32);
  const account = await host.findAccountForReset(identifier);
  let address = null;
  if (account) {
    address = await confirmedEmail(account);
  }
  if (!account || !address) {
    return ok(response, { sent: true, flow });
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  try {
    await sendEmailCode({ request, response, purpose: 'reset', account, address, flow });
  } catch (cause) {
    if (quotaFailure(response, cause)) {
      return;
    }
    console.error(`${logTag()} reset email:`, errorDetail(cause));
    return fail(response, 502, 'email_send_failed');
  }
  await host.audit(request, 'reset.email_sent', account);
  return ok(response, { sent: true, flow });
}

// The account a proven row belongs to, while it may still reset here with
// the same address; otherwise null (and the row is ended).
async function accountFor(row) {
  const account = await host.loadAccount(row.user_id);
  if (!account || (await confirmedEmail(account)) !== row.address) {
    await deleteEmailCode(row);
    return null;
  }
  return account;
}

async function check(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`f:${sha256(String(body.flow))}`])) {
    return;
  }
  const row = await proveEmail({ purpose: 'reset', flow: body.flow, typed: body.code });
  if (!row) {
    return fail(response, 401, 'code_wrong');
  }
  const account = await accountFor(row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  return ok(response, { proven: true, secondFactor: await host.secondFactorRequired(account) });
}

async function followLink(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`l:${sha256(String(body.link))}`])) {
    return;
  }
  const used = await useEmailLink({ request, purpose: 'reset', token: body.link });
  if (used.error) {
    return fail(response, 401, used.error);
  }
  const account = await accountFor(used.row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  const flow = await renewFlow(used.row);
  return ok(response, { proven: true, flow, secondFactor: await host.secondFactorRequired(account) });
}

async function finish(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`f:${sha256(String(body.flow))}`])) {
    return;
  }
  const row = await proveEmail({ purpose: 'reset', flow: body.flow });
  if (!row) {
    return fail(response, 401, 'flow_expired');
  }
  const account = await accountFor(row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  const problem = await host.passwordProblem(account, body.newPassword);
  if (problem) {
    return fail(response, 400, problem);
  }
  if ((await host.secondFactorRequired(account)) && !(await host.secondFactorRight(account, body))) {
    await failFlowTry(row);
    await host.audit(request, 'reset.failed', account, { reason: 'second_factor' });
    return fail(response, 401, 'code_wrong');
  }
  await deleteEmailCode(row);
  await host.setPassword(account, body.newPassword);
  await host.signIn(request, response, account, 'email-reset');
  await host.audit(request, 'reset.password_reset', account, { method: 'email' });
  // Awaited, since a serverless function may stop once it has answered; a
  // notice that fails is logged and the reset still stands.
  try {
    await sendEmail({ to: row.address, kind: EMAIL_KINDS.reserved, ...resetNoticeEmail({ username: account.username, locale: account.locale }) });
  } catch (cause) {
    console.warn(`${logTag()} reset notice not sent:`, errorDetail(cause));
  }
  return ok(response, { signedIn: true });
}

const ACTIONS = new Map([
  ['send', send],
  ['check', check],
  ['link', followLink],
  ['finish', finish],
]);

export default route('email/reset', async (request, response) => {
  if (guard(request, response, ['POST'])) {
    return;
  }
  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  if (body.action === 'status') {
    return status(response);
  }
  const action = ACTIONS.get(body.action);
  if (!action) {
    return fail(response, 400, 'bad_request');
  }
  await action(request, response, body);
});
```

### 7.3 `api/email/cleanup.js` (optional)

```js
// GET /api/email/cleanup  Daily, from Vercel Cron (vercel.json), which sends
// "Authorization: Bearer <CRON_SECRET>". Deletes expired email codes and
// old rate-limit counters. Optional: expired codes are also ignored and
// deleted on sight, so this only keeps the tables small.

import { route, guard, ok, fail, headerText } from '../_lib/email/http.js';
import { optionalEnv, TABLES } from '../_lib/email/config.js';
import { safeEqual } from '../_lib/email/crypto.js';
import { sweepEmailCodes } from '../_lib/email/codes.js';
import { database } from '../_lib/email/db.js';

export default route('email/cleanup', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  const secret = optionalEnv('CRON_SECRET');
  if (secret === '' || !safeEqual(headerText(request, 'authorization'), `Bearer ${secret}`)) {
    return fail(response, 401, 'unauthorised');
  }
  await sweepEmailCodes();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { error } = await database().from(TABLES.rateLimits).delete().lt('window_start', dayAgo);
  if (error) {
    throw error;
  }
  return ok(response);
});
```

In `vercel.json`, next to any other crons (the time is UTC; pick any
minute):

```json
{
  "crons": [{ "path": "/api/email/cleanup", "schedule": "17 3 * * *" }]
}
```

---

## 8. Browser files

Plain ES modules with no build step, under `js/`.

### 8.1 `js/email-ui.js`

What every page with an email button shares. English is built in, so it
works on a site with no i18n. On a site with i18n, call `setEmailUi` once at
start-up, before any email page code runs. With the GFTV i18n runtime
(`i18n-retrofit-spec.md`), that is:

```js
import { setEmailUi } from './email-ui.js';
import { translate, getLocale, onChange } from './i18n.js';

setEmailUi({ t: translate, locale: getLocale, onLanguageChange: onChange });
```

```js
// What every page with an email button shares: talking to the email
// routes, error sentences, greying out a button while Resend's quota is
// used up, and taking a token out of the address bar.
//
// Strings: English is built in, so this works on a site with no i18n. A
// site with i18n hands over its own lookup once, at start-up:
//
//   setEmailUi({ t: translate, locale: getLocale, onLanguageChange: onChange });
//
// t(key, params) returns the sentence, locale() the reader's language for
// Intl, and onLanguageChange(callback) calls back after a switch. The keys
// are the ones in the spec's locale files (email.*, error.*).

const ENGLISH = {
  'email.sent': 'Email sent. Check your inbox, and your spam folder too.',
  'email.state-confirmed': 'Confirmed. Codes go to {address}.',
  'email.state-none': 'Not confirmed. Codes would go to {address}.',
  'email.state-missing': 'This account has no email address.',
  'email.sent-to': 'We emailed a code to {address}. Type it here, or press the button in the email.',
  'email.done': 'Email confirmed.',
  'email.link-busy': 'Signing you in with the link from your email...',
  'email.reset-sent': 'If that account has a confirmed email, a code is on its way. It expires in 10 minutes.',
  'email.reset-proven': 'Email confirmed. Now choose a new password.',
  'email.reset-done': 'Password changed. You are signed in.',
  'email.resting': 'Email codes are unavailable until {time}. Use another way to continue, or try again then.',
  'error.email_quota_reached': 'Email codes are unavailable right now. Use another way to continue, or try again later.',
  'error.email_off': 'Email is not available on this site.',
  'error.email_not_confirmed': 'This account has no confirmed email address.',
  'error.email_missing': 'This account has no email address.',
  'error.email_send_failed': 'The email could not be sent right now. Try another way, or try again later.',
  'error.email_link_expired': 'That email link has expired or was already used. Start again.',
  'error.email_link_other_browser': 'Open the email link in the browser where you asked for it, or type the code from the email there.',
  'error.email_invalid': 'That email address does not look right.',
  'error.email_in_use': 'Another account already uses that email address.',
  'error.reauth_needed': 'For your security, sign in again, then try this again.',
  'error.email_changed': 'Your email address changed after the code was sent. Confirm the new one.',
  'error.flow_expired': 'That took too long. Start again.',
  'error.code_wrong': 'That code is not right.',
  'error.password_wrong': 'That password is not right.',
  'error.rate_limited': 'Too many tries. Wait a few minutes and try again.',
  'error.signed_out': 'You are signed out. Sign in and try again.',
  'error.bad_request': 'That request was not understood. Reload the page and try again.',
  'error.server_error': 'Something went wrong on our side. Please try again.',
  'error.offline': 'You appear to be offline.',
  'error.generic': 'Something went wrong. Please try again.',
};

function englishT(key, params) {
  let text = key;
  if (Object.prototype.hasOwnProperty.call(ENGLISH, key)) {
    text = ENGLISH[key];
  }
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (params && name in params) {
      return String(params[name]);
    }
    return whole;
  });
}

const noLocale = () => undefined;

let ui = { t: englishT, locale: noLocale, onLanguageChange: null };

export function setEmailUi({ t, locale, onLanguageChange } = {}) {
  ui = { t: englishT, locale: noLocale, onLanguageChange: null };
  if (typeof t === 'function') {
    ui.t = t;
  }
  if (typeof locale === 'function') {
    ui.locale = locale;
  }
  if (typeof onLanguageChange === 'function') {
    ui.onLanguageChange = onLanguageChange;
  }
  if (ui.onLanguageChange) {
    ui.onLanguageChange(redrawRestingNotes);
  }
}

export function emailT(key, params) {
  return ui.t(key, params);
}

// A failed request: code is the server's error code (or "offline",
// "generic"), detail the rest of its answer.
export class EmailApiError extends Error {
  constructor(code, status, detail = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export async function emailApi(path, body) {
  const options = { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new EmailApiError('offline', 0);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON: handled below.
  }
  if (!response.ok || !data || data.ok === false) {
    let code = 'generic';
    let detail = {};
    if (data) {
      detail = data;
      if (data.error) {
        code = data.error;
      }
    }
    throw new EmailApiError(code, response.status, detail);
  }
  return data;
}

// The sentence for an error, in the reader's language.
export function emailErrorText(error) {
  let code = 'generic';
  if (error && error.code) {
    code = error.code;
  }
  const key = `error.${code}`;
  const text = emailT(key);
  if (text === key) {
    return emailT('error.generic');
  }
  return text;
}

// Runs action with the button disabled; an error lands in errorBox.
export async function withButton(button, errorBox, action) {
  const wasDisabled = button.disabled;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (errorBox) {
    errorBox.textContent = '';
  }
  try {
    return await action();
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = emailErrorText(error);
    }
    return undefined;
  } finally {
    button.removeAttribute('aria-busy');
    // A button greyed out while the action ran (email resting) stays so.
    if (button.dataset.resting !== 'true') {
      button.disabled = wasDisabled;
    }
  }
}

// "Email codes are unavailable until 8:00 am. ...": the time in the
// reader's own time zone, with the weekday when it is not today there.
// Without a time, the general sentence.
export function emailRestingText(until) {
  const date = new Date(until);
  if (!until || Number.isNaN(date.getTime())) {
    return emailT('error.email_quota_reached');
  }
  const options = { hour: 'numeric', minute: '2-digit' };
  if (date.toDateString() !== new Date().toDateString()) {
    options.weekday = 'short';
  }
  return emailT('email.resting', { time: new Intl.DateTimeFormat(ui.locale(), options).format(date) });
}

// Greys out an email button while the quota is used up, with one line in
// note saying when it will work again. quota: { resting, until } from the
// server. Not resting: the button works and the line is hidden. The button
// is never hidden, so nobody wonders where email went.
export function showEmailResting(button, note, quota) {
  let resting = false;
  if (quota && quota.resting === true) {
    resting = true;
  }
  button.dataset.resting = String(resting);
  button.disabled = resting;
  note.hidden = !resting;
  if (resting) {
    note.dataset.until = '';
    if (quota.until) {
      note.dataset.until = quota.until;
    }
    note.textContent = emailRestingText(note.dataset.until);
  } else {
    delete note.dataset.until;
    note.textContent = '';
  }
}

// Whether error is the server's email_quota_reached; if so the button is
// greyed out with its line, and the caller shows no other error.
export function restOnQuotaError(error, button, note) {
  if (!error || error.code !== 'email_quota_reached') {
    return false;
  }
  let until = null;
  if (error.detail && typeof error.detail.until === 'string') {
    until = error.detail.until;
  }
  showEmailResting(button, note, { resting: true, until });
  return true;
}

function redrawRestingNotes() {
  document.querySelectorAll('[data-until]').forEach((note) => {
    note.textContent = emailRestingText(note.dataset.until);
  });
}

// "#email=<token>" taken out of the address bar (so it is not kept in the
// history or a bookmark) and returned, or null.
export function takeHashToken(name = 'email') {
  const match = new RegExp(`^#${name}=([A-Za-z0-9_-]{32,64})$`).exec(location.hash);
  if (!match) {
    return null;
  }
  history.replaceState(null, '', location.pathname + location.search);
  return match[1];
}

// "?name=<token>" taken out of the address bar and returned, or null.
export function takeQueryToken(name) {
  const params = new URLSearchParams(location.search);
  const value = params.get(name);
  if (!value || !/^[A-Za-z0-9_-]{32,64}$/.test(value)) {
    return null;
  }
  params.delete(name);
  let search = params.toString();
  if (search !== '') {
    search = `?${search}`;
  }
  history.replaceState(null, '', location.pathname + search + location.hash);
  return value;
}
```

### 8.2 `js/email-account.js`

```js
// The Email box on the account page: confirm the account's address, stop
// email codes, and (where the project had no email form) add or change the
// address. Talks to /api/email/address. Expects the markup in the spec
// ("Account page") and runs once:
//
//   import { startEmailBox } from './email-account.js';
//   startEmailBox();
//
// The link in the confirming email lands on /account?emailConfirm=<token>.
// Opened while signed out, the page sends the reader to sign in and back.

import { emailApi, emailT, emailErrorText, withButton, showEmailResting, restOnQuotaError, takeQueryToken } from './email-ui.js';

const byId = (id) => document.getElementById(id);

// CHANGE if the project's sign-in page takes its "come back to" address
// another way.
const signInUrl = (next) => `/login?next=${encodeURIComponent(next)}`;

let status = null;
let pending = null; // "add", "remove" or "set" while the form is open
let codeSent = false;

function render() {
  if (!status || !status.available) {
    byId('emailBox').hidden = true;
    return;
  }
  byId('emailBox').hidden = false;
  let state = emailT('email.state-missing');
  if (status.address && status.confirmed) {
    state = emailT('email.state-confirmed', { address: status.address });
  } else if (status.address) {
    state = emailT('email.state-none', { address: status.address });
  }
  byId('emailState').textContent = state;
  let busy = false;
  if (codeSent || pending !== null) {
    busy = true;
  }
  let addHidden = false;
  if (status.confirmed || !status.address || busy) {
    addHidden = true;
  }
  byId('emailAdd').hidden = addHidden;
  let quota = status;
  if (addHidden) {
    quota = null;
  }
  showEmailResting(byId('emailAdd'), byId('emailRestingNote'), quota);
  byId('emailRemove').hidden = true;
  if (status.confirmed && !busy) {
    byId('emailRemove').hidden = false;
  }
  byId('emailAddAddress').hidden = true;
  byId('emailChange').hidden = true;
  if (status.canSetEmail && !busy) {
    if (status.address) {
      byId('emailChange').hidden = false;
    } else {
      byId('emailAddAddress').hidden = false;
    }
  }
  byId('emailPasswordForm').hidden = pending === null;
  byId('emailNewField').hidden = pending !== 'set';
  byId('emailNew').required = pending === 'set';
  byId('emailPasswordField').hidden = status.asksPassword === false;
  byId('emailPassword').required = status.asksPassword !== false;
  byId('emailCodeForm').hidden = !codeSent;
  if (codeSent) {
    byId('emailSentNote').textContent = emailT('email.sent-to', { address: status.address });
  }
}

function announce(text) {
  byId('emailNotice').textContent = text;
}

function closeForm() {
  pending = null;
  byId('emailPassword').value = '';
  byId('emailNew').value = '';
}

// "Email sent", then the code form; the quota greys Confirm my email out.
function afterSend(error) {
  if (!error) {
    codeSent = true;
    announce(emailT('email.sent'));
    return;
  }
  if (error.code === 'email_quota_reached') {
    let until = null;
    if (error.detail && error.detail.until) {
      until = error.detail.until;
    }
    status = { ...status, resting: true, until };
    render();
    restOnQuotaError(error, byId('emailAdd'), byId('emailRestingNote'));
    return;
  }
  byId('emailError').textContent = emailErrorText(error);
}

async function runPending() {
  const password = byId('emailPassword').value;
  if (pending === 'add') {
    let failure = null;
    try {
      await emailApi('/api/email/address', { action: 'start', password });
    } catch (error) {
      if (error.code !== 'email_quota_reached') {
        throw error;
      }
      failure = error;
    }
    closeForm();
    afterSend(failure);
  } else if (pending === 'remove') {
    status = await emailApi('/api/email/address', { action: 'remove', password });
    closeForm();
  } else if (pending === 'set') {
    const answer = await emailApi('/api/email/address', { action: 'set', email: byId('emailNew').value, password });
    status = answer;
    closeForm();
    if (answer.sendError) {
      afterSend({ code: answer.sendError, detail: { until: answer.until } });
    } else if (answer.sent) {
      afterSend(null);
    }
  }
  render();
  if (codeSent) {
    byId('emailCode').focus();
  }
}

// Opens the form for a change. Without a password to ask for (and nothing
// to type), the change runs at once.
function begin(kind) {
  pending = kind;
  byId('emailError').textContent = '';
  if (kind !== 'set' && status.asksPassword === false) {
    let button = byId('emailRemove');
    if (kind === 'add') {
      button = byId('emailAdd');
    }
    withButton(button, byId('emailError'), runPending).then(() => {
      pending = null;
      render();
    });
    return;
  }
  render();
  if (kind === 'set') {
    byId('emailNew').focus();
  } else {
    byId('emailPassword').focus();
  }
}

async function submitForm(event) {
  event.preventDefault();
  await withButton(byId('emailPasswordSubmit'), byId('emailError'), runPending);
}

async function submitCode(event) {
  event.preventDefault();
  await withButton(byId('emailCodeSubmit'), byId('emailError'), async () => {
    status = await emailApi('/api/email/address', { action: 'confirm', code: byId('emailCode').value });
    codeSent = false;
    byId('emailCode').value = '';
    render();
    announce(emailT('email.done'));
  });
}

async function confirmFromLink(token) {
  try {
    status = await emailApi('/api/email/address', { action: 'confirm', link: token });
    render();
    announce(emailT('email.done'));
  } catch (error) {
    byId('emailError').textContent = emailErrorText(error);
  }
}

export async function startEmailBox() {
  byId('emailAdd').addEventListener('click', () => begin('add'));
  byId('emailRemove').addEventListener('click', () => begin('remove'));
  byId('emailAddAddress').addEventListener('click', () => begin('set'));
  byId('emailChange').addEventListener('click', () => begin('set'));
  byId('emailPasswordForm').addEventListener('submit', submitForm);
  byId('emailCodeForm').addEventListener('submit', submitCode);
  byId('emailPasswordCancel').addEventListener('click', () => {
    closeForm();
    render();
  });

  const linkToken = new URLSearchParams(location.search).get('emailConfirm');
  try {
    status = await emailApi('/api/email/address');
  } catch (error) {
    if (error.code === 'signed_out' && linkToken) {
      location.assign(signInUrl(`/account?emailConfirm=${linkToken}`));
    }
    return;
  }
  render();
  const token = takeQueryToken('emailConfirm');
  if (token) {
    await confirmFromLink(token);
  }
}
```

### 8.3 `js/email-reset.js`

```js
// The reset page: a forgotten password, reset with a code or link emailed
// to the account's confirmed address. Talks to /api/email/reset. Expects
// the markup in the spec ("Reset page") and runs once:
//
//   import { startEmailReset } from './email-reset.js';
//   startEmailReset();
//
// Three steps: the name (then "Email me a code"), the code from the email,
// and the new password (with the second factor when 2FA is on). The link
// in the email lands on /reset#email=<token> and skips straight to the new
// password, in the browser that asked for the email.
//
// sendFields(): optional, extra fields for "send", such as a Turnstile
// token ({ "cf-turnstile-response": ... }) when host.refusedAsBot checks one.

import { emailApi, emailT, withButton, showEmailResting, restOnQuotaError, takeHashToken } from './email-ui.js';

const byId = (id) => document.getElementById(id);

let flow = null;

function showStep(name) {
  byId('resetStart').hidden = name !== 'start';
  byId('resetCodeStep').hidden = name !== 'code';
  byId('resetPasswordStep').hidden = name !== 'password';
  byId('resetDone').hidden = name !== 'done';
}

function showPasswordStep(secondFactor) {
  byId('resetFactorField').hidden = !secondFactor;
  byId('resetFactorCode').required = secondFactor;
  byId('resetProvenNote').textContent = emailT('email.reset-proven');
  showStep('password');
  byId('resetNewPassword').focus();
}

export async function startEmailReset({ sendFields = () => ({}) } = {}) {
  showStep('start');

  byId('resetStart').addEventListener('submit', (event) => {
    event.preventDefault();
    withButton(byId('resetSend'), byId('resetStartError'), async () => {
      let answer;
      try {
        answer = await emailApi('/api/email/reset', { action: 'send', identifier: byId('resetIdentifier').value, ...sendFields() });
      } catch (error) {
        if (restOnQuotaError(error, byId('resetSend'), byId('resetRestingNote'))) {
          return;
        }
        throw error;
      }
      flow = answer.flow;
      byId('resetSentNote').textContent = emailT('email.reset-sent');
      showStep('code');
      byId('resetCode').focus();
    });
  });

  byId('resetCodeStep').addEventListener('submit', (event) => {
    event.preventDefault();
    withButton(byId('resetCheck'), byId('resetCodeError'), async () => {
      const answer = await emailApi('/api/email/reset', { action: 'check', flow, code: byId('resetCode').value });
      showPasswordStep(answer.secondFactor === true);
    });
  });

  byId('resetPasswordStep').addEventListener('submit', (event) => {
    event.preventDefault();
    withButton(byId('resetFinish'), byId('resetFinishError'), async () => {
      const body = { action: 'finish', flow, newPassword: byId('resetNewPassword').value };
      if (!byId('resetFactorField').hidden) {
        body.factorCode = byId('resetFactorCode').value;
      }
      await emailApi('/api/email/reset', body);
      byId('resetNewPassword').value = '';
      byId('resetDoneNote').textContent = emailT('email.reset-done');
      showStep('done');
    });
  });

  const token = takeHashToken('email');
  if (token) {
    await withButton(byId('resetSend'), byId('resetStartError'), async () => {
      const answer = await emailApi('/api/email/reset', { action: 'link', link: token });
      flow = answer.flow;
      showPasswordStep(answer.secondFactor === true);
    });
    return;
  }

  try {
    const state = await emailApi('/api/email/reset', { action: 'status' });
    showEmailResting(byId('resetSend'), byId('resetRestingNote'), state.emailQuota);
    if (!state.available) {
      byId('resetSend').disabled = true;
      byId('resetStartError').textContent = emailT('error.email_off');
    }
  } catch {
    // The button stays; pressing it shows what is wrong.
  }
}
```

### 8.4 `js/email-sign-in.js`

Only for projects whose sign-in has a second step.

```js
// Email as a sign-in step, on the project's own sign-in page. Two pieces,
// each wired once by that page:
//
//   wireEmailButton  "Email me a code" on the second step: greys out while
//                    the quota is used up, and sends the code through the
//                    project's own sign-in route. The code is then typed in
//                    the page's existing code field, like an authenticator
//                    code, and sent with method "email".
//   followEmailLink  /login#email=<token>: the emailed link, which signs in
//                    only the browser that asked for the email.

import { emailT, emailErrorText, withButton, showEmailResting, restOnQuotaError, takeHashToken } from './email-ui.js';

// button, note: the "Email me a code" button and its resting line.
// quota: { resting, until } from the sign-in step's answer (emailQuota).
// send(): POSTs the project's "email-send" step; throws an EmailApiError
// (or anything with .code) when refused. onSent(message): after the email
// went, with "Email sent. Check your inbox..." for the page to show.
export function wireEmailButton({ button, note, errorBox, quota, send, onSent }) {
  showEmailResting(button, note, quota);
  button.addEventListener('click', () => {
    withButton(button, errorBox, async () => {
      try {
        await send();
      } catch (error) {
        if (restOnQuotaError(error, button, note)) {
          return;
        }
        throw error;
      }
      if (onSent) {
        onSent(emailT('email.sent'));
      }
    });
  });
}

// When the page was opened from the email's link: shows a line while it
// works, POSTs the token with useLink(token) (the project's "email-link"
// step), then calls onSignedIn(). Returns whether there was a link.
export async function followEmailLink({ statusBox, useLink, onSignedIn }) {
  const token = takeHashToken('email');
  if (!token) {
    return false;
  }
  statusBox.textContent = emailT('email.link-busy');
  try {
    await useLink(token);
  } catch (error) {
    statusBox.textContent = emailErrorText(error);
    return true;
  }
  onSignedIn();
  return true;
}
```

---

## 9. Pages

The fragments use the GFTV theme's classes (`btn`, `btn-primary`,
`btn-quiet`, `field`, `actions`, `small`, `muted`, `danger`, `callout`;
see `gftv-theme.md`). Each element the scripts need is found by its `id`,
so a project may restyle freely but must keep the ids. `data-i18n` holds
each element's string key, for a site whose i18n runtime fills them in. The
English inside is what shows without one.

### 9.1 Account page

Put this where the account page lists its security settings, then start it
once the page has loaded:

```html
<section id="emailBox" hidden>
  <h3 data-i18n="email.title">Email</h3>
  <p id="emailState"></p>
  <!-- With 2FA in the project: email.note-2fa. Without: email.note-reset. -->
  <p class="small muted" data-i18n="email.note-reset">A way to reset a forgotten password.</p>
  <div class="actions">
    <button class="btn" type="button" id="emailAdd" hidden data-i18n="email.confirm">Confirm my email</button>
    <button class="btn" type="button" id="emailAddAddress" hidden data-i18n="email.add-address">Add an email address</button>
    <button class="btn btn-quiet" type="button" id="emailChange" hidden data-i18n="email.change">Change email</button>
    <button class="btn btn-quiet" type="button" id="emailRemove" hidden data-i18n="email.remove">Stop email codes</button>
  </div>
  <p class="small muted" id="emailRestingNote" role="status" hidden></p>
  <form id="emailPasswordForm" novalidate hidden>
    <label class="field" id="emailNewField" hidden>
      <span data-i18n="email.address-label">Email</span>
      <input id="emailNew" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254">
    </label>
    <label class="field" id="emailPasswordField">
      <span data-i18n="email.password-label">Password</span>
      <input id="emailPassword" type="password" autocomplete="current-password">
    </label>
    <div class="actions">
      <button class="btn btn-primary" type="submit" id="emailPasswordSubmit" data-i18n="email.continue">Continue</button>
      <button class="btn btn-quiet" type="button" id="emailPasswordCancel" data-i18n="email.cancel">Cancel</button>
    </div>
  </form>
  <form id="emailCodeForm" novalidate hidden>
    <p class="small" id="emailSentNote"></p>
    <label class="field">
      <span data-i18n="email.code-label">Code from the email</span>
      <input id="emailCode" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required>
    </label>
    <div class="actions"><button class="btn btn-primary" type="submit" id="emailCodeSubmit" data-i18n="email.submit-code">Confirm</button></div>
  </form>
  <p class="small" id="emailNotice" role="status"></p>
  <p class="small danger" id="emailError" role="alert"></p>
</section>
<script type="module">
  import { startEmailBox } from '/js/email-account.js';
  startEmailBox();
</script>
```

**Add an email address** and **Change email** appear only where
`host.canSetEmail` is true. The password field hides itself for accounts
with no password (`asksPassword: false`); **Confirm my email** and **Stop
email codes** then act at once.

The confirming email's link opens `/account?emailConfirm=<token>`. The page
confirms the address, takes the token out of the address bar, and says
"Email confirmed." Opened while signed out, it sends the reader to
`/login?next=…` and back (`signInUrl` in `email-account.js`).

### 9.2 Reset page

A page of its own at `/reset` (or wherever `LINK_PATHS.reset` points), with
the site's usual head, header and footer around this. The sign-in page
should link to it ("Forgot your password?").

```html
<main>
  <h1 data-i18n="email.reset-title">Reset your password</h1>

  <form id="resetStart" novalidate>
    <p data-i18n="email.reset-lede">Type your username or email. If the account has a confirmed email address, we will email it a code.</p>
    <label class="field">
      <span data-i18n="email.identifier-label">Username or email</span>
      <input id="resetIdentifier" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required>
    </label>
    <!-- A Turnstile widget goes here when host.refusedAsBot checks one. -->
    <div class="actions"><button class="btn btn-primary" type="submit" id="resetSend" data-i18n="email.send">Email me a code</button></div>
    <p class="small muted" id="resetRestingNote" role="status" hidden></p>
    <p class="small danger" id="resetStartError" role="alert"></p>
  </form>

  <form id="resetCodeStep" novalidate hidden>
    <p id="resetSentNote" role="status"></p>
    <label class="field">
      <span data-i18n="email.code-label">Code from the email</span>
      <input id="resetCode" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required>
    </label>
    <div class="actions"><button class="btn btn-primary" type="submit" id="resetCheck" data-i18n="email.submit-code">Confirm</button></div>
    <p class="small danger" id="resetCodeError" role="alert"></p>
  </form>

  <form id="resetPasswordStep" novalidate hidden>
    <p class="callout" id="resetProvenNote" role="status"></p>
    <label class="field">
      <span data-i18n="email.new-password-label">New password</span>
      <input id="resetNewPassword" type="password" autocomplete="new-password" required>
    </label>
    <label class="field" id="resetFactorField" hidden>
      <span data-i18n="email.factor-code-label">Code from your authenticator app, or a backup code</span>
      <input id="resetFactorCode" type="text" autocomplete="one-time-code" autocapitalize="none" spellcheck="false">
    </label>
    <div class="actions"><button class="btn btn-primary" type="submit" id="resetFinish" data-i18n="email.reset-submit">Set the new password</button></div>
    <p class="small danger" id="resetFinishError" role="alert"></p>
  </form>

  <section id="resetDone" hidden>
    <p id="resetDoneNote" role="status"></p>
    <p><a class="btn btn-primary" href="/account" data-i18n="email.continue">Continue</a></p>
  </section>
</main>
<script type="module">
  import { startEmailReset } from '/js/email-reset.js';
  startEmailReset();
</script>
```

If the project already has a reset page with other ways back in (Telegram,
backup codes), add email to it as one more way instead: the same three
`/api/email/reset` steps, from that page's own script.

### 9.3 Sign-in step (projects with 2FA)

**Server.** In the project's own sign-in route, where it answers with the
second step and checks the method the member chose. `flow` is the sign-in
challenge's id, so a code only works for the sign-in it was sent for:

```js
import { emailSignInOffer, sendSignInEmail, signInCodeRight, signInWithLink } from '../_lib/email/sign-in.js';
import { sha256 } from '../_lib/email/crypto.js';

// 1. Where the first step (password) answers with the second step:
const { email, emailQuota } = await emailSignInOffer(account);
return ok(response, { challenge: token, step: 'verify', methods: { ...methods, email }, emailQuota });

// 2. In the second step, alongside the project's other methods:
if (body.method === 'email-link') {
  // No challenge in the body: the link names its own. On success this
  // signs the browser in through host.signIn; then end the challenge.
  return signInWithLink(request, response, body.link, {
    flowStillLive: async (account, flowHash) => {
      const open = await openSignInChallengeFor(account.id); // the project's own
      return Boolean(open) && sha256(open.id) === flowHash;
    },
  });
}
if (body.method === 'email-send') {
  return sendSignInEmail(request, response, { account, flow: challenge.id });
}
if (body.method === 'email') {
  passed = await signInCodeRight({ account, flow: challenge.id, typed: body.code });
  // then on to the project's usual "passed: end the challenge, create the
  // session" path, as for an authenticator code
}
```

The project's "has a second factor" check must leave email out (section
1.3), and its methods list should offer email only when `methods.email` is
true.

**Page.** In the sign-in page's second step, next to the other methods:

```html
<!-- Inside the sign-in page's second step, next to its other methods. -->
<div class="actions" id="emailSendRow" hidden>
  <button class="btn" type="button" id="emailSend" data-i18n="email.send">Email me a code</button>
  <p class="small muted" id="emailRestingNote" role="status" hidden></p>
</div>
<p class="small muted" id="emailHelp" hidden data-i18n="email.sign-in-help">Press Email me a code, then type the code from the email. On this device you can press the button in the email instead.</p>
```

When the member picks Email, show `#emailSendRow` and `#emailHelp`, and use
the page's existing code field (with the label `email.code-label`). Typing
the code sends `{ challenge, method: 'email', code }` like an authenticator
code. Wire the button and the link once:

```js
import { wireEmailButton, followEmailLink } from './email-sign-in.js';
import { emailApi } from './email-ui.js';

// After the first step answers with { challenge, methods, emailQuota }:
wireEmailButton({
  button: document.getElementById('emailSend'),
  note: document.getElementById('emailRestingNote'),
  errorBox: document.getElementById('codeError'), // the page's own
  quota: answer.emailQuota,
  send: () => emailApi('/api/auth/verify', { challenge: answer.challenge, method: 'email-send' }),
  onSent: (message) => showToast(message), // the page's own
});

// At page load: /login#email=<token>
followEmailLink({
  statusBox: document.getElementById('passwordError'), // the page's own
  useLink: (link) => emailApi('/api/auth/verify', { method: 'email-link', link }),
  onSignedIn: () => location.assign('/account'),
});
```

Use the project's own sign-in route path in place of `/api/auth/verify`.

---

## 10. Strings

Add these to each locale file. They are flat keys, in the format of the
GFTV i18n runtime (`i18n-retrofit-spec.md`); `{name}` is a placeholder. A key
the project already has with the same meaning (`error.code_wrong`,
`error.rate_limited` and the like) can be left as it is.

The emails' own words are in `text.js` (section 6.7).

### 10.1 `en`

```json
{
  "email.title": "Email",
  "email.note-2fa": "A backup second step once you have an authenticator app or a passkey, and a way to reset a forgotten password.",
  "email.note-reset": "A way to reset a forgotten password.",
  "email.confirm": "Confirm my email",
  "email.add-address": "Add an email address",
  "email.change": "Change email",
  "email.remove": "Stop email codes",
  "email.address-label": "Email",
  "email.password-label": "Password",
  "email.continue": "Continue",
  "email.cancel": "Cancel",
  "email.code-label": "Code from the email",
  "email.submit-code": "Confirm",
  "email.send": "Email me a code",
  "email.sent": "Email sent. Check your inbox, and your spam folder too.",
  "email.resting": "Email codes are unavailable until {time}. Use another way to continue, or try again then.",
  "email.state-confirmed": "Confirmed. Codes go to {address}.",
  "email.state-none": "Not confirmed. Codes would go to {address}.",
  "email.state-missing": "This account has no email address.",
  "email.sent-to": "We emailed a code to {address}. Type it here, or press the button in the email.",
  "email.done": "Email confirmed.",
  "email.sign-in-help": "Press Email me a code, then type the code from the email. On this device you can press the button in the email instead.",
  "email.link-busy": "Signing you in with the link from your email...",
  "email.reset-title": "Reset your password",
  "email.reset-lede": "Type your username or email. If the account has a confirmed email address, we will email it a code.",
  "email.identifier-label": "Username or email",
  "email.reset-sent": "If that account has a confirmed email, a code is on its way. It expires in 10 minutes.",
  "email.reset-proven": "Email confirmed. Now choose a new password.",
  "email.new-password-label": "New password",
  "email.factor-code-label": "Code from your authenticator app, or a backup code",
  "email.reset-submit": "Set the new password",
  "email.reset-done": "Password changed. You are signed in.",
  "error.email_off": "Email is not available on this site.",
  "error.email_not_confirmed": "This account has no confirmed email address.",
  "error.email_missing": "This account has no email address.",
  "error.email_invalid": "That email address does not look right.",
  "error.email_in_use": "Another account already uses that email address.",
  "error.email_send_failed": "The email could not be sent right now. Try another way, or try again later.",
  "error.email_quota_reached": "Email codes are unavailable right now. Use another way to continue, or try again later.",
  "error.email_link_expired": "That email link has expired or was already used. Start again.",
  "error.email_link_other_browser": "Open the email link in the browser where you asked for it, or type the code from the email there.",
  "error.email_changed": "Your email address changed after the code was sent. Confirm the new one.",
  "error.flow_expired": "That took too long. Start again.",
  "error.code_wrong": "That code is not right.",
  "error.password_wrong": "That password is not right.",
  "error.reauth_needed": "For your security, sign in again, then try this again.",
  "error.rate_limited": "Too many tries. Wait a few minutes and try again.",
  "error.signed_out": "You are signed out. Sign in and try again.",
  "error.bad_request": "That request was not understood. Reload the page and try again.",
  "error.server_error": "Something went wrong on our side. Please try again.",
  "error.offline": "You appear to be offline.",
  "error.generic": "Something went wrong. Please try again."
}
```

### 10.2 `ms`

```json
{
  "email.title": "E-mel",
  "email.note-2fa": "Langkah kedua sandaran setelah anda ada aplikasi pengesah atau kunci laluan, dan cara untuk menetapkan semula kata laluan yang terlupa.",
  "email.note-reset": "Cara untuk menetapkan semula kata laluan yang terlupa.",
  "email.confirm": "Sahkan e-mel saya",
  "email.add-address": "Tambah alamat e-mel",
  "email.change": "Tukar e-mel",
  "email.remove": "Hentikan kod e-mel",
  "email.address-label": "E-mel",
  "email.password-label": "Kata laluan",
  "email.continue": "Teruskan",
  "email.cancel": "Batal",
  "email.code-label": "Kod daripada e-mel",
  "email.submit-code": "Sahkan",
  "email.send": "E-melkan kod kepada saya",
  "email.sent": "E-mel dihantar. Semak peti masuk anda, dan folder spam juga.",
  "email.resting": "Kod e-mel tidak tersedia sehingga {time}. Gunakan cara lain untuk meneruskan, atau cuba lagi pada masa itu.",
  "email.state-confirmed": "Disahkan. Kod dihantar ke {address}.",
  "email.state-none": "Belum disahkan. Kod akan dihantar ke {address}.",
  "email.state-missing": "Akaun ini tiada alamat e-mel.",
  "email.sent-to": "Kami telah menghantar kod ke {address}. Masukkan kod itu di sini, atau tekan butang dalam e-mel.",
  "email.done": "E-mel disahkan.",
  "email.sign-in-help": "Tekan E-melkan kod kepada saya, kemudian masukkan kod daripada e-mel. Pada peranti ini, anda juga boleh menekan butang dalam e-mel itu.",
  "email.link-busy": "Mendaftarkan masuk anda dengan pautan daripada e-mel anda...",
  "email.reset-title": "Tetapkan semula kata laluan anda",
  "email.reset-lede": "Masukkan nama pengguna atau e-mel anda. Jika akaun itu mempunyai alamat e-mel yang disahkan, kami akan menghantar kod kepadanya.",
  "email.identifier-label": "Nama pengguna atau e-mel",
  "email.reset-sent": "Jika akaun itu mempunyai e-mel yang disahkan, kod sedang dihantar. Kod itu tamat tempoh dalam 10 minit.",
  "email.reset-proven": "E-mel disahkan. Sekarang pilih kata laluan baharu.",
  "email.new-password-label": "Kata laluan baharu",
  "email.factor-code-label": "Kod daripada aplikasi pengesah anda, atau kod sandaran",
  "email.reset-submit": "Tetapkan kata laluan baharu",
  "email.reset-done": "Kata laluan ditukar. Anda telah log masuk.",
  "error.email_off": "E-mel tidak tersedia di laman ini.",
  "error.email_not_confirmed": "Akaun ini tiada alamat e-mel yang disahkan.",
  "error.email_missing": "Akaun ini tiada alamat e-mel.",
  "error.email_invalid": "Alamat e-mel itu kelihatan tidak betul.",
  "error.email_in_use": "Akaun lain sudah menggunakan alamat e-mel itu.",
  "error.email_send_failed": "E-mel tidak dapat dihantar sekarang. Cuba cara lain, atau cuba lagi kemudian.",
  "error.email_quota_reached": "Kod e-mel tidak tersedia buat masa ini. Gunakan cara lain untuk meneruskan, atau cuba lagi kemudian.",
  "error.email_link_expired": "Pautan e-mel itu telah tamat tempoh atau sudah digunakan. Mulakan semula.",
  "error.email_link_other_browser": "Buka pautan e-mel dalam pelayar tempat anda memintanya, atau masukkan kod daripada e-mel di sana.",
  "error.email_changed": "Alamat e-mel anda berubah selepas kod dihantar. Sahkan alamat yang baharu.",
  "error.flow_expired": "Masa telah tamat. Mulakan semula.",
  "error.code_wrong": "Kod itu tidak tepat.",
  "error.password_wrong": "Kata laluan itu tidak tepat.",
  "error.reauth_needed": "Demi keselamatan anda, log masuk semula, kemudian cuba lagi.",
  "error.rate_limited": "Terlalu banyak percubaan. Tunggu beberapa minit dan cuba lagi.",
  "error.signed_out": "Anda telah dilog keluar. Log masuk dan cuba lagi.",
  "error.bad_request": "Permintaan itu tidak difahami. Muat semula halaman dan cuba lagi.",
  "error.server_error": "Terdapat masalah di pihak kami. Sila cuba lagi.",
  "error.offline": "Anda kelihatan berada di luar talian.",
  "error.generic": "Sesuatu telah berlaku. Sila cuba lagi."
}
```

### 10.3 `ta`

```json
{
  "email.title": "மின்னஞ்சல்",
  "email.note-2fa": "அங்கீகரிப்புச் செயலி அல்லது கடவுச்சாவி அமைத்த பிறகு ஒரு காப்பு இரண்டாம் படி, மேலும் மறந்த கடவுச்சொல்லை மீட்டமைக்கும் ஒரு வழி.",
  "email.note-reset": "மறந்த கடவுச்சொல்லை மீட்டமைக்கும் ஒரு வழி.",
  "email.confirm": "என் மின்னஞ்சலை உறுதிசெய்",
  "email.add-address": "மின்னஞ்சல் முகவரியைச் சேர்",
  "email.change": "மின்னஞ்சலை மாற்று",
  "email.remove": "மின்னஞ்சல் குறியீடுகளை நிறுத்து",
  "email.address-label": "மின்னஞ்சல்",
  "email.password-label": "கடவுச்சொல்",
  "email.continue": "தொடரவும்",
  "email.cancel": "ரத்து செய்",
  "email.code-label": "மின்னஞ்சலில் உள்ள குறியீடு",
  "email.submit-code": "உறுதிப்படுத்து",
  "email.send": "எனக்குக் குறியீட்டை மின்னஞ்சல் செய்",
  "email.sent": "மின்னஞ்சல் அனுப்பப்பட்டது. உங்கள் இன்பாக்ஸையும் ஸ்பேம் கோப்புறையையும் பார்க்கவும்.",
  "email.resting": "{time} வரை மின்னஞ்சல் குறியீடுகள் கிடைக்காது. தொடர வேறு வழியைப் பயன்படுத்தவும், அல்லது அப்போது மீண்டும் முயலவும்.",
  "email.state-confirmed": "உறுதிசெய்யப்பட்டது. குறியீடுகள் {address} முகவரிக்குச் செல்லும்.",
  "email.state-none": "உறுதிசெய்யப்படவில்லை. குறியீடுகள் {address} முகவரிக்குச் செல்லும்.",
  "email.state-missing": "இந்தக் கணக்கில் மின்னஞ்சல் முகவரி இல்லை.",
  "email.sent-to": "{address} முகவரிக்குக் குறியீட்டை அனுப்பியுள்ளோம். அதை இங்கே உள்ளிடவும், அல்லது மின்னஞ்சலில் உள்ள பொத்தானை அழுத்தவும்.",
  "email.done": "மின்னஞ்சல் உறுதிசெய்யப்பட்டது.",
  "email.sign-in-help": "எனக்குக் குறியீட்டை மின்னஞ்சல் செய் என்பதை அழுத்தி, மின்னஞ்சலில் உள்ள குறியீட்டை உள்ளிடவும். இந்தச் சாதனத்தில், மின்னஞ்சலில் உள்ள பொத்தானையும் அழுத்தலாம்.",
  "email.link-busy": "உங்கள் மின்னஞ்சல் இணைப்பைக் கொண்டு உள்நுழைகிறது...",
  "email.reset-title": "கடவுச்சொல்லை மீட்டமை",
  "email.reset-lede": "உங்கள் பயனர்பெயர் அல்லது மின்னஞ்சலை உள்ளிடவும். அந்தக் கணக்கில் உறுதிசெய்யப்பட்ட மின்னஞ்சல் முகவரி இருந்தால், அதற்குக் குறியீட்டை அனுப்புவோம்.",
  "email.identifier-label": "பயனர்பெயர் அல்லது மின்னஞ்சல்",
  "email.reset-sent": "அந்தக் கணக்கில் உறுதிசெய்யப்பட்ட மின்னஞ்சல் இருந்தால், குறியீடு அனுப்பப்படுகிறது. அது 10 நிமிடங்களில் காலாவதியாகும்.",
  "email.reset-proven": "மின்னஞ்சல் உறுதிசெய்யப்பட்டது. இப்போது புதிய கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்.",
  "email.new-password-label": "புதிய கடவுச்சொல்",
  "email.factor-code-label": "உங்கள் அங்கீகரிப்புச் செயலியில் உள்ள குறியீடு, அல்லது காப்புக் குறியீடு",
  "email.reset-submit": "புதிய கடவுச்சொல்லை அமை",
  "email.reset-done": "கடவுச்சொல் மாற்றப்பட்டது. நீங்கள் உள்நுழைந்துள்ளீர்கள்.",
  "error.email_off": "இந்தத் தளத்தில் மின்னஞ்சல் கிடைக்கவில்லை.",
  "error.email_not_confirmed": "இந்தக் கணக்கில் உறுதிசெய்யப்பட்ட மின்னஞ்சல் முகவரி இல்லை.",
  "error.email_missing": "இந்தக் கணக்கில் மின்னஞ்சல் முகவரி இல்லை.",
  "error.email_invalid": "அந்த மின்னஞ்சல் முகவரி சரியாகத் தெரியவில்லை.",
  "error.email_in_use": "வேறொரு கணக்கு ஏற்கெனவே அந்த மின்னஞ்சல் முகவரியைப் பயன்படுத்துகிறது.",
  "error.email_send_failed": "இப்போது மின்னஞ்சலை அனுப்ப முடியவில்லை. வேறு வழியை முயலவும், அல்லது பின்னர் மீண்டும் முயலவும்.",
  "error.email_quota_reached": "இப்போது மின்னஞ்சல் குறியீடுகள் கிடைக்கவில்லை. தொடர வேறு வழியைப் பயன்படுத்தவும், அல்லது பின்னர் மீண்டும் முயலவும்.",
  "error.email_link_expired": "அந்த மின்னஞ்சல் இணைப்பு காலாவதியாகிவிட்டது அல்லது ஏற்கெனவே பயன்படுத்தப்பட்டது. மீண்டும் தொடங்கவும்.",
  "error.email_link_other_browser": "நீங்கள் கேட்ட உலாவியிலேயே மின்னஞ்சல் இணைப்பைத் திறக்கவும், அல்லது அங்கே மின்னஞ்சலில் உள்ள குறியீட்டை உள்ளிடவும்.",
  "error.email_changed": "குறியீடு அனுப்பப்பட்ட பிறகு உங்கள் மின்னஞ்சல் முகவரி மாறிவிட்டது. புதிய முகவரியை உறுதிப்படுத்தவும்.",
  "error.flow_expired": "மிக அதிக நேரம் ஆகிவிட்டது. மீண்டும் தொடங்கவும்.",
  "error.code_wrong": "அந்தக் குறியீடு சரியில்லை.",
  "error.password_wrong": "அந்தக் கடவுச்சொல் சரியில்லை.",
  "error.reauth_needed": "உங்கள் பாதுகாப்பிற்காக, மீண்டும் உள்நுழைந்து, பிறகு மீண்டும் முயற்சிக்கவும்.",
  "error.rate_limited": "மிக அதிக முயற்சிகள். சில நிமிடங்கள் காத்திருந்து மீண்டும் முயற்சிக்கவும்.",
  "error.signed_out": "நீங்கள் வெளியேறிவிட்டீர்கள். உள்நுழைந்து மீண்டும் முயற்சிக்கவும்.",
  "error.bad_request": "அந்தக் கோரிக்கை புரியவில்லை. பக்கத்தை மீண்டும் ஏற்றி முயற்சிக்கவும்.",
  "error.server_error": "எங்கள் பக்கத்தில் ஏதோ தவறு நடந்துவிட்டது. மீண்டும் முயற்சிக்கவும்.",
  "error.offline": "நீங்கள் இணைய இணைப்பின்றி உள்ளீர்கள் போல் தெரிகிறது.",
  "error.generic": "ஏதோ தவறு நடந்துவிட்டது. மீண்டும் முயற்சிக்கவும்."
}
```

### 10.4 `zh-SG`

```json
{
  "email.title": "电子邮件",
  "email.note-2fa": "在设置验证器应用或通行密钥后，可作为备用的第二步验证，也可用于重置忘记的密码。",
  "email.note-reset": "可用于重置忘记的密码。",
  "email.confirm": "确认我的电子邮件",
  "email.add-address": "添加电子邮箱地址",
  "email.change": "更改电子邮箱",
  "email.remove": "停用邮件验证码",
  "email.address-label": "电子邮箱",
  "email.password-label": "密码",
  "email.continue": "继续",
  "email.cancel": "取消",
  "email.code-label": "邮件中的验证码",
  "email.submit-code": "确认",
  "email.send": "通过邮件发送验证码",
  "email.sent": "邮件已发送，请查看收件箱，也请查看垃圾邮件文件夹。",
  "email.resting": "邮件验证码在{time}之前暂不可用。请换一种方式继续，或届时再试。",
  "email.state-confirmed": "已确认。验证码将发送到 {address}。",
  "email.state-none": "未确认。验证码将发送到 {address}。",
  "email.state-missing": "此账户没有电子邮件地址。",
  "email.sent-to": "我们已向 {address} 发送验证码。请在此输入，或点击邮件中的按钮。",
  "email.done": "电子邮件已确认。",
  "email.sign-in-help": "点击“通过邮件发送验证码”，然后输入邮件中的验证码。在这台设备上，你也可以直接点击邮件中的按钮。",
  "email.link-busy": "正在通过邮件中的链接为你登录……",
  "email.reset-title": "重置密码",
  "email.reset-lede": "请输入你的用户名或电子邮箱。如果该账户有已确认的电子邮箱地址，我们会向其发送验证码。",
  "email.identifier-label": "用户名或电子邮箱",
  "email.reset-sent": "如果该账户有已确认的电子邮箱，验证码正在发送中，将在 10 分钟后失效。",
  "email.reset-proven": "电子邮件已确认。现在请设置新密码。",
  "email.new-password-label": "新密码",
  "email.factor-code-label": "验证器应用中的验证码，或备用验证码",
  "email.reset-submit": "设置新密码",
  "email.reset-done": "密码已更改，你已登录。",
  "error.email_off": "本网站暂不支持电子邮件。",
  "error.email_not_confirmed": "此账户没有已确认的电子邮件地址。",
  "error.email_missing": "此账户没有电子邮件地址。",
  "error.email_invalid": "该电子邮箱地址格式有误。",
  "error.email_in_use": "另一个账户已在使用该电子邮箱地址。",
  "error.email_send_failed": "暂时无法发送邮件。请换一种方式，或稍后再试。",
  "error.email_quota_reached": "邮件验证码暂时不可用。请换一种方式继续，或稍后再试。",
  "error.email_link_expired": "该邮件链接已过期或已被使用，请重新开始。",
  "error.email_link_other_browser": "请在你发出请求的那个浏览器中打开邮件链接，或在那里输入邮件中的验证码。",
  "error.email_changed": "验证码发送后，你的电子邮箱地址已更改。请确认新的地址。",
  "error.flow_expired": "验证已超时，请重新开始。",
  "error.code_wrong": "验证码不正确。",
  "error.password_wrong": "密码不正确。",
  "error.reauth_needed": "为了你的安全，请重新登录后再试。",
  "error.rate_limited": "尝试次数过多，请等待几分钟后再试。",
  "error.signed_out": "你已退出登录，请重新登录后再试。",
  "error.bad_request": "无法理解该请求。请刷新页面后重试。",
  "error.server_error": "服务器出现问题，请重试。",
  "error.offline": "你似乎处于离线状态。",
  "error.generic": "出了点问题，请重试。"
}
```

---

## 11. Tests

`tests/email.test.js` runs with Node's own test runner and needs no network
and no database. It uses an in-memory stand-in for the Supabase client, a
stand-in for Resend in place of `fetch`, and a stand-in `host`. Run it with
`node --test tests/email.test.js`. It covers:

- The quota: 89 sends, 90 stops ordinary email, 100 stops both; a new UTC
  day counts from 0; the settings move the cut-offs; headers are kept,
  merged and never lowered; a daily 429 blocks until midnight, a rate-limit
  429 blocks nothing; the monthly probe.
- Confirming: by code, by link from another browser signed in to the same
  account, a wrong password or code, a changed address, refused at 90
  without reaching Resend, a confirmation lapsing when the email changes.
- Accounts with no password: refused without a recent sign-in, confirming
  with one.
- Adding and changing the address: only where `canSetEmail`; a malformed or
  taken address; saved and confirmed; a change drops the old confirmation,
  and is saved even when the quota stops the email.
- Sign-in: a code works only for its flow and only once; the link works
  only in the browser that asked.
- Reset: code, link (with a new flow), the same answer for unknown names,
  the second factor with 2FA on, offered at 90 but not 100, five wrong
  codes ending it.
- Web-standard handlers: the routes answer through `webHandler`, with their
  cookies, the origin check, and a 500 for a route that never answers.
- Every language has every email string.

```js
// Email verification (docs/email-verification.md), with no network and no
// database: an in-memory stand-in for the Supabase client, a stand-in for
// Resend in place of fetch, and a stand-in host. Run: node --test tests/

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SITE_URL = 'https://site.example';
process.env.RESEND_API_KEY = 're_test_key';
process.env.EMAIL_FROM = 'GFTV Test <test@noreply.globalfurry.tv>';

const { useTestClient } = await import('../api/_lib/email/db.js');
const { TABLES, BROWSER_COOKIE } = await import('../api/_lib/email/config.js');
const { emailQuotaState, recordSend, EMAIL_KINDS } = await import('../api/_lib/email/quota.js');
const { allTables } = await import('../api/_lib/email/text.js');
const { host } = await import('../api/_lib/email/host.js');
const { sendSignInEmail, signInCodeRight, signInWithLink } = await import('../api/_lib/email/sign-in.js');
const { webHandler } = await import('../api/_lib/email/web.js');
const address = (await import('../api/email/address.js')).default;
const reset = (await import('../api/email/reset.js')).default;

// ---------------------------------------------------------------------------
// Stand-ins
// ---------------------------------------------------------------------------

// Just enough of supabase-js for the email files.
function fakeDb() {
  const tables = new Map();
  const table = (name) => {
    if (!tables.has(name)) {
      tables.set(name, []);
    }
    return tables.get(name);
  };
  const quotaRecord = (p) => {
    const rows = table(TABLES.quota);
    const row = rows[0];
    if (!row) {
      rows.push({ id: 'resend', day: p.p_day, daily_used: p.p_daily_used ?? 0, monthly_used: p.p_monthly_used, blocked_until: p.p_blocked_until, monthly_blocked: p.p_monthly_blocked ?? false, updated_by: p.p_sender });
      return;
    }
    if (row.day === p.p_day) {
      row.daily_used = Math.max(row.daily_used, p.p_daily_used ?? row.daily_used);
    } else if (row.day < p.p_day) {
      row.daily_used = p.p_daily_used ?? 0;
    }
    row.day = row.day > p.p_day ? row.day : p.p_day;
    row.monthly_used = p.p_monthly_used ?? row.monthly_used;
    if (p.p_blocked_until !== null) {
      row.blocked_until = !row.blocked_until || p.p_blocked_until > row.blocked_until ? p.p_blocked_until : row.blocked_until;
    }
    row.monthly_blocked = p.p_monthly_blocked ?? row.monthly_blocked;
    row.updated_by = p.p_sender;
  };
  const hits = new Map();
  function query(name) {
    const filters = [];
    let op = { kind: 'select' };
    const matches = (row) => filters.every((filter) => filter(row));
    const run = () => {
      const rows = table(name);
      if (op.kind === 'update') {
        rows.filter(matches).forEach((row) => Object.assign(row, op.fields));
        return { data: null, error: null };
      }
      if (op.kind === 'delete') {
        tables.set(name, rows.filter((row) => !matches(row)));
        return { data: null, error: null };
      }
      if (op.kind === 'upsert') {
        const keys = op.onConflict.split(',');
        let row = rows.find((each) => keys.every((key) => each[key] === op.row[key]));
        if (row) {
          Object.assign(row, op.row);
        } else {
          row = { id: crypto.randomUUID(), ...op.row };
          rows.push(row);
        }
        return { data: [{ ...row }], error: null };
      }
      return { data: rows.filter(matches).map((row) => ({ ...row })), error: null };
    };
    const builder = {
      select() {
        return builder;
      },
      eq(column, value) {
        filters.push((row) => row[column] === value);
        return builder;
      },
      lt(column, value) {
        filters.push((row) => row[column] < value);
        return builder;
      },
      update(fields) {
        op = { kind: 'update', fields };
        return builder;
      },
      delete() {
        op = { kind: 'delete' };
        return builder;
      },
      upsert(row, { onConflict }) {
        op = { kind: 'upsert', row, onConflict };
        return builder;
      },
      async maybeSingle() {
        const { data } = run();
        return { data: data[0] ?? null, error: null };
      },
      async single() {
        const { data } = run();
        return { data: data[0], error: null };
      },
      then(resolve, reject) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    table,
    from: query,
    async rpc(name, params) {
      if (name === 'gftv_email_quota_record') {
        quotaRecord(params);
        return { data: null, error: null };
      }
      const count = (hits.get(params.p_bucket) ?? 0) + 1;
      hits.set(params.p_bucket, count);
      return { data: count, error: null };
    },
  };
}

// The emails Resend was asked to send, and what it answers next.
let emails;
let answer;
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://api.resend.com/emails');
  emails.push(JSON.parse(init.body));
  return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
};

const codeIn = (email) => /Code: (\d{6})/.exec(email.text)[1];
const linkTokenIn = (email, pattern) => pattern.exec(email.text)[1];

// A browser: keeps its cookies, sends them back, calls a route.
function browser() {
  const jar = new Map();
  return {
    jar,
    async call(handler, { method = 'POST', body } = {}) {
      const headers = { origin: 'https://site.example', 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
      const request = { method, headers, body, socket: { remoteAddress: '203.0.113.9' } };
      const responseHeaders = new Map();
      const result = await new Promise((resolve) => {
        const response = {
          statusCode: 200,
          headersSent: false,
          setHeader: (name, value) => responseHeaders.set(name.toLowerCase(), value),
          getHeader: (name) => responseHeaders.get(name.toLowerCase()),
          end(text) {
            this.headersSent = true;
            resolve({ status: this.statusCode, json: JSON.parse(text) });
          },
        };
        handler(request, response);
      });
      for (const cookie of [].concat(responseHeaders.get('set-cookie') ?? [])) {
        const [pair] = cookie.split(';');
        const [name, value] = pair.split('=');
        jar.set(name, value);
      }
      return result;
    },
    request() {
      return { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } };
    },
  };
}

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', email: 'otter@example.com', username: 'otter', locale: 'en' };
let db;
let signedIn;
let passwords;

beforeEach(() => {
  db = fakeDb();
  useTestClient(db);
  emails = [];
  answer = { status: 200, body: { id: 'email-1' }, headers: {} };
  delete process.env.EMAIL_DAILY_LIMIT;
  delete process.env.EMAIL_RESERVE;
  signedIn = null;
  passwords = new Map([[ACCOUNT.id, 'correct horse battery']]);
  ACCOUNT.email = 'otter@example.com';
  Object.assign(host, {
    currentAccount: async () => ({ ...ACCOUNT }),
    loadAccount: async (id) => (id === ACCOUNT.id ? { ...ACCOUNT } : null),
    passwordRight: async (account, password) => passwords.get(account.id) === password,
    findAccountForReset: async (identifier) => (identifier === 'otter' || identifier === ACCOUNT.email ? { ...ACCOUNT } : null),
    passwordProblem: async (account, password) => (typeof password === 'string' && password.length >= 10 ? null : 'password_short'),
    setPassword: async (account, password) => passwords.set(account.id, password),
    signIn: async (request, response, account, how) => {
      signedIn = { id: account.id, how };
    },
    secondFactorRequired: async () => false,
    secondFactorRight: async () => false,
    asksPassword: async () => true,
    sessionFresh: async () => false,
    canSetEmail: async () => false,
    setEmail: async (account, email) => {
      if (email === 'taken@example.com') {
        return 'email_in_use';
      }
      ACCOUNT.email = email;
      return null;
    },
    refusedAsBot: async () => false,
    audit: async () => {},
  });
});

const NOON = Date.parse('2026-12-02T12:00:00Z');
const MIDNIGHT = '2026-12-03T00:00:00.000Z';

function setUsed(dailyUsed, extra = {}) {
  db.table(TABLES.quota).length = 0;
  db.table(TABLES.quota).push({ id: 'resend', day: '2026-12-02', daily_used: dailyUsed, monthly_used: null, blocked_until: null, monthly_blocked: false, ...extra });
}

async function confirmEmail(b = browser()) {
  const started = await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const confirmed = await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
  return b;
}

// ---------------------------------------------------------------------------
// The quota
// ---------------------------------------------------------------------------

test('ordinary email stops at 90, reserved at 100', async () => {
  setUsed(89);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, false);
  setUsed(90);
  assert.deepEqual(await emailQuotaState(EMAIL_KINDS.ordinary, NOON), { resting: true, until: MIDNIGHT });
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, false);
  setUsed(100);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, true);
});

test('a new UTC day counts from 0, and the settings move the cut-offs', async () => {
  setUsed(100);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, Date.parse('2026-12-03T00:00:01Z'))).resting, false);
  process.env.EMAIL_DAILY_LIMIT = '3000';
  process.env.EMAIL_RESERVE = '50';
  setUsed(2949);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, false);
  setUsed(2950);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, true);
});

test('whole-number headers are kept, others change nothing, and the higher figure wins', async () => {
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '42', 'x-resend-monthly-quota': '700' }), errorName: null }, NOON);
  assert.equal(db.table(TABLES.quota)[0].daily_used, 42);
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '0.5' }), errorName: null }, NOON);
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '40' }), errorName: null }, NOON);
  const row = db.table(TABLES.quota)[0];
  assert.equal(row.daily_used, 42);
  assert.equal(row.monthly_used, 700);
  assert.equal(row.updated_by, 'site.example');
});

test('daily_quota_exceeded blocks both kinds until 00:00 UTC; rate_limit_exceeded blocks nothing', async () => {
  assert.equal(await recordSend({ ok: false, headers: new Headers(), errorName: 'rate_limit_exceeded' }, NOON), null);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, false);
  assert.equal(await recordSend({ ok: false, headers: new Headers(), errorName: 'daily_quota_exceeded' }, NOON), MIDNIGHT);
  assert.deepEqual(await emailQuotaState(EMAIL_KINDS.reserved, NOON), { resting: true, until: MIDNIGHT });
});

test('after monthly_quota_exceeded, one probe after 24 hours, and a send that goes through clears it', async () => {
  await recordSend({ ok: false, headers: new Headers(), errorName: 'monthly_quota_exceeded' }, NOON);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON + 1000)).resting, true);
  const dayLater = NOON + 24 * 60 * 60 * 1000 + 1000;
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, dayLater)).resting, false);
  await recordSend({ ok: true, headers: new Headers(), errorName: null }, dayLater);
  assert.equal(db.table(TABLES.quota)[0].monthly_blocked, false);
});

// ---------------------------------------------------------------------------
// Confirming an address
// ---------------------------------------------------------------------------

test('confirming by code, then status says so, masked', async () => {
  const b = await confirmEmail();
  const status = await b.call(address, { method: 'GET' });
  assert.equal(status.json.confirmed, true);
  assert.equal(status.json.address, 'o***r@example.com');
  assert.match(emails[0].subject, /^Confirm your email address: \d{6}$/);
  assert.match(emails[0].text, /https:\/\/site\.example\/account\?emailConfirm=/);
});

test('confirming by link works from any browser signed in to the same account', async () => {
  const b = browser();
  await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  const token = linkTokenIn(emails[0], /emailConfirm=([A-Za-z0-9_-]+)/);
  const confirmed = await browser().call(address, { body: { action: 'confirm', link: token } });
  assert.equal(confirmed.json.confirmed, true);
  const again = await browser().call(address, { body: { action: 'confirm', link: token } });
  assert.equal(again.json.error, 'email_link_expired');
});

test('a wrong password, a wrong code, and a changed address are refused', async () => {
  const b = browser();
  assert.equal((await b.call(address, { body: { action: 'start', password: 'nope' } })).json.error, 'password_wrong');
  await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal((await b.call(address, { body: { action: 'confirm', code: '000000' === codeIn(emails[0]) ? '111111' : '000000' } })).json.error, 'code_wrong');
  ACCOUNT.email = 'new@example.com';
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails[0]) } })).json.error, 'email_changed');
});

test('Confirm my email is refused at 90 without reaching Resend', async () => {
  setUsed(90, { day: new Date().toISOString().slice(0, 10) });
  const started = await browser().call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal(started.status, 503);
  assert.equal(started.json.error, 'email_quota_reached');
  assert.equal(emails.length, 0);
  assert.equal(db.table(TABLES.codes).length, 0);
});

test('a confirmation stops holding when the account changes its email', async () => {
  const b = await confirmEmail();
  ACCOUNT.email = 'other@example.com';
  assert.equal((await b.call(address, { method: 'GET' })).json.confirmed, false);
});

test('an account with no password needs a recent sign-in instead', async () => {
  host.asksPassword = async () => false;
  const stale = await browser().call(address, { body: { action: 'start' } });
  assert.equal(stale.json.error, 'reauth_needed');
  host.sessionFresh = async () => true;
  const b = browser();
  assert.equal((await b.call(address, { method: 'GET' })).json.asksPassword, false);
  assert.equal((await b.call(address, { body: { action: 'start' } })).json.sent, true);
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } })).json.confirmed, true);
});

test('adding an address, where the project had none, saves it and emails a code', async () => {
  ACCOUNT.email = null;
  const b = browser();
  assert.equal((await b.call(address, { body: { action: 'set', email: 'pup@example.com', password: 'correct horse battery' } })).json.error, 'bad_request');
  host.canSetEmail = async () => true;
  const before = await b.call(address, { method: 'GET' });
  assert.equal(before.json.address, null);
  assert.equal(before.json.canSetEmail, true);
  assert.equal((await b.call(address, { body: { action: 'set', email: 'not an email', password: 'correct horse battery' } })).json.error, 'email_invalid');
  assert.equal((await b.call(address, { body: { action: 'set', email: 'pup@example.com', password: 'wrong' } })).json.error, 'password_wrong');
  assert.equal((await b.call(address, { body: { action: 'set', email: 'taken@example.com', password: 'correct horse battery' } })).json.error, 'email_in_use');
  const set = await b.call(address, { body: { action: 'set', email: ' Pup@Example.com ', password: 'correct horse battery' } });
  assert.equal(set.json.sent, true, JSON.stringify(set.json));
  assert.equal(ACCOUNT.email, 'pup@example.com');
  assert.equal(emails.at(-1).to[0], 'pup@example.com');
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } })).json.confirmed, true);
});

test('changing a confirmed address drops the confirmation; a quota refusal still saves it', async () => {
  host.canSetEmail = async () => true;
  const b = await confirmEmail();
  setUsed(90, { day: new Date().toISOString().slice(0, 10) });
  const changed = await b.call(address, { body: { action: 'set', email: 'new@example.com', password: 'correct horse battery' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.sent, false);
  assert.equal(changed.json.sendError, 'email_quota_reached');
  assert.equal(changed.json.confirmed, false);
  assert.equal(changed.json.resting, true);
  assert.equal(ACCOUNT.email, 'new@example.com');
  assert.equal(db.table(TABLES.confirmed).length, 0);
});

// ---------------------------------------------------------------------------
// Sign-in step
// ---------------------------------------------------------------------------

test('a sign-in code works only for its flow, and the link only in the browser that asked', async () => {
  await confirmEmail();
  const asking = browser();
  const sent = await asking.call((request, response) => sendSignInEmail(request, response, { account: { ...ACCOUNT }, flow: 'challenge-one-abcdef' }));
  assert.equal(sent.json.sent, true);
  const email = emails.at(-1);
  assert.match(email.subject, /^Your sign-in code: \d{6}$/);
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-two-abcdef', typed: codeIn(email) }), false);
  const token = linkTokenIn(email, /\/login#email=([A-Za-z0-9_-]+)/);
  const elsewhere = await browser().call((request, response) => signInWithLink(request, response, token));
  assert.equal(elsewhere.json.error, 'email_link_other_browser');
  assert.ok(asking.jar.has(BROWSER_COOKIE));
  const here = await asking.call((request, response) => signInWithLink(request, response, token));
  assert.equal(here.status, 200, JSON.stringify(here.json));
  assert.deepEqual(signedIn, { id: ACCOUNT.id, how: 'email' });
});

test('a right sign-in code is spent once', async () => {
  await confirmEmail();
  await browser().call((request, response) => sendSignInEmail(request, response, { account: { ...ACCOUNT }, flow: 'challenge-one-abcdef' }));
  const code = codeIn(emails.at(-1));
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-one-abcdef', typed: code }), true);
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-one-abcdef', typed: code }), false);
});

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

test('reset by code: send, check, finish; signed in, and a notice goes out', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'Otter' } });
  assert.equal(sent.json.sent, true);
  const checked = await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: codeIn(emails.at(-1)) } });
  assert.deepEqual(checked.json, { ok: true, proven: true, secondFactor: false });
  const short = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'short' } });
  assert.equal(short.json.error, 'password_short');
  const done = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password' } });
  assert.equal(done.json.signedIn, true);
  assert.equal(passwords.get(ACCOUNT.id), 'a much better password');
  assert.deepEqual(signedIn, { id: ACCOUNT.id, how: 'email-reset' });
  assert.equal(emails.at(-1).subject, 'Your password was reset');
  assert.match(emails.at(-1).text, /GFTV Test account otter/);
  const replay = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'another long password' } });
  assert.equal(replay.json.error, 'flow_expired');
});

test('reset by link carries on in the asking browser with a new flow', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const token = linkTokenIn(emails.at(-1), /\/reset#email=([A-Za-z0-9_-]+)/);
  assert.equal((await browser().call(reset, { body: { action: 'link', link: token } })).json.error, 'email_link_other_browser');
  const followed = await b.call(reset, { body: { action: 'link', link: token } });
  assert.equal(followed.json.proven, true);
  assert.notEqual(followed.json.flow, sent.json.flow);
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password' } })).json.error, 'flow_expired');
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: followed.json.flow, newPassword: 'a much better password' } })).json.signedIn, true);
});

test('an unknown name, or one with no confirmed email, gets the same answer and no email', async () => {
  const unknown = await browser().call(reset, { body: { action: 'send', identifier: 'nobody' } });
  const unconfirmed = await browser().call(reset, { body: { action: 'send', identifier: 'otter' } });
  assert.deepEqual(Object.keys(unknown.json).sort(), ['flow', 'ok', 'sent']);
  assert.deepEqual(Object.keys(unconfirmed.json).sort(), ['flow', 'ok', 'sent']);
  assert.equal(emails.length, 0);
  assert.equal((await browser().call(reset, { body: { action: 'check', flow: unknown.json.flow, code: '123456' } })).json.error, 'code_wrong');
});

test('with 2FA on, finishing a reset also needs the second factor', async () => {
  await confirmEmail();
  host.secondFactorRequired = async () => true;
  host.secondFactorRight = async (account, body) => body.factorCode === '246810';
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const checked = await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: codeIn(emails.at(-1)) } });
  assert.equal(checked.json.secondFactor, true);
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password', factorCode: '000000' } })).json.error, 'code_wrong');
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password', factorCode: '246810' } })).json.signedIn, true);
});

test('reset email is offered at 90 but not at 100', async () => {
  await confirmEmail();
  const today = new Date().toISOString().slice(0, 10);
  setUsed(90, { day: today });
  const status = await browser().call(reset, { body: { action: 'status' } });
  assert.equal(status.json.emailQuota.resting, false);
  assert.equal((await browser().call(reset, { body: { action: 'send', identifier: 'otter' } })).json.sent, true);
  setUsed(100, { day: today });
  const refused = await browser().call(reset, { body: { action: 'send', identifier: 'otter' } });
  assert.equal(refused.json.error, 'email_quota_reached');
});

test('five wrong codes end a reset', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const right = codeIn(emails.at(-1));
  const wrong = right === '000000' ? '111111' : '000000';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: wrong } });
  }
  assert.equal((await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: right } })).json.error, 'code_wrong');
});

// ---------------------------------------------------------------------------
// Web-standard handlers (web.js)
// ---------------------------------------------------------------------------

function webRequest(path, { method = 'POST', body, cookie = '', origin = 'https://site.example' } = {}) {
  const headers = { origin, cookie };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  let text;
  if (body !== undefined) {
    text = JSON.stringify(body);
  }
  return new Request(`https://site.example${path}`, { method, headers, body: text });
}

test('the routes run inside Web-standard handlers, cookies and all', async () => {
  const addressRoute = webHandler(address);
  const resetRoute = webHandler(reset);
  const status = await addressRoute(webRequest('/api/email/address', { method: 'GET' }));
  assert.equal(status.status, 200);
  assert.equal((await status.json()).address, 'o***r@example.com');
  const started = await addressRoute(webRequest('/api/email/address', { body: { action: 'start', password: 'correct horse battery' } }));
  assert.equal((await started.json()).sent, true);
  await addressRoute(webRequest('/api/email/address', { body: { action: 'confirm', code: codeIn(emails.at(-1)) } }));

  const sent = await resetRoute(webRequest('/api/email/reset', { body: { action: 'send', identifier: 'otter' } }));
  const browserCookie = sent.headers.getSetCookie().find((cookie) => cookie.startsWith(`${BROWSER_COOKIE}=`));
  assert.ok(browserCookie, 'the asking browser gets its cookie');
  assert.match(browserCookie, /HttpOnly; Secure; SameSite=Strict/);
  const token = linkTokenIn(emails.at(-1), /\/reset#email=([A-Za-z0-9_-]+)/);
  const followed = await resetRoute(webRequest('/api/email/reset', { body: { action: 'link', link: token }, cookie: browserCookie.split(';')[0] }));
  assert.equal((await followed.json()).proven, true);
});

test('a Web-standard handler keeps the origin check, and a route that never answers is a 500', async () => {
  const refused = await webHandler(reset)(webRequest('/api/email/reset', { body: { action: 'status' }, origin: 'https://evil.example' }));
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error, 'bad_origin');
  const silent = await webHandler(async () => {})(webRequest('/x', { method: 'GET' }));
  assert.equal(silent.status, 500);
});

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

test('every language has every email string', () => {
  const tables = allTables();
  for (const key of Object.keys(tables.en)) {
    for (const [locale, table] of Object.entries(tables)) {
      const base = key.replace(/\.(one|other)$/, '');
      assert.ok(key in table || `${base}.other` in table, `${locale} lacks ${key}`);
    }
  }
});
```

---

## 12. Checks once it is live

These need real email, so the tests above cannot do them:

- **Send one.** On the account page, **Confirm my email**. The email should
  arrive within a minute, from `EMAIL_FROM`, in the account's language.
  Type its code; the box then says "Confirmed".
- **Look at the shared row** in Supabase (`gftv_email_quota`). After that
  first send, `daily_used` should be filled in and `updated_by` should be
  this site's hostname. If `daily_used` stayed empty, the headers did not
  arrive or were not whole numbers. The site then falls back to the 429
  alone: it still works, but without the reserve. Check the headers in
  Resend's logs.
- **The link.** Ask for a reset email and press its button in the same
  browser: it skips to the new password. Open the same kind of link on
  another device: it says to open it where it was asked for.
- **After a real 429**, check that `blocked_until` was set. If it was not,
  the error name was not in the JSON body's `name` field, and the answer
  was treated as a plain `email_send_failed`.
- **Busy projects.** Every GFTV project's sends come out of the same 100 a
  day. The reserve keeps resets working, but a busy project can still use
  up the ordinary 90 early in the day. If that happens often, move the busy
  project to its own Resend account or a paid plan, and give it its own
  `EMAIL_DAILY_LIMIT`.

---

## 13. HelloEvents, the worked example

What section 2 came to when it was run on GFTV HelloEvents, which already
had the whole feature. It shows the "keep its own email code" path (2.7).

**The survey (2.2) found:**

- Node functions under `main-site/api/`, ES modules, Supabase. No stop
  condition holds.
- Accounts in `gftvevents_accounts` (uuid ids, lowercased unique `email`,
  `password_hash`, `username`, `locale`). Staff accounts come from gftv.asia
  and reset their passwords there.
- A sign-in with a second step: authenticator, passkey, Telegram, backup
  codes, and already email.
- A reset page with Telegram, email, backup codes and staff codes.
- Its own email code: Resend in `api/_lib/email.js`, codes and links in
  `api/_lib/email-factor.js`, confirmed addresses in
  `gftvevents_email_factors` (which stores the address), and its quota in
  `api/_lib/email-quota.js` on its own row, `gftvevents_email_quota`.

**The decisions (2.4, 2.7):** every part already existed, so everything was
kept, and the only change was joining the shared quota:

1. `migrations/033_shared_email_quota.sql`: part 4 of section 5.1, plus a
   one-off carry-over of what `gftvevents_email_quota` last saw, merged
   through `gftv_email_quota_record` like any send.
2. `main-site/api/_lib/email-quota.js` replaced by `quota.js`. It has the
   same contract, so nothing that imports it changed. Its imports point at
   HelloEvents' own modules: `database` and `TABLES` from `./supabase.js`,
   `optionalEnv` and `siteHost` from `./env.js`, `errorDetail` from
   `./http.js`. `TABLES.emailQuota` now names `gftv_email_quota`, the
   function is called by name, and the log tag is `[helloevents]`.
3. `main-site/tests/email-quota.test.js` reads the shared table, with one
   new test that a lower figure never lowers the row; its fake database
   answers `gftv_email_quota_record` with the same rules as the SQL.
4. No backfill: its confirmed addresses stay in its own table.
5. `gftvevents_email_quota` can be dropped once the deploy is live (the
   commented line at the end of 033).

**If HelloEvents were built on this document's files instead**, its
`host.js` would be:

| `host` function | HelloEvents |
| --- | --- |
| `currentAccount(request)` | `requireUser(request, response)` from `session.js`, then `loadAccount(id, { withSecrets: true })` from `users.js` |
| `loadAccount(userId)` | `loadAccount(userId, { withSecrets: true })`, null unless `canSignIn(account)` |
| `passwordRight(account, password)` | `verifyPassword(password, account.password_hash)` from `crypto.js` (bcrypt, timing-safe) |
| `asksPassword`, `sessionFresh` | the defaults: every account it can change has a password |
| `canSetEmail`, `setEmail` | the defaults (off): members give their email at sign-up |
| `findAccountForReset(identifier)` | `findForLogin(identifier).member`, public accounts only, and only when `canSignIn` (staff reset theirs on gftv.asia) |
| `passwordProblem(account, password)` | `checkPassword(password, { username })` from `account-rules.js`, returning its `error` |
| `setPassword(account, password)` | `hashPassword` and an update of `password_hash` and `password_changed_at`, then `endOtherSessions(account.id, null)` |
| `signIn(request, response, account, how)` | `createSession(request, response, account, 'email')` |
| `secondFactorRequired(account)` | `hasSecondFactor(await methodsFor(account), account)` from `factors.js` |
| `secondFactorRight(account, body)` | `totpOk(account, body.factorCode)` or `spendBackupCode(account, body.factorCode)` |
| `refusedAsBot(request, response, body)` | `refusedForTurnstile(request, response, body, 'reset')` from `turnstile.js` |
| `audit(request, action, account, details)` | `audit(request, { action, actorId: account.id, details })` from `guards.js` |

The account object it would hand back is `{ id, email, username, locale }`,
straight from its `gftvevents_accounts` row.

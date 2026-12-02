# Email verification: checking the quota before offering email

**Status: built** (`migrations/032_email_quota.sql`,
`main-site/api/_lib/email-quota.js`). It builds on the email codes from
`migrations/028_email_factor.sql` and section 8 of `SETUP.md`.

The site sends email through Resend from `events@noreply.globalfurry.tv`. On
the free plan, the whole Resend account can send 100 emails per UTC day and
3,000 a month. Today, once the account is over, the member presses
**Email me a code**, Resend answers 429, and the page shows `email_send_failed`.
With this change, the site stops offering email before that happens: the button
is greyed out with a short reason, and the member is pointed to another way in.

## What Resend can and cannot tell us

These details come from Resend's documentation ("Usage Limits", "Errors",
"Account quotas and limits"), read on 2026-12-02. Check them against a live
send before relying on them.

- **There is no quota endpoint.** No API call says how many emails are left.
  The dashboard's Usage page is the only other place that shows it.
- **Each send's response carries usage headers:**
  - `x-resend-daily-quota`: the emails used today. Free plan only.
  - `x-resend-monthly-quota`: the emails used this month.

  The docs don't say whether the value is a count or a fraction. The first
  live send should be logged to confirm it (see "Before building").
- **Over the limit, sending answers HTTP 429** with one of these names:
  - `daily_quota_exceeded`: the day's 100 are used up.
  - `monthly_quota_exceeded`: the month's 3,000 are used up.
  - `rate_limit_exceeded`: more than 10 requests a second. This is not a
    quota, so it must not grey anything out.
- **The daily quota resets at 00:00 UTC** (08:00 Singapore time). It is a
  calendar day, not a rolling 24 hours. The monthly quota follows the billing
  cycle, and the docs don't give the exact reset for free accounts.
- **The quotas belong to the whole Resend account**, not to a key or a domain.
  Every GFTV project that sends through this account uses the same 100 a day.

So the site can't know the remaining quota up front. It knows what its own
last send was told. Sends from other GFTV projects only show up the next time
HelloEvents sends. The plan below accepts that: it keeps a reserve, and it
still handles a 429 cleanly when its numbers are out of date.

## Two kinds of email

| Kind | Emails | Greyed out at |
| --- | --- | --- |
| Ordinary | Confirm my email (Security tab), sign-in code (second step at login) | 90 used today |
| Reserved | Password-reset code (`/reset`), the "your password was reset" note | 100 used today, or a 429 |

The last 10 emails of the day are kept for password resets. A member with no
Telegram and no authenticator who forgot their password has no other way back
in. A member signing in can use their authenticator, passkey or Telegram
instead, and confirming an email can wait until tomorrow. (Email alone never
turns 2FA on, so a greyed-out sign-in code never locks anybody out.)

## What the site stores

`migrations/032_email_quota.sql` adds `gftvevents_email_quota`: one row
(`id` `'resend'`) of shared state, read and written only by the API with the
service key:

| Column | Meaning |
| --- | --- |
| `day` | The UTC date the daily figure belongs to. |
| `daily_used` | The last `x-resend-daily-quota` seen on that day. |
| `monthly_used` | The last `x-resend-monthly-quota` seen. |
| `blocked_until` | Set after a quota 429: no email of any kind until then. |
| `monthly_blocked` | Set after `monthly_quota_exceeded`. |
| `updated_at` | When any of the above last changed. |

When `day` is not today (UTC), `daily_used` counts as 0. Nothing has to run at
midnight. If the row can't be read or saved, the problem is logged and email
is offered as before: Resend's 429 still stops it.

## Sending (`api/_lib/email.js`)

Every send, of either kind (`sendEmail` takes a `kind`, `ordinary` or
`reserved`):

1. **Check first.** Read the row and refuse locally, without calling Resend,
   when any of these is true:
   - `blocked_until` is in the future;
   - it's an ordinary email and `daily_used` ≥ `EMAIL_DAILY_LIMIT` −
     `EMAIL_RESERVE` (90);
   - it's a reserved email and `daily_used` ≥ `EMAIL_DAILY_LIMIT` (100).

   The refusal is a new error, `email_quota_reached` (503), not
   `email_send_failed`, so the page can say why.
2. **Send.**
3. **Record.** After any answer from Resend, success or not, save both
   headers if present and they read as whole numbers. If a header is missing
   (any paid plan) or unreadable, leave its column alone.
4. **On a quota 429:**
   - `daily_quota_exceeded`: set `blocked_until` to the next 00:00 UTC.
   - `monthly_quota_exceeded`: set `monthly_blocked`, and set `blocked_until`
     to 24 hours from now. When that passes, the next email of either kind is
     let through as a probe. If it succeeds, clear `monthly_blocked`. If it
     gets another 429, block for 24 hours again. This finds the monthly reset
     without knowing the billing date.

   A quota 429 answers `email_quota_reached` too, with the new `until`.
   - `rate_limit_exceeded`, or any other error: record nothing beyond the
     headers, and answer `email_send_failed` as today.

Two sends that both read 89 may both go out. That's fine: the reserve absorbs
it, and the 429 path catches anything the numbers missed.

On a paid plan there is no daily header and no daily quota, so the daily
checks never trigger. The 429 path still covers the monthly limit.

## What the pages show

Each answer that decides whether a page offers email also says whether that
email is resting, as `{ resting, until }`:

| Answer | Field | Kind |
| --- | --- | --- |
| `GET /api/me/security` (and every Security answer) | `emailCodes.resting`, `emailCodes.until` | ordinary |
| `POST /api/auth/login`, step `verify` | `emailQuota` | ordinary |
| `POST /api/auth/recover`, `start` and `email-link` | `emailQuota` | reserved |

```json
"emailQuota": { "resting": false, "until": null }
"emailQuota": { "resting": true, "until": "2026-12-03T00:00:00.000Z" }
```

`emailCodes` and `available` keep their old meaning: Resend is set up and the
member has a confirmed email. When the email is resting:

- The button (**Confirm my email** on the Security tab, **Email me a code** on
  `/login` and `/reset`) stays in place but is disabled. One line under it
  says: "Email codes are unavailable until 8:00 am. Use another way to
  continue, or try again then." The time is in the member's own time zone,
  with the weekday when it isn't today there (`showEmailResting` in
  `js/ui.js`). The line is redrawn when the language changes.
- On the sign-in and reset steps, the other ways in (authenticator, passkey,
  Telegram) stay as they are. Email is never removed from the list, only
  disabled, so nobody wonders where it went.
- If the server answers `email_quota_reached` anyway (the state changed after
  the page loaded), the page switches to the same disabled button and line,
  with no other error.

The new strings are in every locale file in `assets/i18n/` (en, ms, ta,
zh-SG): `email.resting`, with a `{time}` placeholder, and
`error.email_quota_reached`, the same sentence without a time.

## Settings

All optional, all in Vercel. The defaults suit the free plan.

| Variable | Default | Meaning |
| --- | --- | --- |
| `EMAIL_DAILY_LIMIT` | `100` | The account's daily quota. |
| `EMAIL_RESERVE` | `10` | How many of those are kept for password resets. |

There's no setting for the monthly limit: the 429 handles it.

## Checks once it is live

These can only be done with real email, so they weren't part of the build:

- Look at the row after the first real send. If `daily_used` and
  `monthly_used` are still empty, the headers didn't arrive or weren't whole
  numbers. The site then falls back to the 429 alone: it still works, but
  without the reserve. Check the headers in Resend's logs.
- After a real 429, check that `blocked_until` was set. If it wasn't, the error
  name isn't in the JSON body's `name` field, and the answer was treated as a
  plain `email_send_failed`.
- If other GFTV projects will share the Resend account, they each eat into the
  same 100. The reserve keeps resets working, but a busy project can still use
  up the ordinary 90 early in the day. If that happens often, move HelloEvents
  to its own Resend account or a paid plan.

## Tests

- `main-site/tests/email-quota.test.js`, with `fetch` standing in for Resend:
  - 89 used: ordinary email sends. 90: ordinary refused, reserved sends. 100:
    both refused.
  - A new UTC day counts from 0.
  - `EMAIL_DAILY_LIMIT` and `EMAIL_RESERVE` move the cut-offs.
  - Whole-number headers are kept; missing or odd ones change nothing.
  - A `daily_quota_exceeded` 429 blocks both kinds until 00:00 UTC. A
    `rate_limit_exceeded` 429 blocks nothing and is still
    `email_send_failed`.
  - After `monthly_quota_exceeded`, one probe is allowed after 24 hours, and a
    send that goes through clears it.
  - End to end through the routes: Confirm my email refused at 90 without
    reaching Resend; the reset page offered email at 90 but not at 100; a 429
    on a sign-in code answering `email_quota_reached`, with the next sign-in
    showing email resting.
- `main-site/tests/e2e/email-quota.spec.js`: on `/login` and `/reset`, a
  resting email's button is disabled with its line, and a send refused with
  `email_quota_reached` greys the button out with no other error.

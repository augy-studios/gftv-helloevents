// Email resting while Resend's quota is used up (docs/email-verification.md):
// the sign-in and reset pages grey out "Email me a code" with one line saying
// when it will work again, both when the page is told so up front and when a
// send is refused with email_quota_reached. The e2e server runs with email
// off, so these answer the API calls here.

import { test, expect, enterPassword } from './fixtures.js';

const UNTIL = '2026-11-14T00:00:00.000Z';
const RESTING_LINE = /^Email codes are unavailable until .+\. Use another way to continue, or try again then\.$/;
const METHODS = { totp: true, passkey: false, telegram: false, emailCodes: true, backup: false };

function answerJson(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test('sign-in: email told resting up front is greyed out with when it works again', async ({ page }) => {
  await page.route('**/api/auth/login', (route) => answerJson(route, { ok: true, challenge: 'c'.repeat(43), step: 'verify', methods: METHODS, emailQuota: { resting: true, until: UNTIL } }));
  await page.goto('/login');
  await enterPassword(page, 'otter');
  await expect(page.locator('#stepFactor')).toBeVisible();
  await page.locator('#methodPicker [data-method="email"]').click();
  await expect(page.locator('#emailSend')).toBeDisabled();
  await expect(page.locator('#emailRestingNote')).toBeVisible();
  await expect(page.locator('#emailRestingNote')).toHaveText(RESTING_LINE);

  // Another method hides the line with the rest of the email row.
  await page.locator('#methodPicker [data-method="totp"]').click();
  await expect(page.locator('#emailRestingNote')).toBeHidden();
});

test('sign-in: a send refused with email_quota_reached greys the button out instead of showing an error', async ({ page }) => {
  await page.route('**/api/auth/login', (route) => answerJson(route, { ok: true, challenge: 'c'.repeat(43), step: 'verify', methods: METHODS, emailQuota: { resting: false, until: null } }));
  // The server answers 503; here 200 with ok: false, which the page reads the
  // same way (js/api.js), so the browser logs no failed request.
  await page.route('**/api/auth/verify', (route) => answerJson(route, { ok: false, error: 'email_quota_reached', until: UNTIL }));
  await page.goto('/login');
  await enterPassword(page, 'otter');
  await page.locator('#methodPicker [data-method="email"]').click();
  await expect(page.locator('#emailSend')).toBeEnabled();
  await expect(page.locator('#emailRestingNote')).toBeHidden();
  await page.locator('#emailSend').click();
  await expect(page.locator('#emailSend')).toBeDisabled();
  await expect(page.locator('#emailRestingNote')).toHaveText(RESTING_LINE);
  await expect(page.locator('#codeError')).toHaveText('');
});

test('reset: email told resting is greyed out, and works when it is not', async ({ page }) => {
  const ways = (emailQuota) => ({
    ok: true, found: true, challenge: 'c'.repeat(43), telegram: false, emailCodes: true, emailQuota, backup: false,
    factor: { totp: false, passkey: false, backup: false, required: false },
  });
  let quota = { resting: true, until: UNTIL };
  await page.route('**/api/auth/recover', (route) => answerJson(route, ways(quota)));
  await page.goto('/reset');
  await expect(page.locator('#humanCheck')).toHaveAttribute('data-e2e-turnstile', /.+/);
  await page.locator('#identifier').fill('otter');
  await page.locator('#startSubmit').click();
  await expect(page.locator('#emailWay')).toBeVisible();
  await expect(page.locator('#sendEmail')).toBeDisabled();
  await expect(page.locator('#emailRestingNote')).toHaveText(RESTING_LINE);

  quota = { resting: false, until: null };
  await page.goto('/reset');
  await expect(page.locator('#humanCheck')).toHaveAttribute('data-e2e-turnstile', /.+/);
  await page.locator('#identifier').fill('otter');
  await page.locator('#startSubmit').click();
  await expect(page.locator('#sendEmail')).toBeEnabled();
  await expect(page.locator('#emailRestingNote')).toBeHidden();
});

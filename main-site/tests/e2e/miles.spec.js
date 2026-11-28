// HelloMiles (migrations/030, 031) in the browser: the editor's HelloMiles tab,
// a member paying part of a ticket with them at checkout, and the account
// page's HelloMiles tab.

import { test, expect, serverOrigin, signInAsStaff, signInWithBackupCode, openSection } from './fixtures.js';
import { EVENTS, STAFF, ADMIN, PASSKEY_MEMBER, BACKUP_CODES } from './seed.js';

const convention = EVENTS.convention;
const furmeet = EVENTS.furmeet;
const SAVED = 'All changes saved';
const status = (page) => page.locator('#autosaveStatus');

async function openEditor(page, slug) {
  await page.goto(`/manage?slug=${slug}#editor`);
  await expect(status(page)).toHaveText(SAVED);
}

test('an editor lets HelloMiles pay part of a ticket; a member uses theirs at checkout and sees them on their account', async ({ page, context }) => {
  await page.goto('/login?next=/manage');
  await signInAsStaff(page, STAFF.username);
  await page.waitForURL(`${serverOrigin()}/manage`);

  // A free event: HelloMiles for checking in, nothing to pay with them.
  await openEditor(page, furmeet.slug);
  await openSection(page, 'HelloMiles');
  await expect(page.locator('#milesOffsetFreeNote')).toBeVisible();
  await expect(page.locator('#milesOffsetFields')).toBeHidden();
  await expect(page.locator('#f-milesCheckin')).toBeVisible();
  await expect(page.locator('#f-milesCheckin')).toHaveValue('100');

  // The convention: one price paid by link, and HelloMiles up to S$5 a ticket.
  await openEditor(page, convention.slug);
  await openSection(page, 'Price and RSVP');
  await page.locator('#f-pay-link').check();
  await page.locator('#f-priceMax').fill('');
  await page.locator('#f-paymentLink').fill('https://pay.example.org/lion-city');
  await page.locator('#f-paymentLink').blur();
  await expect(status(page)).toHaveText(SAVED);
  await openSection(page, 'HelloMiles');
  await expect(page.locator('#milesCheckinPaidNote')).toBeVisible();
  await expect(page.locator('#milesOffsetMaxField')).toBeHidden();
  await page.locator('#f-milesOffsetOn').check();
  await expect(page.locator('#milesOffsetMaxField')).toBeVisible();
  await page.locator('#f-milesOffsetMax').fill('5');
  await page.locator('#f-milesOffsetMax').blur();
  await expect(status(page)).toHaveText(SAVED);
  await expect(page.locator('#milesOffsetMaxHint')).toHaveText('That is up to 500 HelloMiles per ticket.');
  // The event's own rates (migrations/031) are an admin's: an editor sees them, greyed out.
  await expect(page.locator('#milesRatesFields')).toBeVisible();
  await expect(page.locator('#milesRatesAdminOnly')).toBeVisible();
  await expect(page.locator('#f-milesEarnRate')).toHaveValue('5');
  await expect(page.locator('#f-milesEarnRate')).toBeDisabled();
  await expect(page.locator('#f-milesRedeemRate')).toHaveValue('100');
  await expect(page.locator('#f-milesRedeemRate')).toBeDisabled();

  // The free event's page says what checking in earns (100 unless set).
  await page.goto(`/e/${furmeet.slug}`);
  await expect(page.locator('#factMiles')).toHaveText('Checking in earns 100 HelloMiles.');

  // A member with passkeys: 100 HelloMiles for them, put towards the ticket.
  await context.clearCookies();
  await page.goto(`/login?next=${encodeURIComponent(`/checkout?slug=${convention.slug}`)}`);
  await signInWithBackupCode(page, PASSKEY_MEMBER.username, BACKUP_CODES[0]);
  await page.waitForURL(`${serverOrigin()}/checkout?slug=${convention.slug}`);
  await expect(page.locator('#milesStep')).toBeVisible();
  await expect(page.locator('#milesBalance')).toContainText('You have 100 HelloMiles');
  await expect(page.locator('#milesUse')).toBeChecked();
  await expect(page.locator('#milesUseText')).toContainText('Use 100 HelloMiles for');
  await expect(page.locator('#orderLines')).toContainText('HelloMiles (100)');
  await expect(page.locator('#orderLines')).toContainText('Left to pay');
  // Unticked, they stay unspent; ticked again for the order.
  await page.locator('#milesUse').uncheck();
  await expect(page.locator('#orderLines')).not.toContainText('HelloMiles');
  await page.locator('#milesUse').check();
  await page.locator('#reserveBtn').click();
  await expect(page.locator('#payLines')).toContainText('HelloMiles (100)');
  await expect(page.locator('#payLines')).toContainText('Left to pay');

  // The account page: spent, and what they were for.
  await page.goto('/account');
  await page.locator('#accountTabs').getByRole('tab', { name: 'HelloMiles' }).click();
  await expect(page.locator('#milesBalance')).toHaveText('0 HelloMiles');
  await expect(page.locator('#milesHistory .miles-what > span:first-child')).toHaveText([`Used on ${convention.title}`, 'Added a passkey']);
  await expect(page.locator('#milesHistory .miles-amount')).toHaveText(['-100', '+100']);
});

test('an admin sets an event\'s own HelloMiles rates, and its page says them', async ({ page }) => {
  await page.goto('/login?next=/manage');
  await signInAsStaff(page, ADMIN.username);
  await page.waitForURL(`${serverOrigin()}/manage`);
  await openEditor(page, convention.slug);
  await openSection(page, 'HelloMiles');
  await expect(page.locator('#milesRatesAdminOnly')).toBeHidden();
  await page.locator('#f-milesOffsetOn').check();
  await page.locator('#f-milesOffsetMax').fill('5');
  await page.locator('#f-milesOffsetMax').blur();
  await expect(status(page)).toHaveText(SAVED);
  await expect(page.locator('#f-milesRedeemRate')).toBeEnabled();
  await page.locator('#f-milesRedeemRate').fill('20');
  await page.locator('#f-milesRedeemRate').blur();
  await expect(status(page)).toHaveText(SAVED);
  // The cap's hint follows the rate: S$5 at 20 a dollar.
  await expect(page.locator('#milesOffsetMaxHint')).toHaveText('That is up to 100 HelloMiles per ticket.');
  await page.locator('#f-milesEarnRate').fill('2.5');
  await page.locator('#f-milesEarnRate').blur();
  await expect(status(page)).toHaveText(SAVED);

  await page.goto(`/e/${convention.slug}`);
  await expect(page.locator('#factMiles')).toContainText('Here, 20 HelloMiles are S$1 off.');
  await expect(page.locator('#factMiles')).toContainText('Tickets earn 2.5 HelloMiles for each S$1 paid.');
});

test('an organiser turns on checking in by location at a spot; a member going checks in from the event page and earns HelloMiles', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'], { origin: serverOrigin() });
  await context.setGeolocation({ latitude: 1.2834, longitude: 103.8607, accuracy: 15 });

  // The organiser, at the door: self check-in on, by location, the spot here.
  await page.goto(`/login?next=${encodeURIComponent(`/checkin?id=${furmeet.id}`)}`);
  await signInAsStaff(page, STAFF.username);
  await page.waitForURL(`${serverOrigin()}/checkin?id=${furmeet.id}`);
  await page.locator('#checkinTabs').getByRole('tab', { name: 'Self check-in' }).click();
  await expect(page.locator('#selfWays')).toBeHidden();
  await page.locator('#beaconOn').check();
  await expect(page.locator('#selfWays')).toBeVisible();
  await expect(page.locator('[data-self-way="qr"]')).toBeChecked();
  await page.locator('[data-self-way="location"]').check();
  await expect(page.locator('#locationBox')).toBeVisible();
  await expect(page.locator('#spotState')).toHaveText("The spot isn't set yet. Stand at the entrance and set it.");
  await page.locator('#spotSet').click();
  await expect(page.locator('#spotState')).toHaveText('The spot is set.');
  await expect(page.locator('#spotRadius')).toHaveValue('100');

  // A member going, at the door (a long way off is refused: miles.test.js):
  // checked in, with the free event's HelloMiles.
  await context.clearCookies();
  await context.setGeolocation({ latitude: 1.2835, longitude: 103.8607, accuracy: 15 });
  await page.goto(`/login?next=${encodeURIComponent(`/e/${furmeet.slug}`)}`);
  await signInWithBackupCode(page, PASSKEY_MEMBER.username, BACKUP_CODES[1]);
  await page.waitForURL(`${serverOrigin()}/e/${furmeet.slug}`);
  const button = page.locator('#passCards').getByRole('button', { name: 'Use my location' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.locator('#checkinNotice')).toHaveText('You are checked in. Enjoy the event! You earned 100 HelloMiles.');
  await expect(button).toBeHidden();
  await expect(page.locator('#passCards')).toContainText('Checked in');
});

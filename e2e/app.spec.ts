import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const ACCESS_KEY = 'e2e-access-key-for-local-tests-only';

test.beforeEach(async ({ page }) => {
  // Any uncaught error or CSP violation fails the test that caused it.
  page.on('pageerror', (e) => { throw e; });
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) throw new Error(m.text()); });
});
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const metric = (page: Page, name: string) => page.locator('.metrics div', { hasText: name }).locator('dd');
const row = (page: Page, vendor: string) => page.locator('.invoices tbody tr', { hasText: vendor });
async function csv(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
  return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
}

test('one-click demonstration, review, correction, approval and export', async ({ page }) => {
  const api: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) api.push(r.url()); });
  await page.goto('/');
  await expect(page.getByText('Demonstration mode.')).toBeVisible();
  await page.getByRole('button', { name: 'Run the demonstration' }).click();
  await expect(page.locator('.invoices tbody tr')).toHaveCount(14);
  await expect(metric(page, 'Processed')).toHaveText('14');
  await expect(metric(page, 'Approved')).toHaveText('0');
  await expect(metric(page, 'Duplicates')).toHaveText('2');
  await expect(metric(page, 'Validation failures')).toHaveText('5');
  await noOverflow(page);

  await row(page, 'Northgate').getByRole('link').click();
  await expect(page.locator('.checks li').first()).toContainText('Invoice total');
  await expect(page.locator('.paper canvas')).toBeVisible();
  await noOverflow(page);
  await page.getByLabel('Total', { exact: true }).fill('824.67');
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save and re-check' }).click();
  await expect(page.getByText('0 failed, 0 warnings')).toBeVisible();
  await expect(page.getByText('Originally read as 842.67')).toBeVisible();
  await expect(page.locator('.changes li')).toContainText(['842.67']);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('.review-head')).toContainText('Approved');

  await page.getByRole('link', { name: 'All invoices' }).click();
  const invoices = await csv(page, 'Invoices CSV');
  expect(invoices.name).toBe('demo-invoices.csv');
  expect(invoices.text).toContain('NCS-77810');
  expect(invoices.text.trim().split('\r\n')).toHaveLength(2);
  expect((await csv(page, 'Line items CSV')).text).toContain('"Same-day delivery, zone 1",35,14.60,511.00');

  await page.reload();
  await expect(metric(page, 'Approved')).toHaveText('1');
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.locator('.events > li').first()).toContainText('Approved');
  await noOverflow(page);
  expect(api, 'the demonstration must not call the API').toEqual([]);
});

test('duplicates and missing vendors cannot slip through', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Run the demonstration' }).click();
  await expect(page.locator('.invoices tbody tr')).toHaveCount(14);
  await row(page, 'Exact').getByRole('link').click();
  await page.getByRole('button', { name: 'Approve' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Exact duplicate of INV-10482');
  await expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Reject' }).click();
  await dialog.getByRole('textbox').fill('Already received');
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(page.locator('.review-head')).toContainText('Rejected');
  await expect(page.locator('.events')).toContainText('Already received');

  await page.goto('/');
  await row(page, 'Vendor missing').getByRole('link').click();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await expect(page.locator('.decision')).toContainText('Enter the vendor name.');
});

test('demonstration uploads recognise samples and refuse everything else', async ({ page }) => {
  await page.goto('/');
  const input = page.getByLabel('Invoice file');
  await input.setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('<script>alert(1)</script>') });
  await expect(page.getByRole('alert')).toContainText('Only PDF, PNG and JPG files are supported');
  await input.setInputFiles({ name: 'mine.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nprivate\n%%EOF') });
  await expect(page.getByRole('alert')).toContainText('sample invoices only');
  await input.setInputFiles({ name: 'renamed.jpg', mimeType: 'image/jpeg', buffer: readFileSync('public/samples/12-quebec-french.jpg') });
  await expect(page.locator('.review-head')).toContainText('Imprimerie Vieux-Port');
  await expect(page.locator('.paper img')).toBeVisible();
  await expect(page.locator('.checks')).toContainText('QST at 9.975%');
});

test('private workspace: sign in, upload, review, export, delete', async ({ page, request }, info) => {
  // Both projects share one database, so each uses its own invoice.
  const [file, vendor, number] =
    info.project.name === 'mobile'
      ? ['08-multiple-line-items.pdf', 'Kestrel Electrical', 'KEW-0048213']
      : ['10-discount-and-shipping.pdf', 'Summit Packaging', 'SP-33902'];
  const broken = `unreadable-${info.project.name}`;
  expect((await request.get('/api/invoices')).status()).toBe(401);
  await page.goto('/workspace');
  await page.getByLabel('Access key').fill('not-the-key');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('not correct');
  await page.getByLabel('Access key').fill(ACCESS_KEY);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();

  const input = page.getByLabel('Invoice file');
  await input.setInputFiles(`public/samples/${file}`);
  await expect(page.locator('.review-head')).toContainText(vendor);
  await expect(page.locator('.paper canvas')).toBeVisible();
  await expect(page.getByText('0 failed, 0 warnings')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('.review-head')).toContainText('Approved');
  await page.getByRole('link', { name: 'All invoices' }).click();
  expect((await csv(page, 'Invoices CSV')).text).toContain(number);

  await input.setInputFiles({ name: `${broken}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n${broken}\n%%EOF`) });
  await expect(page.locator('.review-head')).toContainText('Reading failed');
  await expect(page.locator('.error')).toContainText('unavailable');
  await expect(page.locator('.preview-note')).toContainText('could not be displayed');
  for (const name of [broken, vendor]) {
    if (name === vendor) await row(page, name).getByRole('link').first().click();
    await page.getByRole('button', { name: 'Delete this invoice' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('.list')).toBeVisible();
    await expect(row(page, name)).toHaveCount(0);
  }

  await page.goto('/');
  await expect(metric(page, 'Processed')).toHaveText('0');
  await page.goto('/workspace');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
});

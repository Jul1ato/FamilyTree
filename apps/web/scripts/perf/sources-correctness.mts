/** Read-only Sources checks against the synthetic local fixture. Run outside timed sweeps. */
import { chromium, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('Local fixture app required');
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url), 'utf8'));
if (session.cookies.some((cookie: {domain: string}) => !['127.0.0.1', 'localhost', '::1'].includes(cookie.domain))) throw new Error('Local fixture session required');
const tree = '/t/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const library = base + tree + '/sources?kind=documents';
const browser = await chromium.launch();
const results = {browser: browser.version(), checks: [] as string[]};
try {
  const context = await browser.newContext({storageState: session, viewport: {width: 1440, height: 1000}});
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(library);
  const card = page.locator('main a').filter({has: page.getByRole('heading', {name: 'Synthetic source 48', exact: true})});
  await expect(card).toBeVisible();
  const input = page.locator('main input[name="q"]');
  await input.fill('Unsent synthetic source query');
  await card.scrollIntoViewIfNeeded();
  const pane = page.locator('[data-session-scroll-pane]');
  const position = await pane.evaluate(element => element.scrollTop);
  expect(position).toBeGreaterThan(0);
  await card.click();
  await expect(page.getByRole('heading', {name: 'Synthetic source 48', exact: true})).toBeVisible();
  const popupReady = page.waitForEvent('popup');
  await page.getByRole('link', {name: /Origineel openen/}).click();
  const popup = await popupReady;
  await expect.poll(() => popup.locator('img').evaluateAll(images => images.some(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(new URL(popup.url()).hostname).toBe('127.0.0.1');
  await popup.close();
  results.checks.push('Open original loads the authorized image in a separate tab');
  await page.goBack();
  await expect(input).toHaveValue('Unsent synthetic source query');
  await expect.poll(async () => Math.abs(await pane.evaluate(element => element.scrollTop) - position)).toBeLessThan(3);
  results.checks.push('Browser back restores the unsent source search and nested scroll');
  await page.goForward();
  await expect(page.getByRole('heading', {name: 'Synthetic source 48', exact: true})).toBeVisible();
  await page.waitForTimeout(31000);
  await page.route('**/api/trees/*/sources?*', route => route.fulfill({status: 503, contentType: 'application/json', body: '{"error":"fixture_unavailable"}'}));
  await page.goBack();
  await expect(input).toHaveValue('Unsent synthetic source query');
  await expect(page.locator('main h2').filter({hasText: /^Synthetic source 64$/})).toBeVisible();
  await expect(page.locator('[role="status"] button').filter({hasText: 'Opnieuw proberen'})).toBeVisible();
  results.checks.push('An expired failed refresh retains source cards and unsent search with an explicit retry');
  await context.close();

  const queryContext = await browser.newContext({storageState: session, viewport: {width: 1440, height: 1000}});
  const queryPage = await queryContext.newPage();
  await queryPage.goto(library);
  await expect(queryPage.getByRole('heading', {name: 'Synthetic source 64', exact: true})).toBeVisible();
  const queryInput = queryPage.locator('main input[name="q"]');
  await queryInput.fill('Preserved pagination draft');
  let serverNavigations = 0;
  let sourceReads = 0;
  queryPage.on('request', request => {
    if (new URL(request.url()).searchParams.has('_rsc')) serverNavigations++;
    if (new URL(request.url()).pathname === tree.replace('/t/', '/api/trees/') + '/sources') sourceReads++;
  });
  await queryPage.locator('main nav[aria-label="Bronnen"]').getByRole('link', {name: 'Volgende'}).click();
  await expect(queryPage.getByRole('heading', {name: 'Synthetic source 28', exact: true})).toBeVisible();
  await queryPage.goBack();
  await expect(queryPage.getByRole('heading', {name: 'Synthetic source 64', exact: true})).toBeVisible();
  await expect(queryInput).toHaveValue('Preserved pagination draft');
  await queryPage.goForward();
  await expect(queryPage.getByRole('heading', {name: 'Synthetic source 28', exact: true})).toBeVisible();
  expect(serverNavigations).toBe(0);
  expect(sourceReads).toBe(1);
  results.checks.push('Query pagination and Back/Forward retain the draft, reuse cached data and make no server-shell navigation request');
  await queryContext.close();

  const failedImages = await browser.newContext({storageState: session, viewport: {width: 1440, height: 1000}});
  const failedPage = await failedImages.newPage();
  await failedPage.route('**/api/record-scans/**?thumbnail=1', route => route.fulfill({status: 503, contentType: 'application/json', body: '{}'}));
  await failedPage.goto(library);
  const firstCard = failedPage.locator('main a').filter({has: failedPage.getByRole('heading', {name: 'Synthetic source 64', exact: true})});
  await expect(firstCard.locator('svg')).toBeVisible();
  await firstCard.click();
  await expect(failedPage.getByRole('link', {name: /Origineel openen/})).toBeVisible();
  await expect(failedPage.getByRole('heading', {name: /Gekoppelde familieleden/})).toBeVisible();
  results.checks.push('A failed thumbnail falls back to an icon and leaves details, relatives and original navigation usable');
  await failedImages.close();
} finally {
  await browser.close();
  if (process.env.PERF_OUTPUT) writeFileSync(process.env.PERF_OUTPUT, JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results));
}

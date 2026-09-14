/** Isolated browser correctness checks; never run alongside a measured sweep. */
import { chromium, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('Local fixture app required');
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url), 'utf8'));
if (session.cookies.some((c:{domain:string}) => !['127.0.0.1','localhost','::1'].includes(c.domain))) throw new Error('Local fixture session required');
const tree = '/t/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const person = '5d967033-e292-41c9-8a97-b0b59e3de4aa';
const browser = await chromium.launch();
const results:Record<string,unknown> = {browser:browser.version(), checks:[]};
const checks = results.checks as string[];
try {
  const context = await browser.newContext({storageState:session, viewport:{width:1440,height:1000}});
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors:string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base+tree+'/tree-v6/'+person);
  await expect(page.locator('[data-node="true"] button').first()).toBeVisible();
  await expect(page.locator('aside header button').filter({hasText:'Bewerken'})).toBeEnabled();
  const originalPath = new URL(page.url()).pathname;
  await page.locator('aside li button').filter({hasText:'Synthetic'}).first().click();
  await page.waitForURL(url => url.pathname !== originalPath);
  const selectedName = await page.locator('aside header .font-semibold').first().innerText();
  await page.getByRole('button',{name:'Inzoomen (+)',exact:true}).click();
  await page.waitForTimeout(600); // Finish the intentional zoom animation before taking a snapshot.
  const transform = page.locator('[data-tree-transform]');
  const before = await transform.evaluate(e => (e as HTMLElement).style.transform);
  if (!await page.locator(`nav a[href="${tree}/insights"]`).isVisible()) await page.locator('nav button[aria-haspopup="menu"]').filter({hasText:/Meer|Beheer|Menu/}).first().click();
  await page.locator(`nav a[href="${tree}/insights"]`).click();
  await expect(page.locator('#insights-question')).toBeVisible();
  await page.locator('#insights-question').fill('Unsent synthetic navigation check');
  const scroll = await page.locator('[data-session-scroll-pane]').evaluate(element => element.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await page.goBack();
  await expect(page.locator('[data-node="true"] button').first()).toBeVisible();
  await expect.poll(() => transform.evaluate(e => (e as HTMLElement).style.transform)).toBe(before);
  await expect(page.locator('aside header button').filter({hasText:'Bewerken'})).toBeEnabled();
  await expect(page.locator('aside header .font-semibold').first()).toHaveText(selectedName);
  checks.push('Tree zoom, selected drawer and viewport survive browser back');
  await page.goForward();
  await expect(page.locator('#insights-question')).toHaveValue('Unsent synthetic navigation check');
  await expect.poll(() => page.locator('[data-session-scroll-pane]').evaluate(element => element.scrollTop)).toBe(scroll);
  checks.push('Unsent Insights input survives browser forward');
  checks.push('Nested page scroll survives browser forward');
  await page.waitForTimeout(31000); // Exercise the specified real cache expiration.
  await page.goBack();
  await expect(page.locator('[data-node="true"] button').first()).toBeVisible();
  await expect.poll(() => transform.evaluate(e => (e as HTMLElement).style.transform)).toBe(before);
  await page.goForward();
  await expect(page.locator('#insights-question')).toHaveValue('Unsent synthetic navigation check');
  checks.push('Expired refresh preserves tree viewport and unsent input');
  await page.goto(base+tree+'/print/'+person);
  await expect(page.locator('.print-canvas-inner')).toBeVisible();
  const worker = page.waitForEvent('worker');
  const download = page.waitForEvent('download',{timeout:120000});
  await page.getByRole('button',{name:'Pdf downloaden',exact:true}).click();
  await worker;
  await page.locator('label:has(input[name="style"][value="sepia"])').click();
  await expect(page.locator('input[name="style"][value="sepia"]')).toBeChecked();
  const file = await download;
  expect(await file.failure()).toBeNull();
  const stream = await file.createReadStream();
  const chunks:Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).subarray(0,5).toString()).toBe('%PDF-');
  checks.push('PDF comes from a worker; style controls respond and downloaded bytes are a PDF');
  expect(errors).toEqual([]);
  await context.close();
} finally {
  await browser.close();
  if (process.env.PERF_OUTPUT) writeFileSync(process.env.PERF_OUTPUT,JSON.stringify(results,null,2)+'\n');
  console.log(JSON.stringify(results));
}

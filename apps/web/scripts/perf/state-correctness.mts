/** Isolated browser correctness checks; never run alongside a measured sweep. */
import { chromium, expect as baseExpect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import {watchContinuity} from './continuity.mjs';

const expect = baseExpect.configure({timeout:30000});
const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('Local fixture app required');
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url), 'utf8'));
if (session.cookies.some((c:{domain:string}) => !['127.0.0.1','localhost','::1'].includes(c.domain))) throw new Error('Local fixture session required');
const tree = '/t/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const person = '5d967033-e292-41c9-8a97-b0b59e3de4aa';
const browser = await chromium.launch();
const continuity = watchContinuity();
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
  // Rapid consecutive focus changes must wait for their matching worker layout,
  // otherwise an old centering animation can move the new canvas off screen.
  await page.locator('[data-node="true"] button').first().click();
  await expect(page.locator('aside header button').filter({hasText:'Bewerken'})).toBeEnabled();
  const originalPath = new URL(page.url()).pathname;
  await page.locator('aside li button').filter({hasText:'Synthetic'}).first().click();
  await page.waitForURL(url => url.pathname !== originalPath);
  await page.locator('aside header button[aria-label="Close"]').click();
  await expect(page.locator('[data-node="true"] button').first()).toBeVisible();
  await page.getByRole('button',{name:'Details tonen',exact:true}).click();
  await expect(page.locator('aside header button').filter({hasText:'Bewerken'})).toBeEnabled();
  checks.push('Rapid relative navigation keeps tree cards visible after closing the drawer');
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
  await page.waitForTimeout(31000); continuity.assert(); // Exercise the specified real cache expiration.
  await page.goBack();
  await expect(page.locator('[data-node="true"] button').first()).toBeVisible();
  await expect.poll(() => transform.evaluate(e => (e as HTMLElement).style.transform)).toBe(before);
  await page.goForward();
  await expect(page.locator('#insights-question')).toHaveValue('Unsent synthetic navigation check');
  checks.push('Expired refresh preserves tree viewport and unsent input');
  await page.goto(base+tree+'/print/'+person);
  await expect(page.locator('.print-aside .print-canvas-inner:visible').first()).toBeVisible();
  // Attach rejection handlers immediately so cleanup cannot mask an earlier
  // assertion failure with an unhandled pending download/worker rejection.
  const worker = page.waitForEvent('worker').then(worker=>({worker}),error=>({error}));
  const download = page.waitForEvent('download',{timeout:120000}).then(download=>({download}),error=>({error}));
  await page.getByRole('button',{name:'Pdf downloaden',exact:true}).click();
  const workerResult=await worker;
  if('error' in workerResult)throw workerResult.error;
  await page.locator('label:visible:has(input[name="style"][value="sepia"])').click();
  await expect(page.locator('input[name="style"][value="sepia"]:visible')).toBeChecked();
  const downloadResult=await download;
  if('error' in downloadResult)throw downloadResult.error;
  const file = downloadResult.download;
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
  continuity.stop();
  const report = {...results, continuity: continuity.snapshot()};
  if (process.env.PERF_OUTPUT) writeFileSync(process.env.PERF_OUTPUT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
  continuity.assert();
}

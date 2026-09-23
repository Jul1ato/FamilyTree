// Run outside timed sweeps against the disposable photo fixture only.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3100';
if (new URL(base).hostname !== '127.0.0.1') throw new Error('Loopback fixture required');
const output = process.env.PERF_ARTIFACTS;
if (!output) throw new Error('PERF_ARTIFACTS required');
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url)));
const tree = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const photos = `/t/${tree}/photos`, album = `/t/${tree}/albums/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
const browser = await chromium.launch({ args: ['--disable-features=LocalNetworkAccessChecks'] });
const results = [];
try {
 for (const mobile of [false, true]) {
  const context = await browser.newContext({ storageState: session, viewport: mobile ? {width:390,height:844} : {width:1440,height:1000}, extraHTTPHeaders: {'x-perf-variant':'after'} });
  const page = await context.newPage(), errors = [], reads = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().includes(`/api/trees/${tree}/photos?`)) reads.push(r.url()); });
  await page.goto(base + photos);
  await page.locator('main button:has(img)').first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('main button img')].filter(i => {const r=i.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;}).every(i => i.complete&&i.naturalWidth));
  await page.waitForFunction(() => Object.keys(document.querySelector('main button:has(img)')).some(k => k.startsWith('__reactProps$')));
  if (reads.length) throw new Error('SSR bootstrap caused a duplicate Photos read');
  await page.screenshot({path:`${output}/photos-${mobile?'mobile':'desktop'}.png`,fullPage:true});
  await page.getByRole('textbox').fill('Synthetic');
  await page.locator(`a[href="${album}"]`).first().click();
  await page.getByRole('button', {name:'Family photograph 1',exact:true}).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').getByRole('button',{name:/Volgende|Next/}).click();
  await page.getByRole('dialog').getByText('Family photograph 2',{exact:true}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:/Sluiten|Close/}).click();
  await page.getByRole('button',{name:/Over dit album|About this album/}).click();
  await page.getByText('Family photographs taken the day after the anniversary celebration.').waitFor();
  await page.screenshot({path:`${output}/album-${mobile?'mobile':'desktop'}.png`,fullPage:true});
  await page.goBack();
  if (await page.getByRole('textbox').inputValue() !== 'Synthetic') throw new Error('Search draft lost on back');
  let fail = true;
  await page.route(`**/api/trees/${tree}/photos?**`, route => fail ? route.fulfill({status:503,contentType:'application/json',body:'{"error":"fixture_refresh_failure"}'}) : route.continue());
  await page.getByRole('button',{name:/^Vernieuwen$|^Refresh$/}).click();
  await page.getByRole('button',{name:/Vernieuwen mislukt|Refresh failed/}).waitFor();
  if (!await page.locator('main button:has(img)').count()) throw new Error('Refresh failure removed successful content');
  fail = false;
  await page.getByRole('button',{name:/Vernieuwen mislukt|Refresh failed/}).click();
  await page.waitForFunction(() => !document.querySelector('[data-perf-refreshing="true"]'));
  const prior = reads.length;
  await page.evaluate(tree => window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId:tree}})),tree);
  await page.waitForResponse(r => r.url().includes(`/api/trees/${tree}/photos?`) && r.status()===200);
  if(reads.length<=prior) throw new Error('Own-photo invalidation did not refresh the library');
  await page.unroute(`**/api/trees/${tree}/photos?**`);
  await page.route(`**/api/trees/${tree}/photos?**`, route => route.fulfill({status:403,contentType:'application/json',body:'{"error":"forbidden"}'}));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('alert').filter({hasText:/Session or access changed/}).waitFor();
  if (await page.locator('main button:has(img)').count()) throw new Error('Inaccessible content retained');
  results.push({profile:mobile?'mobile':'desktop',bootstrapDuplicateReads:0,retainedDraft:true,refreshFailureRetainedContent:true,ownMutationInvalidation:true,reconnectPermissionLossCleared:true,pageErrors:errors});
  await context.close();
 }
} finally { await browser.close(); }
writeFileSync(`${output}/correctness.json`,JSON.stringify(results,null,2));
if(results.some(r=>r.pageErrors.length))process.exitCode=1;

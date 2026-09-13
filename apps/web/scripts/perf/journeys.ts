/** Sequential, randomized browser measurements. No network-idle readiness. */
import { chromium, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

type Step = { name: string; click: string; usable: string; feedback?: string; optional?: string };
type Journey = { name: string; start: string; ready: string; steps: Step[] };
const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('Benchmarks require a local app and dedicated fixture accounts');
const manifest = process.env.PERF_JOURNEYS;
if (!manifest) throw new Error('Set PERF_JOURNEYS to a reviewed journey manifest (see docs/runbooks/performance.md)');
const journeys: Journey[] = JSON.parse(readFileSync(manifest, 'utf8'));
const count = Number(process.env.PERF_SAMPLES ?? 30);
if (!Number.isInteger(count) || count < 30) throw new Error('At least 30 measured repetitions are required');
const output = process.env.PERF_OUTPUT ?? '../../docs/reports/performance/journeys.json';
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url), 'utf8'));
if (session.cookies.some((c: {domain:string}) => !['127.0.0.1','localhost','::1'].includes(c.domain))) throw new Error('Dedicated local session required');
const browser = await chromium.launch();
const samples: Record<string, unknown>[] = [];
let seed = 20260913;
const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32);
async function usable(page: Page, selector: string) {
  await page.locator(selector).first().waitFor({state:'visible',timeout:30000});
  // One paint after the real rendered state, including hydration/primary controls.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
try {
 for (const profile of ['desktop','mobile'] as const) {
  for (let block = -1; block < count; block++) {
   const order = [...journeys].sort(() => random() - .5);
   for (const journey of order) {
    const context = await browser.newContext({viewport:profile==='mobile'?{width:390,height:844}:{width:1440,height:1000},storageState:session});
    const page=await context.newPage();
    const cdp=await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.clearBrowserCache');
    if(profile==='mobile') {
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1_600_000/8,uploadThroughput:750_000/8,connectionType:'cellular3g'});
    }
    await page.addInitScript(() => {
      const metrics={lcp:null as number|null,longTasks:[] as number[],interactions:[] as number[]};
      Object.assign(window,{__perf:metrics});
      for(const type of ['largest-contentful-paint','longtask','event']) {
        try { new PerformanceObserver(list => {for(const e of list.getEntries()) {
          if(type==='largest-contentful-paint')metrics.lcp=e.startTime;
          if(type==='longtask')metrics.longTasks.push(e.duration);
          if(type==='event')metrics.interactions.push(e.duration);
        }}).observe({type,buffered:true,durationThreshold:16} as PerformanceObserverInit); } catch { /* browser capability is recorded */ }
      }
    });
    const errors:string[]=[];page.on('pageerror',()=>errors.push('pageerror'));
    let bytes=0,requests=0;const stages:unknown[]=[];
    cdp.on('Network.loadingFinished',e=>{bytes+=e.encodedDataLength;});
    page.on('request',()=>requests++);
    page.on('response',r=>{const timing=r.headers()['server-timing'];if(timing)stages.push({path:new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g,':id'),timing});if(r.status()>=500)errors.push(`http_${r.status()}`);});
    try {
     for(const state of ['cold','warm','within30','expired'] as const) {
      if(state==='expired')await page.waitForTimeout(31000);
      const start=performance.now();const beforeBytes=bytes,beforeRequests=requests;
      await page.goto(base+journey.start,{waitUntil:'domcontentloaded'});
      await usable(page,journey.ready);
      const startUsable=performance.now()-start;
      const transitions=[];
      for(const step of journey.steps) {
        const at=performance.now();await page.locator(step.click).first().click();
        let feedbackMs:number|null=null;
        if(step.feedback){await page.locator(step.feedback).first().waitFor({state:'visible'});feedbackMs=performance.now()-at;}
        await usable(page,step.usable);const usableMs=performance.now()-at;
        let optionalMs:number|null=null;
        if(step.optional){await usable(page,step.optional);optionalMs=performance.now()-at;}
        transitions.push({name:step.name,feedbackMs,usableMs,optionalMs});
      }
      const metrics=await page.evaluate(()=>({...(window as unknown as {__perf:object}).__perf,resources:performance.getEntriesByType('resource').length}));
      if(block>=0)samples.push({journey:journey.name,profile,state,block,startUsable,transitions,bytes:bytes-beforeBytes,requests:requests-beforeRequests,metrics,stages:[...stages],errors:[...errors]});
     }
    } catch { if(block>=0)samples.push({journey:journey.name,profile,block,error:'journey_failed',errors}); }
    finally {await context.close();}
    mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify({browser:browser.version(),viewport:{desktop:[1440,1000],mobile:[390,844]},contract:'Real rendered-state markers; LCP from PerformanceObserver; HTTP duration is not SQL execution; start is document navigation, steps are actual in-app interactions',samples},null,2)+'\n');
    console.log(profile,block,journey.name);
   }
  }
 }
} finally {await browser.close();}
if(samples.some(s=>s.error))process.exitCode=1;

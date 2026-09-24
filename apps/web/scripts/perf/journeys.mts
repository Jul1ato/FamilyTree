/** Sequential, randomized browser measurements. No network-idle readiness. */
import { chromium, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import {resetFixtureLimits} from './reset-limits.mjs';
import {watchContinuity} from './continuity.mjs';

type Step = { name: string; click?: string; mobileClick?:string; mobileMayRestoreUsable?:boolean; waitPathChange?:boolean; index?:number; waitUrl?:string; select?:string; fill?:string; value?:string; action?:'back'|'forward'|'download'; usable: string; feedback?: string; optional?: string };
type Journey = { name: string; variant?:"before"|"after"; start: string; ready: string; returnToStart?:string; steps: Step[] };
const base = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('Benchmarks require a local app and dedicated fixture accounts');
const manifest = process.env.PERF_JOURNEYS;
if (!manifest) throw new Error('Set PERF_JOURNEYS to a reviewed journey manifest (see docs/runbooks/performance.md)');
const journeys: Journey[] = JSON.parse(readFileSync(manifest, 'utf8'));
const smoke=process.env.PERF_SMOKE==='1';
const expireSmoke=smoke && process.env.PERF_SMOKE_EXPIRE==='1';
const count = smoke?0:Number(process.env.PERF_SAMPLES ?? 30);
if (!smoke && (!Number.isInteger(count) || count < 30)) throw new Error('At least 30 measured repetitions are required');
// Reproduce a whole interrupted block without discarding the original run.
// A recovered report still requires 30 complete blocks per profile; retain both
// raw files and document the external interruption when combining them.
const selectedBlocks = process.env.PERF_BLOCKS?.split(',').map(Number);
if (selectedBlocks && (smoke || !selectedBlocks.length || selectedBlocks.some(block => !Number.isInteger(block) || block < 0 || block >= count) || new Set(selectedBlocks).size !== selectedBlocks.length)) throw new Error('PERF_BLOCKS must name distinct measured blocks within PERF_SAMPLES');
const output = process.env.PERF_OUTPUT ?? '../../docs/reports/performance/journeys.json';
const session = JSON.parse(readFileSync(new URL('./fixture-session.json', import.meta.url), 'utf8'));
if (session.cookies.some((c: {domain:string}) => !['127.0.0.1','localhost','::1'].includes(c.domain))) throw new Error('Dedicated local session required');
const browser = await chromium.launch();
const continuity = watchContinuity();
const samples: Record<string, unknown>[] = [];
const startedAt = new Date().toISOString();
const harnessCommit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const manifestSha256 = createHash('sha256').update(readFileSync(manifest)).digest('hex');
let complete = false;
let journeyFailures = 0;
let seed = 20260913;
const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32);
async function usable(page: Page, selector: string) {
  await page.locator(selector).first().waitFor({state:'visible',timeout:30000});
  // SSR controls are visible before React can handle a click. Check the
  // React 19 DOM attachment on interactive controls, then allow a paint.
  const hydrationStarted=performance.now();
  while(!await page.locator(selector).first().evaluate(element=>{const control=element.matches('button,input,select,textarea,a')?element:element.closest('button,a');return !control || Object.keys(control).some(key=>key.startsWith('__reactProps$'));})){
    if(performance.now()-hydrationStarted>30000)throw new Error('Control did not hydrate');
    await new Promise(resolve=>setTimeout(resolve,16));
  }
  if(selector.includes('img')){
    const imageStarted=performance.now();
    // Restored scroll may put the first thumbnail outside the viewport, where
    // native lazy loading correctly does not fetch it. Check the images users
    // can actually see, re-resolving the locator if a refresh replaces a node.
    while(!await page.locator(selector).evaluateAll(elements=>elements.length>0 && elements.every(element=>{
      if(!(element instanceof HTMLImageElement))return true;
      const rect=element.getBoundingClientRect();
      if(rect.width===0 || rect.height===0 || rect.bottom<=0 || rect.top>=innerHeight || rect.right<=0 || rect.left>=innerWidth)return true;
      return element.complete && element.naturalWidth>0;
    }))){
      if(performance.now()-imageStarted>30000)throw new Error('Visible image did not decode');
      await new Promise(resolve=>setTimeout(resolve,16));
    }
  }
  // One paint after the real rendered state, including hydration/primary controls.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
async function click(page:Page,selector:string,index=0){
  const target=page.locator(selector).first();
  if(!await target.isVisible() && selector.startsWith('nav a')){
    const menu=page.locator('nav button[aria-haspopup="menu"]').filter({hasText:/Beheer|Menu/}).first();if(await menu.isVisible())await menu.click();
  }
  const chosen=page.locator(selector+':visible').nth(index);
  const href=await chosen.getAttribute('href');
  await chosen.click();
  if(href?.startsWith('/')){
    const expected=new URL(href,base);
    await page.waitForURL(url=>(url.pathname===expected.pathname||url.pathname.startsWith(expected.pathname+'/'))&&(!expected.search||url.search===expected.search),{timeout:30000});
  }
}
async function openJourney(profile:'desktop'|'mobile',journey:Journey){
    const context = await browser.newContext({viewport:profile==='mobile'?{width:390,height:844}:{width:1440,height:1000},storageState:session,...(journey.variant?{extraHTTPHeaders:{"x-perf-variant":journey.variant}}:{})});
    const page=await context.newPage();page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(30000);
    const cdp=await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if(profile==='mobile') {
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1_600_000/8,uploadThroughput:750_000/8,connectionType:'cellular3g'});
    }
    await page.addInitScript(() => {
      const metrics={lcp:null as number|null,longTasks:[] as number[],interactions:[] as number[]};
      Object.assign(window,{__perf:metrics});
      document.addEventListener('click',()=>Object.assign(window,{__perfAction:performance.now()}),true);
      for(const type of ['largest-contentful-paint','longtask','event']) {
        try { new PerformanceObserver(list => {for(const e of list.getEntries()) {
          if(type==='largest-contentful-paint')metrics.lcp=e.startTime;
          if(type==='longtask')metrics.longTasks.push(e.duration);
          if(type==='event')metrics.interactions.push(e.duration);
        }}).observe({type,buffered:true,durationThreshold:16} as PerformanceObserverInit); } catch { /* browser capability is recorded */ }
      }
    });
    const errors:string[]=[];page.on('pageerror',error=>{errors.push('pageerror');console.log('PAGEERROR',profile,journey.name,error.stack??error.message);});
    const outstanding=new Set<string>();page.on('request',r=>outstanding.add(r.url()));page.on('requestfinished',r=>outstanding.delete(r.url()));page.on('requestfailed',r=>{outstanding.delete(r.url());if(smoke)console.log('REQUESTFAILED',r.url(),r.failure());});
    let bytes=0,requests=0;const stages:unknown[]=[];
    const httpErrors:Array<{path:string;status:number}>=[];
    cdp.on('Network.loadingFinished',e=>{bytes+=e.encodedDataLength;});
    page.on('request',()=>requests++);
    page.on('response',r=>{const path=new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g,':id');const timing=r.headers()['server-timing'];if(timing)stages.push({path,timing});if(r.status()>=400)httpErrors.push({path,status:r.status()});if(r.status()>=500)errors.push(`http_${r.status()}`);});
    return {context,cdp,measure:async(state:'cold'|'warm'|'within30'|'expired',block:number)=>{
      continuity.assert();
      const firstHttpError=httpErrors.length;
      const visitStartedAt=new Date().toISOString();
      try{
      const start=performance.now();const beforeBytes=bytes,beforeRequests=requests;const firstError=errors.length,firstStage=stages.length;
      if(state==='cold'||state==='warm')await page.goto(base+journey.start,{waitUntil:'domcontentloaded'});
      else if(journey.returnToStart)await click(page,journey.returnToStart);
      await usable(page,journey.ready);
      const startUsable=performance.now()-start;
      const transitions=[];
      for(const step of journey.steps) {
        if(smoke)console.log("STEP",journey.name,step.name);
        const at=performance.now();const beforeUrl=page.url();
        const download=step.action==='download'?page.waitForEvent('download'):null;
        // A retained mobile sheet can already satisfy the same readiness contract.
        // Never click a missing opener, or attribute a previous click to this step.
        let restoredUsable=false;
        if(profile==='mobile' && step.mobileMayRestoreUsable===true && step.click){
          await Promise.race([
            page.locator(step.usable).first().waitFor({state:'visible',timeout:30000}),
            page.locator((step.mobileClick??step.click)+':visible').first().waitFor({state:'visible',timeout:30000}),
          ]);
          restoredUsable=await page.locator(step.usable).first().isVisible();
        }
        const didClick=!!step.click && !restoredUsable;
        if(step.action==='back')await page.goBack();else if(step.action==='forward')await page.goForward();else if(step.fill)await page.locator(step.fill).fill(step.value!);else if(step.select)await page.locator(step.select).selectOption(step.value!);else if(didClick)await click(page,profile==='mobile'?(step.mobileClick??step.click!):step.click!,step.index);
        if(step.waitPathChange)await page.waitForURL(url=>url.href!==beforeUrl);
        if(step.waitUrl)await page.waitForURL(url=>url.search.includes(step.waitUrl!),{timeout:30000});
        let feedbackMs:number|null=null,clickToFeedbackMs:number|null=null;
        if(step.feedback&&!restoredUsable){await page.locator(step.feedback).first().waitFor({state:'visible'});feedbackMs=performance.now()-at;if(didClick)clickToFeedbackMs=await page.evaluate(()=>{const action=(window as unknown as {__perfAction?:number}).__perfAction;return action===undefined?null:performance.now()-action;});}
        await usable(page,step.usable);const usableMs=performance.now()-at;
        if(smoke&&restoredUsable)console.log("RESTORED_USABLE",journey.name,state,step.name);
        const clickToUsableMs=didClick?await page.evaluate(()=>{const action=(window as unknown as {__perfAction?:number}).__perfAction;return action===undefined?null:performance.now()-action;}):null;
        let optionalMs:number|null=null;
        if(step.optional){await usable(page,step.optional);optionalMs=performance.now()-at;}
        if(download){await download;optionalMs=performance.now()-at;}
        let refreshCompleteMs:number|null=null;
        const refreshing=page.locator('[data-perf-refreshing]').first();
        if(await refreshing.count()){await page.waitForFunction(()=>!document.querySelector('[data-perf-refreshing="true"]'));refreshCompleteMs=performance.now()-at;}
        transitions.push({name:step.name,restoredUsable,actionPerformed:!restoredUsable,feedbackMs,clickToFeedbackMs,usableMs,clickToUsableMs,refreshCompleteMs,optionalMs});
      }
      const metrics=await page.evaluate(()=>({...(window as unknown as {__perf:object}).__perf,resources:performance.getEntriesByType('resource').length}));
      if(block>=0)samples.push({journey:journey.name,variant:journey.variant,profile,state,block,visitStartedAt,visitEndedAt:new Date().toISOString(),startUsable,transitions,bytes:bytes-beforeBytes,requests:requests-beforeRequests,metrics,stages:[...stages],errors:[...errors],stageDelta:stages.slice(firstStage),errorDelta:errors.slice(firstError),httpErrorDetails:httpErrors.slice(firstHttpError)});
      }catch(error){
        journeyFailures++;
        if(block>=0)samples.push({journey:journey.name,variant:journey.variant,profile,state,block,visitStartedAt,visitEndedAt:new Date().toISOString(),error:'journey_failed',reason:String(error).split('\n')[0],failurePath:new URL(page.url()).pathname.replace(/[0-9a-f-]{36}/g,':id'),errors:[...errors],httpErrorDetails:httpErrors.slice(firstHttpError)});
        console.log('ERROR',profile,block,journey.name,state,String(error).split('\n').slice(0,7).join('\n'));
        if(smoke){console.log('PENDING', [...outstanding]);console.log('ERRORS',errors);const path=dirname(output)+'/'+journey.name+'-'+state;writeFileSync(path+'.txt',await page.locator('body').innerText());await page.screenshot({path:path+'.png',timeout:5000}).catch(()=>{});} 
      }
    }};
}
function save(){mkdirSync(dirname(output),{recursive:true});writeFileSync(output+'.partial',JSON.stringify({startedAt,savedAt:new Date().toISOString(),complete:complete&&!continuity.snapshot().interruption,continuity:continuity.snapshot(),journeyFailures,selectedBlocks:selectedBlocks??null,harnessCommit,manifestSha256,applicationCommit:process.env.PERF_APP_COMMIT??null,browser:browser.version(),viewport:{desktop:[1440,1000],mobile:[390,844]},expirationWaitMs:31000,smoke,rateLimitContract:'Disposable Redis rate-limit counters reset before each independent repetition; immutable archive caches retained; deployed limits unchanged.',contract:'Sequential actual UI transitions; fresh contexts for cold storage; real 31-second expiry with inactive pages frozen, no overlapping sweeps. Initial cold/warm visits are document navigation; within30/expired return through app links. LCP from PerformanceObserver. Transport is not SQL execution.',samples},null,2)+'\n');renameSync(output+'.partial',output);}
process.once('SIGTERM',()=>{void browser.close().finally(()=>process.exit(143));});
try{
 for(const profile of (process.env.PERF_PROFILES?.split(',')??['desktop','mobile']) as ('desktop'|'mobile')[]){
  if(!['desktop','mobile'].includes(profile))throw new Error('Unknown benchmark profile');
  seed=20260913+(profile==='mobile'?1:0);
  for(let block=-1;block<count;block++){
   const order=[...journeys];for(let i=order.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
   if(block>=0 && selectedBlocks && !selectedBlocks.includes(block))continue;
   await resetFixtureLimits();
   const opened=[];
   try{
    for(const journey of order){
     const item=await openJourney(profile,journey);opened.push(item);
     for(const state of (smoke&&!expireSmoke?['cold']:['cold','warm','within30']) as ('cold'|'warm'|'within30')[])await item.measure(state,block);
     await item.cdp.send('Page.setWebLifecycleState',{state:'frozen'});
     save();console.log(profile,block,journey.name,journey.variant??'','visits complete');
    }
    // All contexts are inactive while the clock expires naturally. One shared
    // wait avoids repeating an identical quiet period for every journey.
    if(!smoke||expireSmoke){await new Promise(resolve=>setTimeout(resolve,31000));
    for(const item of opened){await item.cdp.send('Page.setWebLifecycleState',{state:'active'});await item.measure('expired',block);await item.context.close();save();}}
   }finally{for(const item of opened)await item.context.close();}
   console.log(profile,block,'block complete');
  }
 }
 continuity.assert();
 complete = true;
}finally{await browser.close();continuity.stop();save();}
if(journeyFailures)process.exitCode=1;

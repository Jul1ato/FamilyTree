/** Two-tab release-upgrade regression using the actual cache and real IndexedDB.
 * Only a disposable local origin and synthetic payloads are used.
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type FixtureWindow = Window & {cache: typeof import('../../lib/tree/cache'); legacyDb: IDBDatabase};
const cachePath = fileURLToPath(new URL('../../lib/tree/cache.ts', import.meta.url));
const bundle = await build({stdin: {contents: `import * as cache from ${JSON.stringify(cachePath)}; window.cache = cache;`, resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'ts'}, bundle: true, write: false});
const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Cache upgrade fixture</title>'); });
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Missing local fixture address');
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const legacy = await context.newPage();
  await legacy.goto(origin);
  await legacy.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('familytree', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('trees');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        // The previous release kept this connection open without a
        // versionchange handler. Keeping the page alive reproduces that case.
        (window as FixtureWindow).legacyDb = req.result;
        resolve();
      };
    });
  });
  // Another new-version tab may already be queued behind the legacy tab.
  // Later opens can wait in the browser queue without receiving onblocked.
  const queued = await context.newPage();
  await queued.goto(origin);
  await queued.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('familytree', 2);
      req.onblocked = () => resolve();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => req.result.close();
    });
  });
  const current = await context.newPage();
  const errors: string[] = [];
  current.on('pageerror', error => errors.push(error.message));
  await current.goto(origin);
  await current.addScriptTag({content: bundle.outputFiles[0].text});
  const fallback = await current.evaluate(async () => {
    const cache = (window as FixtureWindow).cache;
    cache.authorizeTreeCache('synthetic-tree', {userId:'synthetic-owner', treeId:'synthetic-tree', accessScope:'owner:1'});
    return Promise.race([
      cache.loadTreePayload('synthetic-tree').then((value: unknown) => value === null ? 'server-fallback' : 'unexpected-cache'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 1000)),
    ]);
  });
  if (fallback !== 'server-fallback') throw new Error(`Old tab prevented server fallback: ${fallback}`);
  await legacy.close();
  const recovered = await current.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('familytree', 2);
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    const cache = (window as FixtureWindow).cache;
    await cache.saveTreePayload('synthetic-tree', {persons:[], relations:[]}, 'v2:1:1');
    const saved = await cache.loadTreePayload('synthetic-tree');
    cache.authorizeTreeCache('synthetic-tree', {userId:'different-owner', treeId:'synthetic-tree', accessScope:'owner:1'});
    const isolated = await cache.loadTreePayload('synthetic-tree');
    const future = await Promise.race([
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('familytree', 3);
        req.onblocked = () => reject(new Error('Current cache blocks a later upgrade'));
        req.onerror = () => reject(req.error);
        req.onsuccess = () => { req.result.close(); resolve('upgraded'); };
      }),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 1000)),
    ]);
    return {version:saved?.version, isolated:isolated === null, future};
  });
  if (recovered.version !== 'v2:1:1' || !recovered.isolated || recovered.future !== 'upgraded' || errors.length) {
    throw new Error(JSON.stringify({recovered, errors}));
  }
  const report = {complete:true, browser:browser.version(), fallback, ...recovered, errors};
  if (process.env.PERF_OUTPUT) writeFileSync(process.env.PERF_OUTPUT, JSON.stringify(report, null, 2)+'\n');
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

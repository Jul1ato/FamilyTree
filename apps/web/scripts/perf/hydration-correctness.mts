/** Browser regression for streamed children using the React runtime shipped by Next.
 * No application server, credentials, network requests or genealogy are needed.
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const component = fileURLToPath(new URL('../../components/nav/SessionScrollPane.tsx', import.meta.url));
const bundled = await build({
  stdin: { contents: `
    import React from 'react';
    import { hydrateRoot } from 'react-dom/client';
    import { renderToString } from 'react-dom/server.browser';
    import { SessionScrollPane } from ${JSON.stringify(component)};
    // A positive control verifies that this scheduler actually exercises the
    // host replay race, rather than passing because hydration never suspended.
    function UnprotectedPane({children}) { return React.createElement('div', null, children); }
    window.runHydrationCase = async protectedPane => {
      const Pane = protectedPane ? SessionScrollPane : UnprotectedPane;
      let finish;
      const committed = new Promise(resolve => { finish = resolve; });
      function Content() {
        React.useEffect(() => { finish(); }, []);
        return React.createElement('span', null, 'Streamed page');
      }
      const content = React.createElement(Content);
      const container = document.createElement('div');
      container.innerHTML = renderToString(React.createElement(Pane, null, content));
      document.body.append(container);
      const original = container.firstChild;
      const originalChild = original.firstChild;
      let subscriptions = 0;
      const child = {then(resolve) {
        subscriptions++;
        // Resolve only after React starts reading the streamed child. Resolving
        // by a fixed timer can miss the replay and produce a false pass.
        queueMicrotask(() => resolve(content));
      }};
      const errors = [];
      let root;
      React.startTransition(() => {
        root = hydrateRoot(container, React.createElement(Pane, null, child), {
          onRecoverableError: error => errors.push(error.message),
        });
      });
      let timeout;
      try {
        await Promise.race([committed, new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Hydration did not commit')), 10000);
        })]);
      } finally { clearTimeout(timeout); }
      const result = {errors, subscriptions, retained: container.firstChild === original,
        childRetained: original.firstChild === originalChild, text: container.textContent};
      root.unmount(); container.remove(); return result;
    };
  `, resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'tsx' },
  bundle: true, write: false, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: {
    react: require.resolve('next/dist/compiled/react'),
    'react/jsx-runtime': require.resolve('next/dist/compiled/react/jsx-runtime'),
    'react-dom/client': require.resolve('next/dist/compiled/react-dom/client'),
    'react-dom/server.browser': require.resolve('next/dist/compiled/react-dom/server.browser'),
    'react-dom': require.resolve('next/dist/compiled/react-dom'),
    scheduler: require.resolve('next/dist/compiled/scheduler'),
  },
  plugins: [{ name: 'isolated-navigation-context', setup(builder) {
    builder.onResolve({ filter: /^(next\/navigation|@\/lib\/query\/provider)$/ }, args => ({path: args.path, namespace: 'fixture'}));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({contents: `
      export const usePathname = () => '/fixture';
      export const useSearchParams = () => null;
      export const useQueryScope = () => null;
      export const sessionViewSlot = () => ({read: () => undefined, write: () => {}});
    `}));
  }}],
});
const browser = await chromium.launch();
const samples: unknown[] = [];
try {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({content: bundled.outputFiles[0].text});
  for (let block = 0; block < 30; block++) {
    for (const protectedPane of block % 2 ? [true, false] : [false, true]) {
      const result = await page.evaluate(async enabled => {
        return (window as unknown as {runHydrationCase: (value: boolean) => Promise<{
          errors: string[]; subscriptions: number; retained: boolean; childRetained: boolean; text: string;
        }>}).runHydrationCase(enabled);
      }, protectedPane);
      samples.push({block, protectedPane, ...result});
      if (!result.subscriptions || result.text !== 'Streamed page') throw new Error('Hydration case did not resolve its streamed content');
      if (protectedPane ? result.errors.length || !result.retained || !result.childRetained
        : result.retained || !result.errors.some(error => error.includes('#418'))) {
        throw new Error(`Unexpected hydration result: ${JSON.stringify({protectedPane, ...result})}`);
      }
    }
  }
  if (pageErrors.length) throw new Error(`Unexpected browser errors: ${JSON.stringify(pageErrors)}`);
  const report = {complete: true, browser: browser.version(), next: require('next/package.json').version,
    componentSha256: createHash('sha256').update(readFileSync(component)).digest('hex'),
    checks: ['30 controls reproduce host hydration replay', '30 actual scroll panes retain server container and content with no hydration errors'], samples};
  if (process.env.PERF_OUTPUT) writeFileSync(process.env.PERF_OUTPUT, JSON.stringify(report, null, 2)+'\n');
  console.log(JSON.stringify({...report, samples: report.samples.length}));
} finally { await browser.close(); }

#!/usr/bin/env node
/**
 * NoopJS reproducible benchmark harness.
 *
 * Measures what the framework actually controls:
 *  - shipped JavaScript (raw + gzip)
 *  - SSR throughput for a realistic page
 *  - compiler throughput
 *  - per-page payloads (static / resume / SPA)
 *
 * No synthetic "vs framework X" numbers: run the same harness in any repo.
 */
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = (p) => resolve(root, 'packages', p);

function gzipSize(file) {
  if (!existsSync(file)) return null;
  const buf = readFileSync(file);
  return { raw: buf.length, gzip: gzipSync(buf, { level: 9 }).length };
}

function gzipBuffer(buf) {
  return { raw: buf.length, gzip: gzipSync(buf, { level: 9 }).length };
}

function fmt(n) {
  return n == null ? '—' : n.toLocaleString('en-US');
}

const sizes = {
  'signals (runtime)': gzipSize(pkg('signals/dist/index.js')),
  'runtime (DOM bindings)': gzipSize(pkg('runtime/dist/index.js')),
  'security kernel': gzipSize(pkg('runtime/dist/security.js')),
  'client router': gzipSize(pkg('client/dist/router.js')),
  'client entry': gzipSize(pkg('client/dist/index.js')),
  'compiler (build-time only)': gzipSize(pkg('compiler/dist/index.js')),
};

// ── client bundle (minified, tree-shaken) ─────────────────
let clientBundle = null;
try {
  const pnpmStore = resolve(root, 'node_modules/.pnpm');
  const esbuildDir = readdirSync(pnpmStore).find(d => d.startsWith('esbuild@'));
  if (esbuildDir) {
    const bin = resolve(pnpmStore, esbuildDir, 'node_modules/esbuild/bin/esbuild');
    if (existsSync(bin)) {
      const out = resolve(root, 'benchmarks/out/client.js');
      const result = spawnSync(bin, [
        resolve(root, 'benchmarks/client-entry.js'),
        '--bundle', '--minify', '--format=esm', '--platform=browser',
        '--outfile=' + out, '--log-level=error',
      ], { stdio: 'inherit' });
      if (result.status === 0) clientBundle = gzipSize(out);
    }
  }
} catch {
  clientBundle = null;
}

// ── SSR throughput ────────────────────────────────────────
const { renderToString, buildPage, generatePageBootstrap } = await import(pkg('server/dist/index.js'));

function makePage(rows) {
  return function Page(_props, _id) {
    const main = document.createElement('main');
    const header = document.createElement('header');
    const h1 = document.createElement('h1');
    h1.textContent = 'NoopJS benchmark';
    header.appendChild(h1);
    main.appendChild(header);

    const ul = document.createElement('ul');
    for (let i = 0; i < rows; i++) {
      const li = document.createElement('li');
      li.className = 'row';
      const a = document.createElement('a');
      a.setAttribute('href', '/item/' + i);
      a.textContent = 'Item ' + i;
      li.appendChild(a);
      const p = document.createElement('p');
      p.textContent = 'Description for item ' + i + ' with some realistic text.';
      li.appendChild(p);
      ul.appendChild(li);
    }
    main.appendChild(ul);
    return main;
  };
}

async function timeAsync(fn, iterations) {
  // warmup
  for (let i = 0; i < Math.min(10, iterations); i++) await fn();
  const start = performance.now();
  for (let i = 0; i < iterations; i++) await fn();
  const elapsed = performance.now() - start;
  return { elapsed, perOp: elapsed / iterations, ops: (iterations / elapsed) * 1000 };
}

const ssrRows = 100;
const ssrIters = Number(process.env.NOOP_BENCH_SSR_ITERS || 200);
const ssr = await timeAsync(() => renderToString(makePage(ssrRows)), ssrIters);

// ── compiler throughput ──────────────────────────────────
const { compile } = await import(pkg('compiler/dist/index.js'));
const source = `
import { signal } from '@noopjs/signals';
export const styles = { row: { display: 'flex', padding: '8px' } };
export default function App() {
  const count = signal(0);
  return (
    <main>
      <h1>Counter</h1>
      <p className={styles.row}>{count}</p>
      <button onClick={() => count.set(count.get() + 1)}>Increment</button>
    </main>
  );
}
`;
const compileIters = Number(process.env.NOOP_BENCH_COMPILE_ITERS || 200);
const compileResult = await timeAsync(async () => { compile(source, { filename: 'bench.noop.tsx' }); }, compileIters);

// ── per-level page payloads ──────────────────────────────
function counterPage(_props, id) {
  const { signal } = globalThis.__noopSignals;
  const count = signal(0);
  const root = document.createElement('main');
  const p = document.createElement('p');
  p.textContent = '';
  const txt = document.createTextNode('');
  p.appendChild(txt);
  // Use the SSR binding helper exposed on the runtime module if available.
  if (globalThis.__noopBindText) globalThis.__noopBindText(txt, () => String(count.get()), `${id}.count`);
  else txt.nodeValue = '0';
  const button = document.createElement('button');
  button.textContent = 'Increment';
  button.setAttribute('data-noop-ev', '__h_0');
  root.append(p, button);
  return root;
}

let levelPayloads = {};
try {
  const signals = await import(pkg('signals/dist/index.js'));
  globalThis.__noopSignals = signals;
  const runtime = await import(pkg('runtime/dist/index.js'));
  globalThis.__noopBindText = runtime.bindText;

  for (const level of ['none', 'resume', 'spa']) {
    const result = await renderToString(counterPage, {}, { clientLevel: level });
    const page = buildPage(result, { clientScript: '' });
    const bootstrap = generatePageBootstrap(result.state, level);
    levelPayloads[level] = {
      html: result.html.length,
      page: gzipBuffer(Buffer.from(page)),
      bootstrap: gzipBuffer(Buffer.from(bootstrap)),
      state: gzipBuffer(Buffer.from(JSON.stringify(result.state))),
    };
  }
} catch (err) {
  levelPayloads = { error: String(err) };
}

// ── report ───────────────────────────────────────────────
const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  sizes: { ...sizes, 'client bundle (SPA)': clientBundle },
  ssr: { rows: ssrRows, iterations: ssrIters, msPerRender: +ssr.perOp.toFixed(3), rendersPerSecond: +ssr.ops.toFixed(1) },
  compile: { iterations: compileIters, msPerCompile: +compileResult.perOp.toFixed(3), compilesPerSecond: +compileResult.ops.toFixed(1) },
  payloads: Object.fromEntries(
    Object.entries(levelPayloads).map(([k, v]) => [k, v?.page ? {
      htmlBytes: v.html,
      pageGzipBytes: v.page.gzip,
      pageRawBytes: v.page.raw,
      bootstrapGzipBytes: v.bootstrap.gzip,
      stateGzipBytes: v.state.gzip,
    } : v]),
  ),
};

writeFileSync(resolve(root, 'benchmarks/results.json'), JSON.stringify(report, null, 2) + '\n');

console.log('\nNoopJS benchmark — ' + report.generatedAt);
console.log('─'.repeat(64));
console.log('Shipped JS (gzip)');
for (const [name, s] of Object.entries(report.sizes)) {
  console.log(`  ${name.padEnd(30)} ${fmt(s?.raw).padStart(8)} raw  ${fmt(s?.gzip).padStart(7)} gz`);
}
console.log('\nSSR — ' + ssrRows + ' rows');
console.log(`  ${ssr.perOp.toFixed(3)} ms/render   ·   ${ssr.ops.toFixed(0)} renders/s`);
console.log('\nCompiler');
console.log(`  ${compileResult.perOp.toFixed(3)} ms/compile   ·   ${compileResult.ops.toFixed(0)} compiles/s`);
console.log('\nPer-page payload (gzip)');
for (const [level, p] of Object.entries(report.payloads)) {
  if (p?.pageGzipBytes) console.log(`  client: ${level.padEnd(8)} html ${fmt(p.htmlBytes)} B · page ${fmt(p.pageGzipBytes)} B gz · bootstrap ${fmt(p.bootstrapGzipBytes)} B gz`);
}
console.log('\nWrote benchmarks/results.json\n');

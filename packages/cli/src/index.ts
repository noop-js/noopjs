import { createServer, build, preview } from 'vite';
import { noopVite } from '@noopjs/vite';
import { resolve } from 'path';

export type Command = 'dev' | 'build' | 'preview' | 'generate' | 'analyze' | 'check' | 'init' | 'audit';

export async function runCommand(command?: Command, args: string[] = []) {
  switch (command) {
    case 'dev': {
      await startDev();
      break;
    }
    case 'build': {
      await runBuild();
      break;
    }
    case 'preview': {
      await runPreview();
      break;
    }
    case 'generate': {
      await runGenerate(args);
      break;
    }
    case 'analyze': {
      await runAnalyze();
      break;
    }
    case 'check': {
      await runCheck();
      break;
    }
    case 'init': {
      await runInit();
      break;
    }
    case 'audit': {
      await runAudit(args);
      break;
    }
    default: {
      printHelp();
      return;
    }
  }
}

export function printHelp() {
  console.log('NoopJS — zero-runtime resumable web framework');
  console.log('');
  console.log('Usage:');
  console.log('  noopjs dev              Start development server');
  console.log('  noopjs build            Build for production');
  console.log('  noopjs preview          Preview production build');
  console.log('  noopjs generate <type>  Scaffold a component (component, page)');
  console.log('  noopjs analyze          Bundle size report');
  console.log('  noopjs check            Type-check all .noop files');
  console.log('  noopjs init             Initialize a new project');
  console.log('  noopjs audit [--json]   Audit .noop files for unsafe sinks');
  console.log('');
}

async function runGenerate(args: string[]) {
  const type = args[0] || 'component';
  const name = args[1] || 'MyComponent';

  switch (type) {
    case 'component': {
      const fs = await import('fs');
      const path = await import('path');
      const filePath = path.resolve(process.cwd(), 'src', `${name}.noop.tsx`);
      const content = `export default function ${name}(props, __noopId) {
  return <div>${name}</div>;
}
`;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content);
      console.log(`Created ${filePath}`);
      break;
    }
    case 'page': {
      const fs = await import('fs');
      const path = await import('path');
      const filePath = path.resolve(process.cwd(), 'src', 'pages', `${name}.noop.tsx`);
      const content = `export default function ${name}(props, __noopId) {
  return <div>
    <h1>${name}</h1>
    {props.children}
  </div>;
}
`;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content);
      console.log(`Created ${filePath}`);
      break;
    }
    default: {
      console.log('Unknown type. Use: component, page');
    }
  }
}

async function runAnalyze() {
  const fs = await import('fs');
  const path = await import('path');
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!fs.existsSync(distDir)) {
    console.log('No dist directory found. Run "noopjs build" first.');
    return;
  }

  console.log('Noop Bundle Analysis');
  console.log('----------------------');

  function walk(dir: string): { file: string; size: number }[] {
    const results: { file: string; size: number }[] = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...walk(full));
      } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.css'))) {
        const stat = fs.statSync(full);
        results.push({ file: full.replace(distDir, ''), size: stat.size });
      }
    }
    return results;
  }

  const files = walk(distDir);
  let totalSize = 0;

  for (const f of files.sort((a, b) => b.size - a.size)) {
    const sizeKb = (f.size / 1024).toFixed(1);
    console.log(`  ${sizeKb.padStart(7)} KB  ${f.file}`);
    totalSize += f.size;
  }

  console.log(`----------------------`);
  console.log(`  ${(totalSize / 1024).toFixed(1)} KB  total`);
}

async function runCheck() {
  const fs = await import('fs');
  const path = await import('path');
  const { compile } = await import('@noopjs/compiler');

  const srcDir = path.resolve(process.cwd(), 'src');
  if (!fs.existsSync(srcDir)) {
    console.log('No src directory found.');
    return;
  }

  const files = fs.readdirSync(srcDir).filter((f: string) => f.endsWith('.noop.tsx') || f.endsWith('.noop.ts'));
  let errors = 0;

  for (const file of files) {
    const filePath = path.join(srcDir, file);
    try {
      const source = fs.readFileSync(filePath, 'utf-8');
      compile(source, { filename: filePath });
      console.log(`  ✓ ${file}`);
    } catch (e: any) {
      console.log(`  ✗ ${file}: ${e.message}`);
      errors++;
    }
  }

  if (errors === 0) {
    console.log(`\nAll ${files.length} files OK`);
  } else {
    console.log(`\n${errors} file(s) with errors`);
  }
}

async function runInit() {
  const fs = await import('fs');
  const path = await import('path');
  const root = process.cwd();

  // Create basic project structure
  const dirs = ['src', 'public'];
  for (const d of dirs) {
    fs.mkdirSync(path.resolve(root, d), { recursive: true });
  }

  // Create package.json if it doesn't exist
  const pkgPath = path.resolve(root, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    const pkg = {
      name: 'my-noop-app',
      version: '0.1.0',
      type: 'module',
      scripts: {
        dev: 'noopjs dev',
        build: 'noopjs build',
        preview: 'noopjs preview',
      },
      dependencies: {
        '@noopjs/runtime': 'latest',
        '@noopjs/signals': 'latest',
      },
      devDependencies: {
        '@noopjs/vite': 'latest',
        vite: '^6.0.0',
      },
    };
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    console.log('Created package.json');
  }

  // Create main entry
  const mainPath = path.resolve(root, 'src', 'main.noop.tsx');
  if (!fs.existsSync(mainPath)) {
    fs.writeFileSync(mainPath, `import { signal } from '@noopjs/signals';

const count = signal(0);

export default function App(props, __noopId) {
  return <div>
    <h1>Hello Noop!</h1>
    <p>Count: {count}</p>
    <button onClick={() => count.set(count.get() + 1)}>+</button>
  </div>;
}
`);
    console.log('Created src/main.noop.tsx');
  }

  // Create index.html
  const htmlPath = path.resolve(root, 'index.html');
  if (!fs.existsSync(htmlPath)) {
    fs.writeFileSync(htmlPath, `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Noop App</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/src/main.noop.tsx"></script>
</body>
</html>
`);
    console.log('Created index.html');
  }

  // Install dependencies
  console.log('\nInstalling dependencies...');
  const { execSync } = await import('child_process');
  try {
    execSync('npm install', { cwd: root, stdio: 'inherit' });
    console.log('Dependencies installed.');
  } catch {
    console.log('Run "npm install" manually to install dependencies.');
  }

  console.log('\nProject initialized! Run: noopjs dev');
}

async function startDev() {
  const root = process.cwd();
  const fs = await import('fs');
  const path = await import('path');

  const hasEntryServer = fs.existsSync(path.resolve(root, 'src/entry-server.ts'));

  if (!hasEntryServer) {
    // Fall back to plain Vite dev server
    const server = await createServer({
      root,
      plugins: [noopVite()],
      server: { port: 3000, open: false },
    });
    await server.listen();
    server.printUrls();
    return;
  }

  // SSR dev server (matches blog/counter example pattern)
  const vite = await createServer({
    root,
    plugins: [noopVite({ ssr: true })],
    server: { middlewareMode: true },
    appType: 'custom',
    ssr: {
      external: ['@noopjs/runtime', '@noopjs/signals'],
      noExternal: ['@noopjs/server'],
    },
  });

  const template = fs.readFileSync(path.resolve(root, 'index.html'), 'utf-8');

  // Load @noopjs/server through Vite's SSR loader (not native import) so
  // extensionless relative imports in its dist resolve correctly
  const serverMod = await vite.ssrLoadModule('@noopjs/server');
  const generatePageBootstrap = serverMod.generatePageBootstrap;
  const extractPrefetchLinks = serverMod.extractPrefetchLinks;

  const http = await import('http');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const pathname = url.pathname;

    vite.middlewares.handle(req, res, async () => {
      try {
        const mod = await vite.ssrLoadModule('/src/entry-server.ts');
        const renderFn = mod.render || mod.default;
        if (typeof renderFn !== 'function') {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('entry-server.ts must export a render function');
          return;
        }
        const routeName = pathname === '/' ? 'index' : pathname.replace(/^\//, '');
        const result = await renderFn(routeName);

        const clientLevel: string = result.clientLevel || 'spa';
        const safeJson = JSON.stringify(result.state)
          .replace(/</g, '\\u003C')
          .replace(/>/g, '\\u003E')
          .replace(/-->/g, '--\\>');
        const stateScript = clientLevel !== 'none'
          ? `<script id="__NOOP_STATE__" type="application/json">${safeJson}</script>`
          : '';
        const bootstrap = generatePageBootstrap(result.state, clientLevel as any);
        const clientScript = (clientLevel === 'spa' || clientLevel === 'full')
          ? '<script type="module" src="/src/main.ts"></script>' : '';
        const prefetchLinks = extractPrefetchLinks(result.html)
          .map((href: string) => `<link rel="prefetch" href="${href}">`)
          .join('\n    ');

        const html = template
          .replace('<!--ssr-content-->', result.html)
          .replace('</head>', prefetchLinks ? `  ${prefetchLinks}\n  </head>` : '</head>')
          .replace('<!--client-script-->', stateScript + '\n' + bootstrap + '\n' + clientScript);

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(html);
      } catch (err: any) {
        console.error('SSR error:', err);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(err?.message || String(err));
      }
    });
  });

  const PORT = parseInt(process.env.PORT || '3000', 10);
  server.listen(PORT, () => {
    console.log('Noop Dev Server at http://localhost:' + PORT);
  });
}

async function runBuild() {
  const root = process.cwd();

  await build({
    root,
    plugins: [noopVite()],
  });

  // Also run SSR build if src/entry-server.ts exists
  try {
    const fs = await import('fs');
    if (fs.existsSync(resolve(root, 'src/entry-server.ts'))) {
      await build({
        root,
        plugins: [noopVite({ ssr: true })],
        build: {
          ssr: resolve(root, 'src/entry-server.ts'),
          outDir: resolve(root, 'dist/server'),
        },
      });
    }
  } catch (e: any) {
    console.error('[Noop] SSR build failed:', e?.message || e);
    if (e?.stack) console.error(e.stack);
  }

  console.log('Build complete. Output in ./dist');
}

async function runPreview() {
  const root = process.cwd();

  const server = await preview({
    root,
    plugins: [noopVite()],
  });

  server.printUrls();
}


// ── Security audit ─────────────────────────────────────────
interface AuditFinding {
  severity: 'high' | 'medium' | 'info';
  file: string;
  line: number;
  rule: string;
  message: string;
}

const AUDIT_RULES: { rule: string; severity: AuditFinding['severity']; re: RegExp; message: string }[] = [
  { rule: 'no-raw-html', severity: 'high', re: /dangerouslySetInnerHTML/g, message: 'Raw HTML sink; only enable allowUnsafeHTML for server-authored content.' },
  { rule: 'no-inner-html', severity: 'high', re: /\b(?:innerHTML|outerHTML)\s*=/g, message: 'Direct HTML assignment bypasses NoopJS escaping. Use JSX/children.' },
  { rule: 'no-document-write', severity: 'high', re: /document\.write(?:ln)?\s*\(/g, message: 'document.write parses attacker-controlled markup.' },
  { rule: 'no-eval', severity: 'high', re: /\beval\s*\(|new\s+Function\s*\(/g, message: 'Dynamic code execution is incompatible with a strict CSP.' },
  { rule: 'no-inline-handler', severity: 'high', re: /setAttribute\s*\(\s*['"`]on/gi, message: 'Inline event-handler attribute; use an onEvent={function} prop.' },
  { rule: 'no-javascript-url', severity: 'high', re: /['"`]javascript:[^'"`]*['"`]/gi, message: 'javascript: URL literal.' },
  { rule: 'no-unsafe-spread', severity: 'info', re: /\{\.\.\.[A-Za-z_$][\w$]*\}/g, message: 'Spread props are applied through applyProps(); event handlers from data are ignored.' },
];

async function runAudit(args: string[]): Promise<void> {
  const fs = await import('fs');
  const path = await import('path');
  const root = process.cwd();
  const json = args.includes('--json');
  const findings: AuditFinding[] = [];
  let scanned = 0;

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.noop\.(tsx|ts)$/.test(entry.name)) {
        scanned++;
        const source = fs.readFileSync(full, 'utf8');
        const lines = source.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const trusted = /@noop-trusted-html/.test(lines[i]) || /@noop-trusted-html/.test(lines[i - 1] || '');
          for (const rule of AUDIT_RULES) {
            if (trusted && (rule.rule === 'no-raw-html' || rule.rule === 'no-javascript-url')) continue;
            rule.re.lastIndex = 0;
            if (rule.re.test(lines[i])) {
              findings.push({
                severity: rule.severity,
                file: path.relative(root, full),
                line: i + 1,
                rule: rule.rule,
                message: rule.message,
              });
            }
          }
        }
      }
    }
  };

  walk(root);

  if (json) {
    console.log(JSON.stringify({ scanned, findings }, null, 2));
  } else {
    console.log(`\nNoopJS security audit — ${scanned} file${scanned === 1 ? '' : 's'} scanned\n`);
    if (findings.length === 0) {
      console.log('  ✓ No unsafe sinks found.\n');
    } else {
      for (const finding of findings) {
        const mark = finding.severity === 'high' ? '✗' : finding.severity === 'medium' ? '!' : 'i';
        console.log(`  ${mark} ${finding.file}:${finding.line}  [${finding.rule}]`);
        console.log(`    ${finding.message}`);
      }
      const high = findings.filter(f => f.severity === 'high').length;
      console.log(`\n  ${high} high-severity finding${high === 1 ? '' : 's'}.\n`);
    }
  }

  if (findings.some(f => f.severity === 'high')) {
    process.exitCode = 1;
  }
}

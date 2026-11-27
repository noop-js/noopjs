<p align="center">
  <img src="noopjs_hero.png" alt="NoopJS" width="600" />
</p>

<h1 align="center">The open-source framework built to be XSS-free by design.</h1>

<p align="center">
  Not by sanitizing strings. By making data structurally unable to become executable markup.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-3.0.1-blue" alt="Version 3.0.1" />
  <img src="https://img.shields.io/badge/XSS--free-by_design-brightgreen" alt="XSS-free by design" />
  <img src="https://img.shields.io/badge/static_JS-0_KB-brightgreen" alt="0 KB static JS" />
  <img src="https://img.shields.io/badge/resume_page-1.3_KB_gz-brightgreen" alt="1.3 KB gzip resume page" />
  <img src="https://img.shields.io/badge/SPA_runtime-5.7_KB_gz-blue" alt="5.7 KB gzip SPA runtime" />
  <img src="https://img.shields.io/badge/SSR-3%2C000%2B_renders%2Fs-blue" alt="3,000+ SSR renders/s" />
  <img src="https://img.shields.io/badge/tests-272_unit_%2B_24_e2e-brightgreen" alt="272 unit + 24 e2e tests" />
  <img src="https://img.shields.io/badge/license-ISC-blue" alt="ISC License" />
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#the-xss-free-contract">Security</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="SECURITY.md">Threat Model</a> ·
  <a href="examples/blog">Examples</a> ·
  <a href="docs/index.html">Docs</a>
</p>

```
    ╔══════════════════════════════════════════════════════════════════╗
    ║  .noop.tsx  ──►  Compiler  ──►  Vanilla JS                       ║
    ║                    │                                             ║
    ║                    ├── SSR:  HTML + Provenance Tree       ║
    ║                    │         │                                   ║
    ║                    │         ▼                                   ║
    ║                    │    Client Runtime  ◄── 0–5.7 KB             ║
    ║                    │    (No hydration — just resume)             ║
    ║                    │                                             ║
    ║                    ├── Security Kernel: validated sinks          ║
    ║                    │   + per-render provenance tokens             ║
    ║                    │                                             ║
    ║                    └── Atomic CSS  +  Tailwind v4                ║
    ║                        (Zero runtime CSS-in-JS)                  ║
    ╚══════════════════════════════════════════════════════════════════╝
```

---

## Why NoopJS

**AI writes code now.** Frameworks built on hooks, rules, and runtime contracts
were designed for humans. NoopJS components are plain functions that compile
away. No `useMemo`, no dependency arrays, no rules of hooks.

**Performance is a feature.** Core Web Vitals are SEO signals. A NoopJS page
ships **0 KB of framework JavaScript** when it is static, **~1.3 KB gzipped**
for a fully interactive resumable page, and a **5.7 KB gzipped shared runtime**
for SPA navigation. There is no hydration pass: the server sends HTML plus an
provenance-verified render tree, and the client re-attaches signals without
re-running a single component.

**XSS is an architecture problem, not a library problem.** Every other
framework hands you `innerHTML`, a template escape, and a README warning.
NoopJS owns the whole pipeline — compiler, SSR renderer, resumption protocol,
router — so it can guarantee that **data never becomes executable markup**.
That is what "XSS-free by design" means here. See
[the contract](#the-xss-free-contract) and the full
[threat model](SECURITY.md).

---

## Prior art: what is actually new here

A November 2026 search changes the honest version of the claim. “First and
only” does **not** survive contact with prior art:

| Area | Closest prior art | What NoopJS adds |
|---|---|---|
| Build-time raw-sink gating | [Google’s internal high-assurance framework](https://bughunters.google.com/blog/secure-by-design-googles-blueprint-for-a-high-assurance-web-framework) (compile-time JS/TS conformance, `SafeHtml` types), [Vercel conformance `NO_DANGEROUS_HTML`](https://vercel.com/docs/conformance/rules/no_dangerous_html), Proa | Ships it **on by default** in the compiler; raw HTML is a compile error unless the build and the render both opt in |
| Server-authored provenance manifest | [Ogygia](https://ogygia.puruvj.dev/docs/regions/regions) HMAC-signed island capabilities; [Accountable JS Code Delivery](https://www.ndss-symposium.org/wp-content/uploads/2023/02/ndss2023_f96_paper.pdf) signed per-URL manifests; Astro AEAD island props | Verifies the **whole SSR page tree** — tag, attribute names, exact sensitive values, raw-text digests — not just islands or props |
| Fail-closed navigation | [Marko patch protocol](https://markojs.com/docs/explanation/patch-protocol) (build mismatch → full load), [Turbo](https://turbo.hotwired.dev/handbook/drive) (asset signature mismatch), Astro (missing router marker), Gina/PulsePoint | Hard-loads on **provenance failure**: forged/replayed token, wrong tag, unauthorized attribute, altered value or raw-text digest |
| Nonce CSP + Trusted Types | [Angular](https://angular.dev/best-practices/security) ships Trusted Types policies and nonce support; SvelteKit/Next.js nonce helpers | Ships strict policy generation, nonce placement and TT policies together in the server helpers; still app-enabled |
| “XSS-free by design” claim | Google’s internal framework claims near-elimination of XSS across hundreds of apps — but it is **internal and not open source**. [Qwik](https://github.com/QwikDev/qwik/security/advisories/GHSA-2rwj-7xq8-4gx4) and [Marko](https://github.com/marko-js/marko/security/advisories/GHSA-x9fj-57fh-c8wq) both shipped XSS/mXSS advisories | An **open-source** framework making the claim with a build-time contract, an app-level verifier, and a published threat model |

Two more boundaries matter. Ogygia’s HMAC covers **islands and batched hole
fetches**, not the whole page swap. [Encited](https://encited.com/docs/configuration/verifying-response-signatures)
(a commercial product) signs the full rendered HTML **server-side**; it is not
an open-source framework and does not do client-side provenance verification.
No third-party open-source JS framework was found that verifies a whole-page
render manifest on navigation.

The defensible narrow claim is:

> **NoopJS is the first open-source framework we can find that verifies the
> entire SSR page tree against a server-authored manifest and fails closed on
> provenance mismatch, with raw HTML gated at build time.**

That is narrower than “first and only”, and it is the version this project can
defend in public. If you know of another framework with the same whole-page
guarantees, open an issue — we will cite it and correct the claim.

Google proved the model internally: framework-level controls can make XSS rare
enough to measure per year instead of per app. NoopJS’s bet is that the
open-source ecosystem deserves the same contract — with a whole-page manifest,
no vendor lock-in, and an implementation small enough to audit.

> **Release note:** `@noopjs/client@2.0.0` is already published on npm and is
> affected by the old verifier (see [SECURITY.md](SECURITY.md)). The security
> work changes compile-time and navigation behavior, so this branch is
> **3.0.0**, not a second 2.0.0. Deprecate 2.0.0 on release.

---

## What's in the Box

```bash
npm install @noopjs/vite        # or scaffold: npm create noopjs
```

| What you get | Why it matters |
|---|---|
| **Compiler** | JSX → vanilla DOM. No framework code ships. Raw HTML is a compile-time error unless explicitly enabled. |
| **Security kernel** | One auditable module owns every DOM sink: attribute grammar, URL schemes, style sanitization, safe prop application. |
| **Provenance-verified render tree** | Every element carries an unguessable per-render token. SPA navigation mounts only server-authored nodes, and fails closed otherwise. |
| **Signals** | TC39-standard `signal`, `computed`, `effect`, `batch`. |
| **Atomic CSS** | Style objects → hashed utility classes. Zero runtime CSS-in-JS. |
| **SSR engine** | Render to HTML, serialize state, resume on client. True resumability, with per-render async isolation for concurrent renders. |
| **Client runtime** | 0 KB static, ~1.3 KB gzip resume page, 5.7 KB gzip shared SPA runtime. Re-attaches signals without re-running components. |
| **SPA router** | Intercepts `<a>` clicks. View Transitions API. Native `<link rel="prefetch">`. Provenance-checked page swaps. |
| **CSP + Trusted Types** | Per-response nonce, `object-src 'none'`, `require-trusted-types-for 'script'`. The verifier is the only HTML policy. |
| **Event delegation** | Single global listener. Handlers stay lazy. |
| **Tailwind v4** | First-class token resolver. `token.spacing[6]` → `p-6`. |
| **Custom Elements** | Export native Web Components via `@noopjs customElement`. |
| **Form helpers** | `useField()`, `<Form>`, validation — property-assigned, not `setAttribute`. |
| **Streaming SSR** | `renderToStream()` emits content-first HTML with chunked encoding. |
| **`noopjs audit`** | Scans `.noop` files for raw HTML, `innerHTML`, `eval`, inline handlers and `javascript:` URLs. |
| **DevTools** | Runtime bridge instruments every `signal()`/`effect()`. Floating panel (Cmd+Shift+N). |
| **CLI** | `dev`, `build`, `generate`, `analyze`, `check`, `audit`, `init`. |

---

## Quick Start

```bash
npm create noopjs               # any tool: pnpm create, yarn create, bun create
# Pick a template: counter, blog, or empty
```

Or add to any existing Vite project:

```bash
npm install @noopjs/vite
```

```ts
// vite.config.ts
import { noopVite } from '@noopjs/vite';
export default defineConfig({ plugins: [noopVite()] });
```

```tsx
// src/counter.noop.tsx
import { signal } from '@noopjs/signals';

export const styles = {
  count: { fontSize: '24px', fontWeight: 'bold' },
  button: { padding: '8px 16px', cursor: 'pointer' },
};

export default function Counter() {
  const count = signal(0);
  return (
    <div>
      <p className={styles.count}>{count}</p>
      <button className={styles.button} onClick={() => count.set(count.get() + 1)}>
        Increment
      </button>
    </div>
  );
}
```

```ts
// src/main.ts
import Counter from './counter.noop';
document.getElementById('root')!.appendChild(Counter());
```

```bash
npx vite              # dev server
npx @noopjs/cli build      # production build
npx @noopjs/cli audit      # security audit
```

---

## The XSS-Free Contract

NoopJS makes one structural guarantee:

> **Data can become text or a validated attribute value. It can never become
> executable markup — unless a build explicitly opts into a trusted raw region.**

The guarantee is enforced at five layers:

1. **Compile time.** Inline event-handler strings throw. `javascript:` URL
   literals throw. `dangerouslySetInnerHTML` throws unless
   `allowUnsafeHTML: true` is set in the build. Props spreads compile through
   `applyProps`, never through a raw `setAttribute` loop.
2. **Render time.** Text is escaped; attributes are escaped; comments cannot
   close early. Event-handler attributes are never emitted. URL values are
   scheme-checked. `target="_blank"` gets `noopener noreferrer`.
3. **Serialization.** State lives in a `type="application/json"` script with
   `<` and `>` escaped. It is never interpolated into JavaScript.
4. **Navigation.** Every element carries a random per-render token. The
   manifest binds its tag, attribute names, security-sensitive values and
   raw-text digests. The client parses in an inert document, verifies the
   canonical page shape, removes anything unproven, restores exact values, and
   **fails closed** to a full page load. Pages with raw HTML or handlers are
   always loaded as full documents — state never carries executable code.
5. **Browser.** A strict CSP with a per-response nonce and Trusted Types makes
   the NoopJS verifier the only route HTML can take into the live DOM.

```ts
// The one escape hatch — build-time and server-render-time, explicit:
noopVite({ allowUnsafeHTML: true })
renderToString(Page, {}, { allowUnsafeHTML: true })
```

Do not cache or statically pre-render token-bearing pages across users; the
manifest and CSP nonce are per-render capabilities.

```bash
npx @noopjs/cli audit          # find unsafe sinks before they ship
```

The full threat model — including what NoopJS does *not* protect against — is
in [SECURITY.md](SECURITY.md).

---

## Development

```bash
pnpm install --frozen-lockfile
pnpm run build     # packages are consumed from dist/
pnpm test          # runs build first via pretest
pnpm run test:e2e
```

> The `noopjs` binary is provided by `@noopjs/cli`. Without a local install, use
> `npx @noopjs/cli build`; `npx noopjs` only works after installing the CLI.

---

## Benchmarks

Measured on a 100-row SSR page with Node 22 (Apple Silicon), reproducible with
`npm run bench`. Results are written to
[`benchmarks/results.json`](benchmarks/results.json).

| Metric | Result |
|---|---|
| SSR throughput (100 rows) | **~3,000 renders/s** · 0.33 ms/render |
| Compiler throughput | **~3,200 compiles/s** · ~0.32 ms/compile |
| Static page JS | **0 KB** |
| Resumable counter page | **1.3 KB gzip** (826 B bootstrap) |
| Shared SPA client runtime | **5.7 KB gzip** minified |
| Signals | **1.3 KB gzip** |
| Security kernel | **~5.3 KB gzip** (tree-shaken into the client subset) |

No synthetic comparisons are baked in. Run the harness in your own environment.

---

## Core Concepts

### Signals

Fine-grained reactivity following the TC39 proposal.

```ts
import { signal, computed, effect, batch } from '@noopjs/signals';

const count = signal(0);
const doubled = computed(() => count.get() * 2);

effect(() => console.log(count.get()));

batch(() => {
  count.set(1);
  count.set(2);
}); // effect runs once
```

### Compilation

The compiler transforms `.noop.tsx` into vanilla JavaScript at build time.

```tsx
// You write:
export default function Greeting(props: { name: string }) {
  return <div>Hello, {props.name}!</div>;
}
```

```js
// The compiler generates (simplified):
export default function Greeting(props) {
  const el = document.createElement('div');
  const txt = document.createTextNode('Hello, ' + props.name);
  el.appendChild(txt);
  return el;
}
```

No JSX at runtime. No framework imports. No VDOM. Just DOM — and a validated
sink whenever an attribute or prop is involved.

### Client Capability Levels

A `// client:` directive at the top of a `.noop.tsx` file selects how much JS
ships to the browser:

| Level | Payload | Use it for | Limits |
|---|---|---|---|
| `none` | 0 KB | Static content (about, 404, docs) | No interactivity |
| `resume` | ~1.3 KB page gzip | Forms, toggles, counters | Fixed DOM structure; bindings re-attach without re-running the component |
| `spa` | ~1.3 KB page + 5.7 KB cached runtime | Dynamic lists, search, async data | Shared router; components re-run on signal changes |
| `full` | Same as `spa` | Everything | Reserved for fully client-rendered pages |

```
         SSR                               Client
  ┌─────────────────┐              ┌──────────────────┐
  │                 │              │                  │
  │  signal(0)      │  ──state──►  │  signal(0)       │
  │  effect → DOM   │              │  effect → same   │
  │                 │   ◄─lazy──   │  DOM (no re-run) │
  │  handler click  │              │                  │
  └─────────────────┘              └──────────────────┘
```

### Resumability, Not Hydration

Hydration re-runs a component on the client and diffs its output against the
server HTML — duplicate work, duplicate data, duplicate bundle. Resumption
serializes the reactive graph and re-attaches it without executing component
code. The provenance-verified render tree is what makes that safe: the client can
prove an element came from the server before it binds to it.

### CSS

**NoopCSS** — static style objects extract to atomic CSS classes at build time:

```tsx
export const styles = {
  card: { padding: '16px', borderRadius: '8px', display: 'flex', gap: '12px' },
};
// className={styles.card} → className="_a3f8b2 _c9e12a _e7d4b1"
```

**Tailwind v4** — first-class integration via token resolvers:

```tsx
import { token } from '@noopjs/runtime';

<div style={{ padding: token.spacing[6], color: token.color.blue[500] }}>
```

Resolves to `p-6`, `text-blue-500` at compile time. Both systems coexist:

```html
<div class="p-6 _a3f8b2">Tailwind + NoopCSS</div>
```

### Forms

```tsx
import { Form, useField } from '@noopjs/forms';

const query = useField('', {
  validate: (v) => (v.length > 0 ? null : 'Enter a query'),
});

<Form onSubmit={doSearch}>
  <input {...query.props} placeholder="Search..." />
  {query.error.get() && <span>{query.error.get()}</span>}
</Form>
```

`useField` assigns properties, not attributes, and its props flow through the
safe prop path.

---

## Packages

| Package | Version | Description |
|---|---|---|
| `@noopjs/signals` | 3.0.1 | TC39 Signals — `signal`, `computed`, `effect`, `batch`, `untrack`, `readonly` |
| `@noopjs/runtime` | 3.0.1 | Browser runtime + security kernel (`@noopjs/runtime/security`) |
| `@noopjs/compiler` | 3.0.1 | Compiles `.noop.tsx` to vanilla JS. Security checks built in. |
| `@noopjs/server` | 3.0.1 | SSR engine, provenance-verified render tree, CSP helpers, adapters |
| `@noopjs/client` | 3.0.1 | Resumer, SPA router, provenance verifier, Trusted Types integration |
| `@noopjs/vite` | 3.0.1 | Vite plugin — compile, CSS extraction, HMR, handler splitting |
| `@noopjs/css` | 3.0.1 | Atomic CSS extractor |
| `@noopjs/forms` | 3.0.1 | Signal-backed form helpers |
| `@noopjs/devtools` | 3.0.1 | Signal/effect instrumentation panel |
| `@noopjs/eslint-plugin` | 3.0.1 | Rules for module-level signals, dynamic resume DOM, keys, raw HTML |
| `@noopjs/cli` | 3.0.1 | `dev`, `build`, `generate`, `analyze`, `check`, `audit`, `init` |
| `create-noopjs` | 3.0.1 | `npm create noopjs` project scaffolding |

---

## Examples

```bash
cd examples/counter       # Minimal interactive component
npm run dev

cd examples/blog          # Full SSR blog with Tailwind
npm run ssr               # → http://localhost:3000
```

The blog example demonstrates SSR + Tailwind v4 + NoopCSS + SPA navigation +
lazy handler loading. The Hacker News example demonstrates text-only rendering
of untrusted third-party content.

---

## Roadmap

### Layer 1 — Foundation ✅
- Signals (TC39 proposal)
- Compiler (JSX → DOM)
- NoopCSS + Tailwind v4
- SSR + resumability
- SPA router
- Custom Elements
- HMR / CLI

### Layer 2 — Production ✅
- DevTools, streaming SSR, form helpers, ESLint plugin
- **Provenance-verified render tree (v3.0)**
- **CSP nonce + Trusted Types (v3.0)**
- **`noopjs audit` + compile-time sink checks (v3.0)**
- **Reproducible benchmark harness (v3.0)**

### Layer 3 — Ecosystem
- Design-system libraries
- Image optimization
- i18n / l10n primitives
- Performance budgets in CI
- Noop Cloud (edge SSR)
- AI scaffolding
- Component marketplace

---

## Contributing

NoopJS is open-source. Contributions of all kinds are welcome — code, docs, bug
reports, ideas, and adversarial security tests.

- [Open an issue](https://github.com/noop-js/noopjs/issues)
- Submit a PR
- Improve the documentation in `docs/`
- Build example projects
- Try to break the [security contract](SECURITY.md)

---

## Maintainers

**Mohammed Boukaba** — Creator and lead developer.

NoopJS is built on a simple philosophy: the web doesn't need another framework.
It needs one that gets out of the way — and that treats your users' data as data.

---

<p align="center">
  <strong>0 KB static · 1.3 KB resume · 5.7 KB SPA · ~3,000+ SSR renders/s</strong><br>
  <em>v3.0.1 — XSS-free by design</em>
</p>

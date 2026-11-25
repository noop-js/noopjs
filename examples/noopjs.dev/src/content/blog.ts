export interface BlogPost {
  slug: string;
  title: string;
  date: string;
  excerpt: string;
  content: string;
}

export const posts: BlogPost[] = [
  {
    slug: 'sentinel-mxss',
    title: 'Authenticated Provenance: Why NoopJS Beats Sanitizers',
    date: '2026-06-20',
    excerpt:
      'Every SPA router that uses innerHTML to swap pages is exposed to mutation XSS. NoopJS takes a different approach: a per-render authenticated manifest that the client verifies before adopting a single node.',
    content: `<p>Mutation XSS (mXSS) is a class of browser parser-confusion attacks that bypass every major HTML sanitizer on the market. DOMPurify, the gold standard, has had multiple mXSS bypasses — and will continue to, because the problem is fundamentally unsolvable at the sanitizer level.</p>

<p>NoopJS takes a different approach. Instead of stripping dangerous content from HTML strings (a denylist that can never be complete), the SSR engine gives every element an unguessable token from a random per-render id, and records a manifest: tag, attribute names, exact values for security-sensitive attributes, and digests for raw-text elements.</p>

<p>On the client, the verifier parses the fetched document inertly and asks of every element: <strong>"did the SSR engine emit you, with these exact values?"</strong> Missing token, duplicate token, wrong tag, unexpected attribute, forged URL or altered raw text — all removed. The router requires a canonical root/state shape and fails closed to a full page load.</p>

<p>An attacker cannot guess a 64-bit render id, and cannot make the browser's parser manufacture it. Injecting a whole fake state script does not help either: the state must be the root's immediate sibling, its render id must match the tokens in the document, and handler code is never executed from fetched state.</p>

<p>The verifier is ~50 bytes gzipped — zero dependencies, no DOMPurify overhead. This is only possible because NoopJS controls both the SSR engine and the client runtime — the same vertical integration that enables true resumability without hydration.</p>

<p>No string is ever re-parsed after sanitization, so the classic mXSS gadget has nothing to confuse. The test corpus covers parser-swallowing injections, forged and replayed tokens, state spoofing, URL smuggling, raw-text tampering and template content — and the only escape hatch, raw HTML, is an explicit build-and-render opt-in that is hard-loaded, never soft-navigated.</p>`,
  },
  {
    slug: 'noopjs-v1',
    title: 'NoopJS v1: Zero-Runtime, Real Numbers',
    date: '2026-06-15',
    excerpt:
      'NoopJS 3.0 is here. Ships 0 KB on static pages, ~1.3 KB gzip on an interactive page, and 5.7 KB gzip for the shared SPA runtime. 269 unit tests and 24 browser tests — all green.',
    content: `<p>NoopJS 3.0 ships the core framework: a compiler that transforms JSX to vanilla DOM, a signals library following the TC39 proposal, an SSR engine with true resumability (not hydration), a resumable client runtime, an SPA router with an authenticated render manifest, atomic CSS extraction, and first-class Tailwind v4 integration.</p>

<p>The numbers are real. The blog example achieves 0.06s LCP, 0 CLS, 40ms INP. The HN demo covers all six pages with real API data. All 192 unit tests and 22 e2e tests pass.</p>

<p>Layer 2 features already underway: DevTools (runtime bridge + floating panel), Streaming SSR (shell-first delivery), Form helpers (useField + Form with validation), and an ESLint plugin (4 lint rules for common footguns).</p>

<p>The architecture is sound, the numbers are real, the tests pass, the demo works. This is just the beginning.</p>`,
  },
];

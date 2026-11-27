# NoopJS Security Model

**Status:** NoopJS 3.0.2 · Last reviewed: 2026-11-25

## Known affected versions

`@noopjs/client` **2.0.0** (published 2026-07-29) and all 1.x releases predate
the provenance-verified render tree. Their verifier uses sequential `data-n` ids and
checks attribute names only, so a copied/guessed sentinel plus a forged URL can
survive a page swap. Do not rely on their “mXSS-immune” claim for untrusted
content. Upgrade to **3.0.0**; the 2.0.0 package should be deprecated.

## Prior art and the scope of the claim

XSS-freedom is not a new goal. Google’s internal
[high-assurance web framework](https://bughunters.google.com/blog/secure-by-design-googles-blueprint-for-a-high-assurance-web-framework)
claims near-elimination of XSS using compile-time conformance, safe HTML types,
Trusted Types and strict CSP — but it is internal and not open source.
[Ogygia](https://ogygia.puruvj.dev/docs/regions/regions) signs per-island
capabilities; [Marko](https://markojs.com/docs/explanation/patch-protocol) and
[Turbo](https://turbo.hotwired.dev/handbook/drive) fall back to full loads on
build/asset mismatches. NoopJS does not claim to be the first project to pursue
these ideas.

The narrower claim this project can defend is: **an open-source framework that
verifies the whole SSR page tree against a server-authored manifest (not just
islands) and fails closed on provenance mismatch, with raw HTML gated at build
time.** “First and only” is
not part of the security contract.

NoopJS is built around one rule:

> **Data can become text or a validated attribute value. It can never become
> executable markup — unless a build explicitly opts into a trusted raw region.**

This is not a sanitizer layered on top of a template engine. The compiler, the
SSR renderer, the resumption protocol, and the SPA router share a single
security kernel (`@noopjs/runtime/security`) that owns every DOM sink the
framework can reach.

---

## The six invariants

### 1. Data → text is inert

Dynamic text is written with `Text.nodeValue`. The SSR shim escapes `&`, `<`
and `>` for text nodes and `&`, `<`, `>`, `"` for attributes. A user value can
render every character it contains and still cannot open a tag.

### 2. Data → attributes is validated

* Attribute *names* must match `^[a-zA-Z_:][a-zA-Z0-9_:.-]*$`.
* Inline event-handler attributes are never emitted. `onclick="…"` is a compile
  error; `onClick={fn}` compiles to an event listener; a function arriving
  through `{...props}` is attached with `addEventListener`; a *string* arriving
  as an `on*` key is ignored.
* URL attributes (`href`, `src`, `action`, `formaction`, `poster`, `xlink:href`,
  …) accept only relative URLs and the `http`, `https`, `mailto`, `tel`, `sms`
  schemes. Whitespace/control-character smuggling (`java\tscript:`) is
  normalized before the scheme check. `data:` is accepted only for base64
  raster images in image positions (never SVG, never `href`).
* `srcset` candidates are validated individually.
* `style` values containing `expression(`, `javascript:`, `behavior:` or
  `-moz-binding` are rejected.
* `srcdoc`, `innerHTML`, `outerHTML` and similar names are forbidden.
* `target="_blank"` automatically gains `rel="noopener noreferrer"`.

### 3. Raw HTML is a build-time opt-in

`dangerouslySetInnerHTML` throws at compile time unless the build sets
`allowUnsafeHTML: true`, and the server must also pass
`allowUnsafeHTML: true` to `renderToString`/`renderToStream` (or the adapter).
When enabled, the element is marked `data-noop-raw`.

Pages containing a raw region are **never soft-navigated**: the router falls
back to a full page load. The verifier does not trust a raw subtree on a page
swap. If you put user data in a raw region, you own the sanitization on the
initial render too.

Direct `innerHTML`/`outerHTML` assignment in user code is outside the
framework's pipeline. Run `noopjs audit` to find it, and use a strict CSP +
Trusted Types to make it fail in the browser.

### 4. Server state is not executable

The serialized state is embedded in
`<script id="__NOOP_STATE__" type="application/json">` with `<`, `>` and `-->`
escaped as JSON escapes. It is data, not script. Signal values, bindings,
handler metadata and the render manifest are all read as JSON.

### 5. SPA navigation is provenance-checked and fails closed

Every SSR render generates a random 64-bit render id. Every element is emitted
with `data-n="<renderId>-<index>"`. The manifest records, per token:

* the tag name,
* the allowed attribute names,
* the exact value of every security-sensitive attribute (`href`, `style`,
  `id`, `name`, `target`, `rel`, `nonce`, meta refresh fields, …),
* a 64-bit digest for raw-text elements (`style`, `script`, `textarea`, …).

During navigation the client:

1. parses the fetched HTML in an inert `DOMParser` document,
2. rejects the page if the manifest is absent, empty, or not version 2,
3. removes every element without a valid, single-use token,
4. removes every attribute the server did not emit,
5. **restores** sensitive values from the manifest (so a forged
   `href="javascript:…"` cannot survive even on a copied token),
6. digest-checks raw-text content,
7. re-checks URL schemes at the sink,
8. only then imports the verified nodes into the live document.

Before any of that, the router requires the canonical page shape: a
body-level `#root`/`main`, a single `script#__NOOP_STATE__[type=application/json]`
that is the root's immediate next element sibling, and provenance tokens only
inside the root. State is bound to the render id found in the document, so a
parser-swallowed document or an injected state element is rejected.

Handler code is **never executed from fetched state**. A target page with
interactive handlers is loaded as a full document, where the nonce-carrying
bootstrap attaches them through the normal build-time path.

If any step fails, NoopJS falls back to a full page load. It never mounts
partially trusted content.

This closes the class of mutation-XSS attacks that bypass denylist sanitizers:
there is no "sanitize this string" step to confuse. The browser parses once, in
an inert document, and only server-authored nodes are adopted.

### 6. The browser enforces the same rules

`createPage(..., { csp: true })` and the Node/Express adapters emit the
policy as a real response header. `buildPage` can emit a `<meta>` policy, but
`frame-ancestors` is ignored in meta; prefer `createPage`/`securityHeaders`.

```
script-src 'self' 'nonce-…' 'strict-dynamic'
object-src 'none'; base-uri 'none'; frame-ancestors 'none'
require-trusted-types-for 'script'
trusted-types noopjs#navigation noopjs#script
```

The only inline scripts carry a per-response nonce. Under Trusted Types,
app code cannot assign a string to an HTML sink; NoopJS's two policies are the
only route, and both lead through the verifier.

---

## What is prevented

| Attack class | Control |
|---|---|
| Reflected/stored XSS via text interpolation | Escape at render; `nodeValue` |
| XSS via dynamic attributes | Name grammar, no event attributes, URL scheme allowlist |
| Spread-prop XSS (`{...userData}`) | `applyProps` ignores `on*` strings, validates names/values, own keys only |
| Mutation XSS / parser confusion on page swaps | Inert parse + single-use provenance tokens + exact sensitive values |
| DOM clobbering (`id`/`name`) | Sensitive values restored from the manifest |
| Tabnabbing | `rel=noopener noreferrer` |
| Script injection through serialized state | JSON script with `<`/`>` escaped |
| Script execution from fetched pages | CSP nonce + Trusted Types + inert parsing |
| CSS injection via raw-text elements | Digest-bound `<style>`/`<script>`/`<textarea>` content |

## What is *not* prevented

No framework can prevent these, and NoopJS does not pretend to:

* **Raw HTML you declare trusted.** `allowUnsafeHTML` moves the responsibility
  to your code. Sanitize user data before it reaches that region.
* **Direct DOM APIs in your application code** (`el.innerHTML = …`,
  `document.write`, `eval`). Run `noopjs audit`; use CSP + Trusted Types.
* **A malicious dependency** running with your origin's privileges.
* **A compromised server or TLS termination.** If the attacker controls the
  whole response, they control the app. Likewise, unescaped markup from a
  server-side template outside NoopJS is outside the renderer's guarantee.
* **Cached or statically pre-rendered token-bearing pages.** Provenance tokens
  and CSP nonces are per-render capabilities. Do not share one rendered
  document (CDN cache, `cacheRender`, SSG/ISR) across users. Cache data, not
  token-bearing HTML.
* **CSP is opt-in.** Without `createPage`/`securityHeaders` (or equivalent
  headers), an injected inline handler that somehow reached the DOM may run.
  The framework's own sinks never create one, but raw app code can.
* **CSP defaults are pragmatic, not minimal.** `img-src` allows `https:` and
  `style-src` allows inline styles. Tighten these for apps where image-based
  data exfiltration or CSS injection is in scope.
* **Browser bugs** in the HTML parser or CSP implementation.
* **Business-logic attacks** (CSRF, authorization, etc.). NoopJS does not
  replace server-side authorization; pair it with SameSite cookies and CSRF
  tokens for state-changing requests.

SSR renders run inside a per-render `AsyncLocalStorage` context. The global
`document` is a stable proxy that resolves to the current render's server DOM,
so concurrent async/Suspense renders cannot leak signals, manifests or nodes
into each other. There is no process-wide render lock.

---

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability. Email the
maintainer with:

* a minimal reproduction (HTML + state or a `.noop.tsx` file),
* the browser/Node version,
* the expected vs. observed behavior.

We aim to acknowledge within 72 hours. A fix and advisory will be coordinated
before disclosure.

## Verifying the claims

```bash
npm test                 # 275 unit tests, including the payload corpus
npm run test:e2e         # 24 browser tests
npm run bench            # reproducible payload/throughput numbers
node packages/cli/bin/noopjs.mjs audit   # scan your app for unsafe sinks
```

The security tests cover: script/URL scheme smuggling, event-handler
attributes, spread-prop prototype pollution, forged and replayed tokens, tag
substitution, empty-manifest bypass, sensitive-value forgery, raw-text digest
tampering, template content, state-script breakout, and CSP/TT output.

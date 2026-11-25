import { createHash } from 'node:crypto';
import { renderToString, prefetchLinkTags, generatePageBootstrap, type ClientLevel } from './render.js';
import type { IncomingMessage, ServerResponse } from 'http';

export interface NoopRequest {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface NoopResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface PageSecurityOptions {
  /** Emit a CSP and a per-response script nonce. Default: false (opt-in). */
  csp?: boolean;
  /** Require Trusted Types and allow only NoopJS's two policies. Default: same as csp. */
  trustedTypes?: boolean;
  /** Override the generated CSP. `{nonce}` is replaced with the response nonce. */
  cspPolicy?: string;
  /** Client entry script. Set to '' for no module script. */
  clientScript?: string;
  /** Enable trusted raw HTML for this render. Off by default. */
  allowUnsafeHTML?: boolean;
  /** Extra headers merged into the response. */
  headers?: Record<string, string>;
}

export interface BuildPageOptions extends PageSecurityOptions {
  nonce?: string;
}

export function createNonce(): string {
  const cryptoObj = (globalThis as any).crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('[Noop] Secure randomness is unavailable; cannot create a CSP nonce');
  }
  const bytes = new Uint8Array(16);
  cryptoObj.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
}

/**
 * A strict, modern CSP for NoopJS pages. Inline handlers are never used:
 * the only inline scripts are the SSR bootstrap and the resumption script,
 * both carrying a per-response nonce. Trusted Types makes the NoopJS
 * verifier the *only* way HTML enters the live DOM.
 */
function assertNonce(nonce: string): string {
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9+/]{16,64}=*$/.test(nonce)) {
    throw new Error('[Noop] Invalid CSP nonce');
  }
  return nonce;
}

export function buildCsp(nonce: string, options: { trustedTypes?: boolean } = {}): string {
  if (nonce) assertNonce(nonce);
  const parts = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    // NoopCSS emits classes; inline style attributes are still supported.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (options.trustedTypes) {
    parts.push("require-trusted-types-for 'script'");
    parts.push('trusted-types noopjs#navigation noopjs#script');
  }
  return parts.join('; ');
}

function defaultClientScript(clientLevel: ClientLevel): string {
  if (clientLevel === 'none' || clientLevel === 'resume') return '';
  return '\n  <script type="module" src="/src/main.ts"></script>';
}

function serializeState(state: any): string {
  return JSON.stringify(state)
    .replace(/</g, '\\u003C')
    .replace(/>/g, '\\u003E')
    .replace(/-->/g, '--\\>');
}

function metaCsp(policy: string): string {
  return `\n  <meta http-equiv="Content-Security-Policy" content="${policy.replace(/"/g, '&quot;')}">`;
}

export function buildPage(
  result: { html: string; state: any; clientLevel: ClientLevel },
  options: BuildPageOptions = {},
): string {
  const nonce = options.nonce || (options.csp ? createNonce() : '');
  if (nonce) assertNonce(nonce);
  const stateJson = serializeState(result.state);
  const prefetchTags = prefetchLinkTags(result.html);
  const bootstrap = generatePageBootstrap(result.state, result.clientLevel, { nonce });
  const clientScript = options.clientScript ?? defaultClientScript(result.clientLevel);
  const nonceAttr = nonce ? ` nonce="${nonce}"` : '';
  const cspMeta = options.csp
    ? metaCsp(options.cspPolicy?.replace(/\{nonce\}/g, nonce) || buildCsp(nonce, { trustedTypes: options.trustedTypes }))
    : '';
  const nonceOnClient = clientScript.includes('<script') && nonce
    ? clientScript.replace('<script', `<script nonce="${nonce}"`)
    : clientScript;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="strict-origin-when-cross-origin">${cspMeta}${prefetchTags}
</head>
<body>
  <div id="root">${result.html}</div>
  <script id="__NOOP_STATE__" type="application/json"${nonceAttr}>${stateJson}</script>${bootstrap}${nonceOnClient}
</body>
</html>`;
}

/**
 * Build a page and its response headers with one shared CSP nonce. This is the
 * recommended entry point for custom servers.
 */
export function createPage(
  result: { html: string; state: any; clientLevel: ClientLevel },
  options: PageSecurityOptions = {},
): { html: string; headers: Record<string, string>; nonce: string } {
  const nonce = options.csp ? createNonce() : '';
  return {
    nonce,
    html: buildPage(result, { ...options, nonce }),
    headers: securityHeaders({ ...options, nonce }),
  };
}

/** Headers for the page built by `buildPage` with the same options. */
export function securityHeaders(options: PageSecurityOptions & { nonce?: string } = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...options.headers,
  };
  if (options.csp) {
    const nonce = options.nonce || '';
    if (nonce) assertNonce(nonce);
    headers['Content-Security-Policy'] = options.cspPolicy?.replace(/\{nonce\}/g, nonce)
      || buildCsp(nonce, { trustedTypes: options.trustedTypes });
  }
  return headers;
}

/** Create a Node.js http server handler */
export function createNodeHandler(
  componentFn: (...args: any[]) => any,
  options: PageSecurityOptions = {},
) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const result = await renderToString(componentFn, {}, { allowUnsafeHTML: options.allowUnsafeHTML === true });
      const nonce = options.csp ? createNonce() : '';
      const html = buildPage(result, { ...options, nonce });
      const etag = '"' + createHash('sha256').update(html).digest('base64url').slice(0, 24) + '"';

      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag, ...securityHeaders({ ...options, nonce }) });
        res.end();
        return;
      }

      res.writeHead(200, {
        ...securityHeaders({ ...options, nonce }),
        ETag: etag,
        'Cache-Control': options.csp ? 'no-store' : 'public, max-age=0, must-revalidate',
      });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<h1>Internal Server Error</h1>');
    }
  };
}

/** Create an Express-compatible middleware */
export function createExpressMiddleware(
  componentFn: (...args: any[]) => any,
  options: PageSecurityOptions = {},
) {
  return async (req: any, res: any, next: any) => {
    try {
      const result = await renderToString(componentFn, {}, { allowUnsafeHTML: options.allowUnsafeHTML === true });
      const nonce = options.csp ? createNonce() : '';
      const html = buildPage(result, { ...options, nonce });
      for (const [name, value] of Object.entries(securityHeaders({ ...options, nonce }))) {
        res.setHeader(name, value);
      }
      res.type('html').send(html);
    } catch (err) {
      next(err);
    }
  };
}

import { signal, effect } from '@noopjs/signals';
import {
  RAW_TEXT_TAGS,
  SECURITY_VERSION,
  URL_ATTRIBUTES,
  hashString,
  BOOLEAN_ATTRIBUTES,
  isManifestEntry,
  isSafeAttributeName,
  isSafeAttributeValue,
  isSafeURL,
  isValueSensitive,
  safeSetAttribute,
  securityWarn,
  setBooleanAttribute,
} from '@noopjs/runtime/security';
import type { SerializedState, NodeManifestEntry, BindingDescriptor } from './state';

let signalRegistry = new Map<string, ReturnType<typeof signal>>();
let effectDisposers: (() => void)[] = [];
let routerStarted = false;
let navigationInProgress = false;
let navToken: object | null = null;
let scrollPositions = new Map<string, number>();

const NODE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{16}-\d+$/;

/** Raised when a document cannot be proven to originate from the SSR renderer. */
export class ProvenanceError extends Error {
  constructor(message: string) {
    super(`[Noop:security] ${message}`);
    this.name = 'ProvenanceError';
  }
}

export function initFromState(state: SerializedState): void {
  disposeAll();
  signalRegistry = new Map();

  const signals = state && typeof state.signals === 'object' && state.signals ? state.signals : {};
  for (const [path, value] of Object.entries(signals)) {
    signalRegistry.set(path, signal(value));
  }

  const g = globalThis as any;
  if (state.contextValues) {
    if (!g.__noopContextStack) g.__noopContextStack = new Map();
    for (const [key, value] of Object.entries(state.contextValues)) {
      g.__noopContextStack.set(key, [value]);
    }
  }

  const bindings = Array.isArray(state.bindings) ? state.bindings : [];
  for (const binding of bindings) {
    attachBinding(binding);
  }
}

function attachBinding(binding: BindingDescriptor): void {
  if (!binding || typeof binding !== 'object') return;
  if (typeof binding.signalRef !== 'string') return;
  const sig = signalRegistry.get(binding.signalRef);
  if (!sig) {
    console.warn(`[Noop] Signal not found: ${binding.signalRef}`);
    return;
  }

  let node: Node | null = null;
  if (binding.type === 'text' && binding.parentNodeId !== undefined) {
    if (!NODE_ID.test(binding.parentNodeId)) return;
    const parent = document.querySelector(`[data-noop-node="${binding.parentNodeId}"]`);
    if (parent && binding.childIndex !== undefined && binding.childIndex >= 0) {
      const candidate = parent.childNodes[binding.childIndex] ?? null;
      if (candidate && candidate.nodeType === 8) {
        // Comment anchor: the text node follows it (or must be created).
        let text = candidate.nextSibling;
        if (!text || text.nodeType !== 3) {
          text = document.createTextNode('');
          parent.insertBefore(text, candidate.nextSibling);
        }
        node = text;
      } else if (candidate && candidate.nodeType === 3) {
        node = candidate;
      } else {
        // Legacy SSR output without an anchor, or a dropped empty node.
        const text = document.createTextNode('');
        parent.insertBefore(text, parent.childNodes[binding.childIndex] ?? null);
        node = text;
      }
    }
  } else if (binding.type === 'attribute') {
    if (!NODE_ID.test(binding.nodeId)) return;
    node = document.querySelector(`[data-noop-node="${binding.nodeId}"]`);
  }
  if (!node) {
    console.warn(`[Noop] Node not found: ${binding.nodeId}`);
    return;
  }

  if (binding.type === 'text') {
    const disposer = effect(() => {
      (node as Text).nodeValue = String(sig.get());
    });
    effectDisposers.push(disposer);
  } else if (binding.type === 'attribute' && binding.attributeName) {
    const name = binding.attributeName;
    if (!isSafeAttributeName(name)) {
      securityWarn(`Refusing state-supplied attribute "${name}"`);
      return;
    }
    const disposer = effect(() => {
      const val = sig.get();
      if (BOOLEAN_ATTRIBUTES.has(name.toLowerCase())) {
        setBooleanAttribute(node, name, val);
      } else if (name === 'value' && 'value' in (node as any)) {
        (node as any).value = val === null || val === undefined ? '' : String(val);
      } else if (name === 'class' || name === 'className') {
        (node as Element).className = val === null || val === undefined ? '' : String(val);
      } else {
        safeSetAttribute(node, name, val);
      }
    });
    effectDisposers.push(disposer);
  }
}

function disposeAll(): void {
  for (const dispose of effectDisposers) dispose();
  effectDisposers = [];
}

function saveScrollPosition(): void {
  scrollPositions.set(window.location.pathname, window.scrollY);
}

function restoreScrollPosition(path: string): void {
  const y = scrollPositions.get(path);
  if (y !== undefined) {
    requestAnimationFrame(() => window.scrollTo(0, y));
  } else {
    window.scrollTo(0, 0);
  }
}

function findAnchor(el: HTMLElement | null): HTMLAnchorElement | null {
  while (el) {
    if (el.tagName === 'A') return el as HTMLAnchorElement;
    el = el.parentElement;
  }
  return null;
}

function isRoutableAnchor(link: HTMLAnchorElement, event: MouseEvent): boolean {
  if (event.defaultPrevented) return false;
  if (event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (link.hasAttribute('download')) return false;
  const target = link.getAttribute('target');
  if (target && target.toLowerCase() !== '_self') return false;
  const rel = (link.getAttribute('rel') || '').toLowerCase();
  if (rel.split(/\s+/).includes('external')) return false;
  if (link.hasAttribute('data-noop-native')) return false;
  const href = link.getAttribute('href');
  if (!href || href.startsWith('#')) return false;
  try {
    const url = new URL(href, window.location.origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.origin !== window.location.origin) return false;
  } catch {
    return false;
  }
  return true;
}

export function startRouter(): void {
  if (routerStarted) return;
  routerStarted = true;

  document.addEventListener('click', (event: MouseEvent) => {
    const link = findAnchor(event.target as HTMLElement | null);
    if (!link || !isRoutableAnchor(link, event)) return;
    event.preventDefault();
    saveScrollPosition();
    navigate(link.getAttribute('href')!).catch(console.error);
  });
}

const ttPolicies = new Map<string, any>();

function getTTFactory(): any {
  const tt = (globalThis as any).trustedTypes;
  return tt && typeof tt.createPolicy === 'function' ? tt : null;
}

function getTTPolicy(name: string, factories: Record<string, (value: string) => string>): any {
  if (ttPolicies.has(name)) return ttPolicies.get(name);
  const tt = getTTFactory();
  if (!tt) return null;
  try {
    const policy = tt.createPolicy(name, factories);
    ttPolicies.set(name, policy);
    return policy;
  } catch {
    // A CSP `trusted-types` allowlist that excludes us means we must not
    // parse or execute the fetched document. Fail closed.
    return null;
  }
}

function parseHTML(html: string): Document {
  let input: any = html;
  if (getTTFactory()) {
    const policy = getTTPolicy('noopjs#navigation', {
      createHTML: (value: string) => value,
    });
    if (!policy) throw new ProvenanceError('Trusted Types policy "noopjs#navigation" is not allowed');
    input = policy.createHTML(html);
  }
  return new DOMParser().parseFromString(input, 'text/html');
}

function readState(doc: Document): SerializedState {
  const candidates = Array.from(doc.querySelectorAll('script#__NOOP_STATE__'));
  const scripts = candidates.filter(el => (el.getAttribute('type') || '').toLowerCase() === 'application/json');
  if (scripts.length !== 1) {
    throw new ProvenanceError('Expected exactly one JSON state script');
  }
  let parsed: any;
  try {
    parsed = JSON.parse(scripts[0].textContent || '{}');
  } catch {
    throw new ProvenanceError('Serialized state is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new ProvenanceError('Serialized state is not an object');
  return parsed as SerializedState;
}

function assertProvenanceState(state: SerializedState, doc: Document): Record<string, NodeManifestEntry> {
  if (state.manifestVersion !== SECURITY_VERSION) {
    throw new ProvenanceError(`Unsupported manifest version ${String(state.manifestVersion)}`);
  }
  if (typeof state.renderId !== 'string' || !/^[a-f0-9]{16}$/.test(state.renderId)) {
    throw new ProvenanceError('Missing or malformed render id');
  }
  const manifest = state.nodeManifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new ProvenanceError('Missing render manifest');
  }

  // Bind the serialized state to the tokens actually present in the document
  // (including <template> content, which querySelectorAll does not traverse).
  // A parser-swallowing injection that hides the real tokens must not turn the
  // check into a no-op: require exactly one render id and at least one token.
  const tokenIds = new Set<string>();
  const allElements: Element[] = [];
  if (doc.documentElement) collectElements(doc.documentElement, allElements);
  for (const el of allElements) {
    if (!el.hasAttribute('data-n')) continue;
    const value = el.getAttribute('data-n') || '';
    const match = /^([a-f0-9]{16})-\d+$/.exec(value);
    if (match) tokenIds.add(match[1]);
  }
  if (tokenIds.size !== 1) {
    throw new ProvenanceError(
      tokenIds.size === 0
        ? 'Document contains no provenance tokens'
        : 'Document mixes multiple render ids',
    );
  }
  if (!tokenIds.has(state.renderId)) {
    throw new ProvenanceError('Serialized state does not match the document render id');
  }
  for (const token of Object.keys(manifest)) {
    if (!token.startsWith(state.renderId + '-')) {
      throw new ProvenanceError('Manifest contains a token outside the render namespace');
    }
  }
  return manifest;
}

function collectElements(parent: ParentNode, out: Element[]): void {
  if ((parent as Node).nodeType === 1) {
    const rootEl = parent as Element;
    out.push(rootEl);
    const template = rootEl as HTMLTemplateElement;
    if (rootEl.tagName === 'TEMPLATE' && template.content) {
      collectElements(template.content, out);
    }
  }
  const walker = document.createTreeWalker(parent, NodeFilter.SHOW_ELEMENT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const el = node as Element;
    out.push(el);
    const template = el as HTMLTemplateElement;
    if (el.tagName === 'TEMPLATE' && template.content) {
      collectElements(template.content, out);
    }
  }
}

/**
 * Walk a parsed (inert) subtree and keep only nodes that are provably the
 * output of the SSR renderer. Anything else is removed. Throws rather than
 * returning partially-trusted content.
 *
 * This is a provenance check, not a sanitizer:
 *  - tokens are unguessable per-render capabilities;
 *  - tokens are single-use;
 *  - tag names must match;
 *  - attribute names must be on the server's allowlist;
 *  - security-sensitive attribute values are restored from the manifest;
 *  - raw-text element content is digest-checked.
 */
export function verifyAndClean(root: ParentNode, manifest: Record<string, NodeManifestEntry>): number {
  const entries = Object.keys(manifest || {});
  const elements: Element[] = [];
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 1) collectElements(child as Element, elements);
  }

  if (entries.length === 0) {
    throw new ProvenanceError('Refusing to mount content without a render manifest');
  }

  const seen = new Set<string>();
  const remove: Element[] = [];
  let verified = 0;

  for (const el of elements) {
    const token = el.getAttribute('data-n');
    if (!token || !TOKEN.test(token)) {
      remove.push(el);
      continue;
    }
    const entry = manifest[token];
    if (!isManifestEntry(entry) || entry.tag !== el.tagName.toLowerCase()) {
      remove.push(el);
      continue;
    }
    if (seen.has(token)) {
      remove.push(el);
      continue;
    }
    seen.add(token);

    const allowed = new Set<string>();
    for (const name of entry.attrs) {
      if (typeof name === 'string') allowed.add(name.toLowerCase());
    }
    const values = entry.vals && typeof entry.vals === 'object' ? entry.vals : null;

    for (const name of el.getAttributeNames()) {
      if (name === 'data-n') continue;
      const lower = name.toLowerCase();
      if (!isSafeAttributeName(name, { framework: true }) || !allowed.has(lower)) {
        el.removeAttribute(name);
        continue;
      }
      const hasExact = values !== null && Object.prototype.hasOwnProperty.call(values, name);
      if (hasExact) continue;
      // The manifest allowlist is not a substitute for the sink policy: the
      // parsed value still has to pass the grammar/scheme checks.
      if (isValueSensitive(entry.tag, lower) || !isSafeAttributeValue(entry.tag, lower, el.getAttribute(name))) {
        el.removeAttribute(name);
      }
    }

    if (values) {
      for (const [name, value] of Object.entries(values)) {
        if (typeof value !== 'string') continue;
        if (!allowed.has(name.toLowerCase())) {
          el.removeAttribute(name);
          continue;
        }
        if (!isSafeAttributeName(name) || !isSafeAttributeValue(entry.tag, name, value)) {
          // A server-authored value that fails the sink policy must not leave
          // the parsed (potentially attacker-chosen) value in place.
          el.removeAttribute(name);
          continue;
        }
        el.setAttribute(name, value);
      }
    }

    // Defence in depth: even an authenticated value is re-checked at the sink.
    for (const name of el.getAttributeNames()) {
      const lower = name.toLowerCase();
      if (URL_ATTRIBUTES.has(lower) && !isSafeURL(el.getAttribute(name), { attribute: lower })) {
        el.removeAttribute(name);
      }
    }

    if (RAW_TEXT_TAGS.has(entry.tag)) {
      if (typeof entry.text !== 'string' || entry.text !== hashString(el.textContent || '')) {
        remove.push(el);
        continue;
      }
    }

    verified++;
  }

  for (const el of remove) {
    if (el.parentNode) el.parentNode.removeChild(el);
    else el.remove();
  }

  if (verified === 0) {
    throw new ProvenanceError('No element passed provenance verification');
  }
  return verified;
}

function performDOMSwap(source: ParentNode, manifest: Record<string, NodeManifestEntry>, alreadyVerified = false): void {
  if (!alreadyVerified) verifyAndClean(source, manifest);

  const root = document.getElementById('root') || document.querySelector('main');
  if (!root) throw new ProvenanceError('No swap root found');

  const fragment = document.createDocumentFragment();
  for (const child of Array.from(source.childNodes)) {
    fragment.appendChild(document.importNode(child, true));
  }
  root.replaceChildren(fragment);
}

export async function navigate(href: string, options?: { replace?: boolean }): Promise<void> {
  if (navigationInProgress) return;
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const token = {};
  navToken = token;
  navigationInProgress = true;
  try {
    const response = await fetch(url.pathname + url.search, {
      credentials: 'same-origin',
      headers: { Accept: 'text/html' },
      redirect: 'error',
    });
    if (!response.ok) {
      window.location.href = href;
      return;
    }
    if (response.url && new URL(response.url).origin !== window.location.origin) {
      throw new ProvenanceError('Fetched document crossed origins');
    }
    const html = await response.text();
    const doc = parseHTML(html);
    const state = readState(doc);
    if (state.hasRawHtml) {
      // Raw HTML is an explicit trust boundary and is never smuggled through
      // the soft-navigation verifier. Load the page as a full document.
      window.location.href = href;
      return;
    }
    const manifest = assertProvenanceState(state, doc);

    const sourceRoot = doc.getElementById('root') || doc.querySelector('main');
    if (!sourceRoot || sourceRoot.parentElement !== doc.body) {
      throw new ProvenanceError('Fetched document has no body-level root container');
    }

    // The state script must be the root's immediate next element sibling. A
    // parser-swallowing injection or an extra element in between is rejected.
    const stateEl = doc.querySelector('script#__NOOP_STATE__');
    if (!stateEl || stateEl.parentElement !== doc.body || stateEl.previousElementSibling !== sourceRoot) {
      throw new ProvenanceError('Serialized state is not adjacent to the root container');
    }
    for (const tokenEl of Array.from(doc.querySelectorAll('[data-n]'))) {
      if (!sourceRoot.contains(tokenEl)) {
        throw new ProvenanceError('Provenance token found outside the root container');
      }
    }

    // Prove the document *before* changing history or touching the live DOM.
    verifyAndClean(sourceRoot, manifest);

    // Handler code never executes from fetched state. A page with interactive
    // bindings is loaded as a full document so its nonce-carrying bootstrap
    // attaches handlers through the normal (build-time) path.
    if (Object.keys(state.handlers || {}).length > 0) {
      window.location.href = href;
      return;
    }

    if (!options?.replace) {
      saveScrollPosition();
      window.history.pushState({}, '', href);
    }

    await applyNavigation(sourceRoot, state, manifest, options, token, href);
  } catch (error) {
    if (error instanceof ProvenanceError) {
      securityWarn('Client navigation refused; falling back to a full page load.', error.message);
    } else {
      securityWarn('Client navigation failed; falling back to a full page load.', error);
    }
    try {
      window.location.href = href;
    } catch {
      /* ignore */
    }
  } finally {
    navigationInProgress = false;
  }
}

async function applyNavigation(
  sourceRoot: ParentNode,
  state: SerializedState,
  manifest: Record<string, NodeManifestEntry>,
  options: { replace?: boolean } | undefined,
  token: object,
  href: string,
): Promise<void> {
  if (token !== navToken) return;

  const swap = () => performDOMSwap(sourceRoot, manifest, true);
  if (document.startViewTransition && !options?.replace) {
    await document.startViewTransition(async () => {
      swap();
    }).finished;
  } else {
    swap();
  }

  if (token !== navToken) return;

  initFromState(state);
  restoreScrollPosition(href);
}

window.addEventListener('popstate', () => {
  if (!routerStarted) return;
  navToken = null;
  navigationInProgress = false;
  navigate(window.location.pathname + window.location.search, { replace: true });
});

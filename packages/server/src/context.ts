import { ServerDocument, ServerElement, ServerTextNode } from './dom.js';
import { SECURITY_VERSION, isValueSensitive } from '@noopjs/runtime/security';

export interface BindingRecord {
  nodeId: string;
  type: 'text' | 'attribute';
  attributeName?: string;
  signalRef: string;
  /** For text bindings: the parent element's nodeId, used to locate the text node */
  parentNodeId?: string;
  /** For text bindings: the child index within the parent */
  childIndex?: number;
  /** For text bindings with mixed static+dynamic content: text parts array for full-text reconstruction.
   *  Set during SSR when parent has multiple child nodes (e.g. "Count: {0}"). */
  textParts?: string[];
}

export interface HandlerRecord {
  eventType: string;
  componentId: string;
  handlerIndex: number;
}

export interface NodeManifestEntry {
  tag: string;
  attrs: string[];
  /** Exact server-emitted values for security-sensitive attributes. */
  vals?: Record<string, string>;
  /** Content digest for raw-text elements. */
  text?: string;
}

export type ClientLevel = 'none' | 'resume' | 'spa' | 'full';

export interface SerializedState {
  signals: Record<string, any>;
  bindings: BindingRecord[];
  handlers: Record<string, HandlerRecord>;
  handlerSources?: Record<string, string>;
  rootId: string;
  contextValues?: Record<string, any>;
  nodeManifest?: Record<string, NodeManifestEntry>;
  /** True when the page contains an opted-in raw HTML region. */
  hasRawHtml?: boolean;
  /** Per-render, unguessable provenance namespace. */
  renderId?: string;
  /** Manifest contract version. Absent/1 means legacy and is refused. */
  manifestVersion?: number;
  clientLevel?: ClientLevel;
}

export interface SuspensePending {
  promise: Promise<any>;
  placeholder: any;
}

export interface SSRContext {
  document: ServerDocument;
  signalValues: Map<string, any>;
  signalPaths: Map<any, string>;
  bindings: BindingRecord[];
  handlers: Record<string, HandlerRecord>;
  handlerSources: Record<string, string>;
  handlerIndexCounter: number;
  nodeIdCounter: number;
  rootComponentId: string;
  contextValues: Map<string, any>;
  pendingSuspense: SuspensePending[];
  nodeManifest: Map<string, NodeManifestEntry>;
  sentinelIdCounter: number;
  renderId: string;
  allowUnsafeHTML: boolean;
  rawHtml: boolean;
  renderedComponentIds: Set<string>;
}

let activeContext: SSRContext | null = null;
let originalDocument: any = null;

export function getActiveContext(): SSRContext | null {
  return activeContext;
}

export function isSSR(): boolean {
  return activeContext !== null;
}

export function createSSRContext(rootComponentId: string, allowUnsafeHTML: boolean = false): SSRContext {
  const doc = new ServerDocument();
  const nodeManifest = new Map<string, NodeManifestEntry>();
  const renderId = createRenderId();
  let sentinelIdCounter = 0;
  let activeCtx: SSRContext;
  doc._sentinelHost = {
    allocateSentinelId(tag: string): string {
      // The random prefix is the capability: an injected element cannot know
      // it before the response is assembled, so it cannot forge a token.
      const token = `${renderId}-${sentinelIdCounter++}`;
      nodeManifest.set(token, { tag: tag.toLowerCase(), attrs: [] });
      return token;
    },
    recordNodeAttribute(token: string, tag: string, attr: string, value: string): void {
      const entry = nodeManifest.get(token);
      if (!entry) return;
      const name = attr === 'className' ? 'class' : attr;
      if (name === 'data-n') return;
      if (!entry.attrs.includes(name)) entry.attrs.push(name);
      if (isValueSensitive(tag, name)) {
        if (!entry.vals) entry.vals = {};
        entry.vals[name] = value;
      }
    },
    recordNodeText(token: string, digest: string): void {
      const entry = nodeManifest.get(token);
      if (entry) entry.text = digest;
    },
    markRawHtml(): void {
      activeCtx.rawHtml = true;
    },
  };
  const ctx: SSRContext = {
    document: doc,
    signalValues: new Map(),
    signalPaths: new Map(),
    bindings: [],
    handlers: {},
    handlerSources: {},
    handlerIndexCounter: 0,
    nodeIdCounter: 0,
    rootComponentId,
    contextValues: new Map(),
    pendingSuspense: [],
    nodeManifest,
    sentinelIdCounter,
    renderId,
    allowUnsafeHTML,
    rawHtml: false,
    renderedComponentIds: new Set<string>(),
  };
  activeCtx = ctx;
  return ctx;
}

export function enterSSR(ctx: SSRContext): void {
  activeContext = ctx;
  (globalThis as any).__NOOP_SSR = true;
  (globalThis as any).__NOOP_SSR_CONTEXT = ctx;
  (globalThis as any).__NOOP_ALLOW_UNSAFE_HTML = ctx.allowUnsafeHTML === true;
  originalDocument = (globalThis as any).document;
  (globalThis as any).document = ctx.document;
  // Define Element/Node globals for runtime code that uses instanceof checks, e.g.
  // __noopReconcile calls "node instanceof Element" to set data-noop-key.
  if (typeof globalThis.Element === 'undefined') {
    (globalThis as any).Element = ServerElement;
  }
  if (typeof globalThis.Node === 'undefined') {
    (globalThis as any).Node = class Node {};
  }
}

export function exitSSR(): void {
  activeContext = null;
  (globalThis as any).__NOOP_SSR = false;
  delete (globalThis as any).__NOOP_SSR_CONTEXT;
  delete (globalThis as any).__NOOP_ALLOW_UNSAFE_HTML;
  if (originalDocument) {
    (globalThis as any).document = originalDocument;
    originalDocument = null;
  } else {
    delete (globalThis as any).document;
  }
}

export function getPerformanceMetrics(): Record<string, number> {
  const perf = typeof performance !== 'undefined' ? performance : null;
  if (!perf) return {};

  const metrics: Record<string, number> = {};
  const measures = perf.getEntriesByType('measure');
  for (const m of measures) {
    if (m.name.startsWith('noop:')) {
      metrics[m.name] = m.duration;
    }
  }
  perf.clearMarks('noop:ssr:');
  perf.clearMeasures('noop:ssr:');
  return metrics;
}

export function getNodeId(node: ServerElement | ServerTextNode): string {
  const ctx = activeContext;
  if (!ctx) return '';
  if ((node as any)._noopNodeId) return (node as any)._noopNodeId;
  const id = 'n' + (ctx.nodeIdCounter++);
  (node as any)._noopNodeId = id;
  return id;
}

export function recordBinding(binding: BindingRecord): void {
  const ctx = activeContext;
  if (!ctx) return;
  ctx.bindings.push(binding);
}

export function recordHandler(id: string, record: HandlerRecord): void {
  const ctx = activeContext;
  if (!ctx) return;
  ctx.handlers[id] = record;
}

export function setSignalPath(signal: any, path: string): void {
  const ctx = activeContext;
  if (!ctx) return;
  ctx.signalPaths.set(signal, path);
}

export function getSignalPath(signal: any): string | undefined {
  const ctx = activeContext;
  if (!ctx) return undefined;
  return ctx.signalPaths.get(signal);
}

export function recordSignalValue(path: string, value: any): void {
  const ctx = activeContext;
  if (!ctx) return;
  ctx.signalValues.set(path, value);
}

export function getSerializedState(): SerializedState {
  const ctx = activeContext;
  if (!ctx) throw new Error('No active SSR context');

  const signals: Record<string, any> = {};
  for (const [path, value] of ctx.signalValues) {
    signals[path] = value;
    // Derive component ID from signal path (e.g. "c0.count" → "c0")
    const compId = path.split('.')[0];
    ctx.renderedComponentIds.add(compId);
  }

  const contextValues: Record<string, any> = {};
  for (const [key, value] of ctx.contextValues) {
    contextValues[String(key)] = value;
  }

  const nodeManifest: Record<string, NodeManifestEntry> = {};
  for (const [id, entry] of ctx.nodeManifest) {
    nodeManifest[id] = entry;
  }

  return {
    signals,
    bindings: ctx.bindings,
    handlers: ctx.handlers,
    handlerSources: Object.keys(ctx.handlerSources).length > 0 ? ctx.handlerSources : undefined,
    rootId: ctx.rootComponentId,
    contextValues: Object.keys(contextValues).length > 0 ? contextValues : undefined,
    nodeManifest,
    hasRawHtml: ctx.rawHtml || undefined,
    renderId: ctx.renderId,
    manifestVersion: SECURITY_VERSION,
  };
}

function createRenderId(): string {
  const cryptoObj = (globalThis as any).crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('[Noop] Secure randomness is unavailable; SSR provenance cannot be generated');
  }
  const bytes = new Uint8Array(8);
  cryptoObj.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function getRenderedComponentIds(): string[] {
  const ctx = activeContext;
  if (!ctx) return [];
  return [...ctx.renderedComponentIds];
}

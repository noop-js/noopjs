import { createSSRContext, enterSSR, exitSSR, getSerializedState } from './context.js';
import type { SerializedState } from './context.js';
import { SECURITY_VERSION, isSafeAttributeName } from '@noopjs/runtime/security';

export type ClientLevel = 'none' | 'resume' | 'spa' | 'full';

export interface RenderResult {
  html: string;
  state: SerializedState;
  componentId: string;
  clientLevel: ClientLevel;
}

/** SSR uses a global document shim, so renders must not overlap. The lock
 *  serializes render work (including async Suspense) to prevent one request's
 *  signals/manifest leaking into another. */
let renderLocked = false;
const renderWaiters: Array<() => void> = [];

function acquireRenderLock(): Promise<() => void> {
  return new Promise(resolve => {
    const grant = () => {
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        const next = renderWaiters.shift();
        if (next) next();
        else renderLocked = false;
      });
    };
    if (renderLocked) renderWaiters.push(grant);
    else {
      renderLocked = true;
      grant();
    }
  });
}

export async function renderToString(
  componentFn: (...args: any[]) => any,
  props: Record<string, any> = {},
  options?: { clientLevel?: ClientLevel; allowUnsafeHTML?: boolean },
): Promise<RenderResult> {
  const release = await acquireRenderLock();
  try {
    return await renderToStringInner(componentFn, props, options);
  } finally {
    release();
  }
}

async function renderToStringInner(
  componentFn: (...args: any[]) => any,
  props: Record<string, any> = {},
  options?: { clientLevel?: ClientLevel; allowUnsafeHTML?: boolean },
): Promise<RenderResult> {
  const perf = typeof performance !== 'undefined' ? performance : null;
  perf?.mark('noop:ssr:start');

  const componentId = 'c0';
  const ctx = createSSRContext(componentId, options?.allowUnsafeHTML === true);
  enterSSR(ctx);

  const clientLevel: ClientLevel = options?.clientLevel || (componentFn as any).clientLevel || 'spa';

  try {
    let rootNode = componentFn(props, componentId);

    if (rootNode instanceof Promise) {
      try {
        rootNode = await rootNode;
      } catch {
        perf?.mark('noop:ssr:end');
        return {
          html: '',
          state: emptyState(componentId, clientLevel),
          componentId,
          clientLevel,
        };
      }
    }

    while (ctx.pendingSuspense.length > 0) {
      const pending = ctx.pendingSuspense.shift()!;
      try {
        const resolved = await pending.promise;
        if (resolved != null && pending.placeholder.parentNode) {
          const parent = pending.placeholder.parentNode;
          pending.placeholder.parentNode.replaceChild(resolved, pending.placeholder);
        }
      } catch {}
    }

    perf?.mark('noop:ssr:render');

    if (rootNode != null) {
      const container = ctx.document.createElement('div');
      container.appendChild(rootNode);
      const html = container.toHTML();
      const rawState = getSerializedState();
      const state = { ...rawState, clientLevel };

      perf?.mark('noop:ssr:serialize');
      perf?.measure('noop:ssr:total', 'noop:ssr:start', 'noop:ssr:serialize');
      perf?.measure('noop:ssr:render-duration', 'noop:ssr:render', 'noop:ssr:serialize');

      return { html, state, componentId, clientLevel };
    }

    perf?.mark('noop:ssr:end');
    return { html: '', state: { ...getSerializedState(), clientLevel }, componentId, clientLevel };
  } catch (err) {
    perf?.mark('noop:ssr:end');
    return {
      html: errorFallbackHtml(err),
      state: emptyState(componentId, clientLevel),
      componentId,
      clientLevel,
    };
  } finally {
    exitSSR();
  }
}

/**
 * Render component to a ReadableStream that emits content only (what goes
 * inside <div id="root">). Does not emit the HTML shell or state scripts —
 * the caller is responsible for that, enabling shell-first streaming:
 *
 *   res.write(shell);
 *   const stream = renderToStream(componentFn, props);
 *   await stream.pipeTo(new WritableStream({ write(chunk) { res.write(chunk); } }));
 *   res.write(footer);
 *
 * Returns the stream AND a promise that resolves with the serialized state
 * after the stream completes.
 */
export function renderToStream(
  componentFn: (...args: any[]) => any,
  props: Record<string, any> = {},
  options?: { clientLevel?: ClientLevel; allowUnsafeHTML?: boolean },
): { stream: ReadableStream<Uint8Array>; state: Promise<SerializedState> } {
  const encoder = new TextEncoder();
  const clientLevel: ClientLevel = options?.clientLevel || (componentFn as any).clientLevel || 'spa';

  let resolveState: (state: SerializedState) => void;
  const statePromise = new Promise<SerializedState>(resolve => { resolveState = resolve; });

  const stream = new ReadableStream({
    async start(controller) {
      const release = await acquireRenderLock();
      const componentId = 'c0';
      const ctx = createSSRContext(componentId, options?.allowUnsafeHTML === true);
      enterSSR(ctx);

      const writer: import('./dom.js').StreamWriter = {
        write(chunk) { controller.enqueue(encoder.encode(chunk)); },
        flush() { /* ReadableStream controller enqueues immediately */ },
      };

      try {
        let rootNode: any;
        try {
          rootNode = componentFn(props, componentId);
        } catch (e) {
          writer.write(errorFallbackHtml(e));
          resolveState(emptyState(componentId, clientLevel));
          controller.close();
          return;
        }

        if (rootNode instanceof Promise) {
          try {
            rootNode = await rootNode;
          } catch {
            resolveState(emptyState(componentId, clientLevel));
            controller.close();
            return;
          }
        }

        if (rootNode != null) {
          const doc = ctx.document;
          const container = doc.createElement('div');
          container.appendChild(rootNode);

          while (ctx.pendingSuspense.length > 0) {
            const pending = ctx.pendingSuspense.shift()!;
            try {
              const resolved = await pending.promise;
              if (resolved != null && pending.placeholder.parentNode) {
                pending.placeholder.parentNode.replaceChild(resolved, pending.placeholder);
              }
            } catch {}
          }

          container.serialize(writer);
        }

        resolveState({ ...getSerializedState(), clientLevel });
        controller.close();
      } catch (err) {
        writer.write(errorFallbackHtml(err));
        resolveState(emptyState('c0', clientLevel));
        controller.close();
      } finally {
        exitSSR();
        release();
      }
    },
  });

  return { stream, state: statePromise };
}

function emptyState(componentId: string, clientLevel: ClientLevel): SerializedState {
  return {
    signals: {},
    bindings: [],
    handlers: {},
    rootId: componentId,
    nodeManifest: {},
    manifestVersion: SECURITY_VERSION,
    clientLevel,
  };
}

function errorFallbackHtml(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `<!DOCTYPE html>
<html>
<head><title>SSR Error</title></head>
<body>
  <div id="root">
    <h1>Something went wrong</h1>
    <p style="color:red">${escapeHtml(msg)}</p>
  </div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Generate the per-page inline bootstrap script.
 * This script is synchronous (non-module) and includes:
 * 1. A minimal signal/effect polyfill (~500 bytes)
 * 2. Per-page signal creation + hardcoded binding effects
 * 3. Event handler setup
 * 4. Router initialization flag for SPA pages
 *
 * The @noopjs/client module (loaded as <script type="module">) provides
 * startRouter, navigate, and verifyAndClean. It checks _needsRouter to start.
 */
export function generatePageBootstrap(
  state: SerializedState,
  clientLevel: ClientLevel,
  options: { nonce?: string } = {},
): string {
  if (clientLevel === 'none') return '';

  const signalEntries = Object.entries(state.signals);
  const bindings = state.bindings || [];
  const handlers = state.handlers || {};
  const handlerKeys = Object.keys(handlers);

  // Minimal signal/effect polyfill — matches @noopjs/signals shape without full module.
  // _trackEffect/_disposeEffects are no-ops; the full @noopjs/client module replaces
  // them with real tracking when loaded on spa/full pages.
  const polyfill = `var __n=window.__noop=window.__noop||{};(function(){var _ae=null;__n.signal=function(v){var s=new Set;return{get(){if(_ae)s.add(_ae);return v},set(n){if(n!==v){v=n;for(var f of[...s])f()}}}};__n._trackEffect=function(){};__n._disposeEffects=function(){};__n.effect=function(fn){var d=false,r=function(){if(d)return;_ae=r;try{fn()}finally{_ae=null}};r();var ed=function(){d=true};__n._trackEffect(ed);return ed};__n.setAttr=function(el,n,v){try{if(!/^[a-zA-Z_:][-a-zA-Z0-9_:.]*$/.test(n)||/^on/i.test(n))return;if(/^(?:disabled|checked|selected|readonly|required|multiple|hidden|open|autofocus|formnovalidate|ismap|itemscope|loop|muted|novalidate)$/i.test(n)){if(v)el.setAttribute(n,'');else el.removeAttribute(n);return}if(/^(?:href|src|action|formaction|poster|data|cite|background|xlink:href)$/i.test(n)){var c=String(v).replace(/[\\u0000-\\u0020\\u007F-\\u009F]/g,'');var m=/^([a-z][a-z0-9+.-]*):/i.exec(c);if(m&&!/^(?:https?|mailto|tel|sms)$/i.test(m[1]))return}if(v==null)el.removeAttribute(n);else el.setAttribute(n,String(v))}catch(e){}};})();`;

  const lines: string[] = [];
  lines.push(`(function(s){`);

  // Create signals with original variable names (derived from path: "c0.count" → "count")
  // Handler code references these same variable names — they must match the compiled output
  for (const [path] of signalEntries) {
    const varName = signalVarName(path);
    if (!varName) continue;
    lines.push(`var ${varName}=__n.signal(s.signals[${JSON.stringify(path)}]);`);
  }

  // Generate hardcoded binding effects
  for (const binding of bindings) {
    const sigPath = binding.signalRef;
    const sigVar = signalVarName(sigPath);
    if (!sigVar) continue;
    if (binding.type === 'text') {
      if (binding.textParts) {
        // Legacy textParts binding (kept for older serialized state).
        const parts = JSON.stringify(binding.textParts);
        lines.push(`__n.effect(function(){var el=document.querySelector('[data-noop-node="${binding.parentNodeId}"]');if(el)el.textContent=${parts}[0]+String(${sigVar}.get())+${parts}[1]});`);
      } else {
        // childIndex points at a comment anchor; update (or create) the text
        // node immediately after it.
        lines.push(`__n.effect(function(){var p=document.querySelector('[data-noop-node="${binding.parentNodeId}"]');if(!p)return;var m=p.childNodes[${binding.childIndex}];var t=m&&m.nodeType===8?m.nextSibling:null;if(!t||t.nodeType!==3){t=document.createTextNode('');p.insertBefore(t,m?m.nextSibling:null)}t.nodeValue=String(${sigVar}.get())});`);
      }
    } else if (binding.type === 'attribute') {
      if (binding.attributeName === 'value') {
        lines.push(`__n.effect(function(){var el=document.querySelector('[data-noop-node="${binding.nodeId}"]');if(el){var v=${sigVar}.get();if(v==null||v==='')el.value='';else el.value=v}});`);
      } else {
        const attrName = binding.attributeName || '';
        if (!isSafeAttributeName(attrName)) continue;
        lines.push(`__n.effect(function(){var el=document.querySelector('[data-noop-node="${binding.nodeId}"]');if(el)__n.setAttr(el,${JSON.stringify(attrName)},${sigVar}.get())});`);
      }
    }
  }

  // Setup event handlers — emit source inline instead of dynamic import
  const handlerSources = state.handlerSources || {};
  for (const handlerId of handlerKeys) {
    const meta = handlers[handlerId];
    const source = handlerSources[handlerId];
    if (source) {
      // Emit handler code inline with signal-scoped variable names
      // The handler source was captured by bindEvent during SSR via handler.toString()
      // Signal variables use the same names as the compiled component (derived from path)
      lines.push(`(function(){var el=document.querySelector('[data-noop-ev=${JSON.stringify(handlerId)}]');if(el)el.addEventListener(${JSON.stringify(meta.eventType)},${source})}());`);
    } else {
      // Fallback: dynamic import path for extracted handlers
      lines.push(`(function(){var el=document.querySelector('[data-noop-ev=${JSON.stringify(handlerId)}]');if(el)el.addEventListener(${JSON.stringify(meta.eventType)},async function(e){try{var m=await import('/_noop/handler/${meta.componentId}/${handlerId}.js');if(typeof m.default==='function')m.default(e)}catch{}})}());`);
    }
  }

  // Set flags for module script
  lines.push(`__n._pageInitRan=true;`);
  if (clientLevel === 'spa' || clientLevel === 'full') {
    lines.push(`__n._needsRouter=true;`);
  }

  lines.push(`})(JSON.parse(document.getElementById('__NOOP_STATE__').textContent));`);

  const pageScript = lines.join('\n');
  const escaped = pageScript
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\x21--');
  const nonceAttr = options.nonce ? ` nonce="${escapeAttr(options.nonce)}"` : '';
  return `<script data-noop-bootstrap${nonceAttr}>${polyfill}${escaped}</script>`;
}

function signalVarName(path: string): string | null {
  if (typeof path !== 'string') return null;
  const base = path.split('.').slice(1).join('_') || path.replace(/[^a-zA-Z0-9_]/g, '_');
  const clean = base.replace(/[^a-zA-Z0-9_$]/g, '_');
  if (!clean) return null;
  return /^[0-9]/.test(clean) ? '_' + clean : clean;
}

function escapeAttr(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function extractPrefetchLinks(html: string): string[] {
  const links: string[] = [];
  const regex = /<a\s[^>]*href="([^"]+)"/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    const href = match[1];
    if (href.startsWith('/')) {
      links.push(href);
    }
  }
  return [...new Set(links)];
}

export function prefetchLinkTags(html: string): string {
  const links = extractPrefetchLinks(html);
  if (links.length === 0) return '';
  return '\n  ' + links.map(href => `<link rel="prefetch" href="${escapeAttr(href)}">`).join('\n  ');
}

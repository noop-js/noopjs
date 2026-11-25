// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { initFromState, navigate } from '../src/index';

describe('SSR handler resumption policy', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    delete (globalThis as any).__noopPwned;
  });

  it('never executes handler source from serialized state', () => {
    initFromState({
      signals: {},
      bindings: [],
      handlers: {
        h_test: { eventType: 'click', componentId: 'c0', handlerIndex: 0 },
      },
      handlerSources: {
        h_test: '()=>{},window.__noopPwned="EXECUTED"',
      },
      rootId: 'c0',
    });

    const button = document.createElement('button');
    button.setAttribute('data-noop-ev', 'h_test');
    document.body.appendChild(button);
    button.click();

    expect((globalThis as any).__noopPwned).toBeUndefined();
  });

  it('refuses to soft-navigate to a page with handlers (hard load instead)', async () => {
    // A page with handlers is loaded as a document, never mounted via state.
    const original = document.createElement('main');
    original.textContent = 'original';
    document.body.replaceChildren(original);

    const html = `<!DOCTYPE html><html><body>
      <div id="root"><button data-n="0123456789abcdef-1">click</button></div>
      <script id="__NOOP_STATE__" type="application/json">${JSON.stringify({
        signals: {},
        bindings: [],
        handlers: { h: { eventType: 'click', componentId: 'c0', handlerIndex: 0 } },
        handlerSources: { h: '()=>{},window.__noopPwned="EXECUTED"' },
        rootId: 'c0',
        manifestVersion: 2,
        renderId: '0123456789abcdef',
        nodeManifest: { '0123456789abcdef-1': { tag: 'button', attrs: [] } },
      })}</script>
      <script data-noop-bootstrap></script>
    </body></html>`;

    const mockFetch = globalThis.fetch;
    (globalThis as any).fetch = async () => ({ ok: true, url: window.location.origin + '/form', text: async () => html });
    try {
      await navigate('/form');
    } finally {
      (globalThis as any).fetch = mockFetch;
    }

    expect((globalThis as any).__noopPwned).toBeUndefined();
    expect(document.querySelector('main')?.textContent).toBe('original');
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { navigate, initFromState } from '../src/index';
import { renderToString, buildPage } from '../../server/src/index';
import { __noopCreateSignal, bindAttribute } from '@noopjs/runtime';

async function renderPage(component: (...args: any[]) => any): Promise<string> {
  const result = await renderToString(component, {}, { clientLevel: 'spa' });
  return buildPage(result, { clientScript: '' });
}

async function pageWithText(text: string): Promise<string> {
  return renderPage((_props: any, _id: string) => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(text));
    return div;
  });
}

describe('client navigation', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main></main>';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
    Object.defineProperty(window, 'location', {
      value: new URL('http://localhost:3000/'),
      writable: true,
    });
    (document as any).startViewTransition = undefined;
  });

  it('navigates by fetching the page HTML', async () => {
    const html = await pageWithText('new content');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/about');

    expect(mockFetch).toHaveBeenCalledWith('/about', expect.objectContaining({ credentials: 'same-origin' }));
  });

  it('replaces DOM content after navigation', async () => {
    const html = await pageWithText('new page content');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/about');

    expect(document.querySelector('main')!.textContent).toContain('new page content');
  });

  it('applies new state after DOM swap', async () => {
    const html = await renderPage((_props: any, id: string) => {
      const s = __noopCreateSignal('updated', 'text', id);
      const span = document.createElement('span');
      span.setAttribute('data-noop-node', 'n0');
      bindAttribute(span, 'data-val', () => s.get(), `${id}.text`);
      return span;
    });
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/page');

    const span = document.querySelector('[data-noop-node="n0"]');
    expect(span?.getAttribute('data-val')).toBe('updated');
  });

  it('strips markup injected into an otherwise authentic page', async () => {
    let html = await pageWithText('authentic');
    html = html.replace('<div data-n', '<img src=x onerror=alert(1)><div data-n');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/injected');

    expect(document.querySelector('main img')).toBeNull();
    expect(document.querySelector('main')!.textContent).toContain('authentic');
  });

  it('refuses a state script injected by a different render', async () => {
    document.querySelector('main')!.textContent = 'original';
    const html = await pageWithText('attacker content');
    const fakeState = {
      signals: {},
      bindings: [],
      handlers: {},
      rootId: 'c0',
      manifestVersion: 2,
      renderId: 'deadbeefdeadbeef',
      nodeManifest: { 'deadbeefdeadbeef-0': { tag: 'div', attrs: [] } },
    };
    const spoofed = html.replace(
      '<body>',
      '<body><script id="__NOOP_STATE__" type="application/json">' + JSON.stringify(fakeState) + '</script>',
    );
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(spoofed) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/spoofed');

    expect(document.querySelector('main')!.textContent).toBe('original');
  });

  it('fails closed when the Trusted Types policy is not allowed', async () => {
    (globalThis as any).trustedTypes = {
      createPolicy: () => { throw new Error('policy blocked by CSP'); },
    };
    document.querySelector('main')!.textContent = 'original';
    const html = await pageWithText('blocked');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/blocked');
    expect(document.querySelector('main')!.textContent).toBe('original');

    delete (globalThis as any).trustedTypes;
  });

  it('routes navigation through a Trusted Types policy when enforced', async () => {
    const created: string[] = [];
    (globalThis as any).trustedTypes = {
      createPolicy: (name: string, factories: any) => ({
        createHTML: (value: string) => { created.push(name); return factories.createHTML(value); },
        createScript: (value: string) => factories.createScript(value),
      }),
    };
    const html = await pageWithText('tt content');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/tt');
    expect(created).toContain('noopjs#navigation');
    expect(document.querySelector('main')!.textContent).toContain('tt content');

    delete (globalThis as any).trustedTypes;
  });

  it('refuses a parser-swallowed document with no body root', async () => {
    document.querySelector('main')!.textContent = 'original';
    const html = (await pageWithText('hidden')).replace('<body>', '<body><textarea>');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/swallowed');
    expect(document.querySelector('main')!.textContent).toBe('original');
  });

  it('refuses a response that crossed origins via redirect', async () => {
    document.querySelector('main')!.textContent = 'original';
    const html = await pageWithText('evil');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      url: 'https://evil.example/page',
      text: () => Promise.resolve(html),
    });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/redirected');
    expect(document.querySelector('main')!.textContent).toBe('original');
  });

  it('handles non-ok response', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/fail');
    expect(mockFetch).toHaveBeenCalled();
  });

  it('ignores external URLs', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    await navigate('https://external.com/page');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses a document without a body-level root container', async () => {
    document.querySelector('main')!.textContent = 'original';
    const html = (await pageWithText('body content')).replace('id="root"', 'id="app"');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/body-target');
    expect(document.querySelector('main')!.textContent).toBe('original');
  });

  it('updates window.history after navigation', async () => {
    const html = await pageWithText('new page');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);
    const pushSpy = vi.spyOn(window.history, 'pushState');

    await navigate('/new-path');
    expect(pushSpy).toHaveBeenCalledWith({}, '', '/new-path');
  });

  it('uses View Transition API when available', async () => {
    const mockStartViewTransition = vi.fn((callback: () => void) => {
      callback();
      return { finished: Promise.resolve() };
    });
    (document as any).startViewTransition = mockStartViewTransition;

    const html = await pageWithText('view-transition');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/with-vt');
    expect(mockStartViewTransition).toHaveBeenCalled();
    expect(document.querySelector('main')!.textContent).toContain('view-transition');
  });

  it('falls back to direct DOM swap when View Transition API unavailable', async () => {
    const html = await pageWithText('no-vt');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });
    vi.stubGlobal('fetch', mockFetch);

    await navigate('/no-vt');
    expect(document.querySelector('main')!.textContent).toContain('no-vt');
  });

  it('handles network error gracefully (hard navigation fallback)', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
    vi.stubGlobal('fetch', mockFetch);

    await expect(navigate('/network-error')).resolves.toBeUndefined();
  });
});

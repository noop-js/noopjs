// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderToString, renderToStream, ServerElement } from '../src/index';
import { buildPage, buildCsp, createPage } from '../src/index';
import { hashString } from '@noopjs/runtime/security';
import { __noopCreateSignal, bindText } from '@noopjs/runtime';

describe('SSR security invariants', () => {
  it('never emits inline event-handler attributes from data', async () => {
    function Page(_props: any, _id: string) {
      const button = document.createElement('button');
      button.setAttribute('onclick', 'alert(1)');
      button.setAttribute('onmouseover', 'alert(2)');
      button.textContent = 'click';
      return button;
    }
    const result = await renderToString(Page);
    expect(result.html).not.toContain('onclick');
    expect(result.html).not.toContain('onmouseover');
  });

  it('keeps framework attributes internal to the renderer', async () => {
    function Page(_props: any, id: string) {
      const button = document.createElement('button');
      // Application data must not be able to create a handler/provenance marker.
      button.setAttribute('data-noop-ev', 'attacker');
      button.setAttribute('data-n', 'attacker');
      const text = document.createTextNode('');
      button.appendChild(text);
      bindText(text, () => 'ok', 'c0.x');
      return button;
    }
    const result = await renderToString(Page);
    expect(result.html).not.toContain('data-noop-ev="attacker"');
    expect(result.html).not.toContain('data-n="attacker"');
    expect(result.html).toContain('data-noop-node=');
  });

  it('ignores app-supplied provenance attributes', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.setAttribute('data-n', 'attacker-chosen');
      div.textContent = 'x';
      return div;
    }
    const result = await renderToString(Page);
    expect(result.html).not.toContain('data-n="attacker-chosen"');
    expect((result.html.match(/data-n=/g) || []).length).toBeGreaterThanOrEqual(1);
  });

  it('rejects invalid element names from app code', () => {
    expect(() => new ServerElement('div><img src=x onerror=alert(1)>')).toThrow(/Invalid element name/);
  });

  it('coerces non-string URL values before the scheme check', async () => {
    function Page(_props: any, _id: string) {
      const a = document.createElement('a');
      a.setAttribute('href', ['javascript:alert(1)'] as any);
      const b = document.createElement('a');
      b.setAttribute('href', { toString: () => 'javascript:alert(2)' } as any);
      const div = document.createElement('div');
      div.append(a, b);
      return div;
    }
    const result = await renderToString(Page);
    expect(result.html).not.toContain('javascript');
    expect(result.html).not.toContain('href=');
  });

  it('drops javascript: URLs and keeps safe ones', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      const bad = document.createElement('a');
      bad.setAttribute('href', 'javascript:alert(1)');
      const badTab = document.createElement('a');
      badTab.setAttribute('href', 'java\tscript:alert(2)');
      const good = document.createElement('a');
      good.setAttribute('href', '/safe');
      div.append(bad, badTab, good);
      return div;
    }
    const result = await renderToString(Page);
    expect(result.html).not.toContain('javascript');
    expect(result.html).toContain('href="/safe"');
  });

  it('escapes comments so they cannot close early', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.appendChild(document.createComment('--><img src=x onerror=alert(1)>'));
      return div;
    }
    const result = await renderToString(Page);
    expect(result.html).toContain('<!--');
    expect(result.html).toContain('&gt;');
    // The injected `<img` may remain inside the comment, but it must not be
    // possible to close the comment and start a real element.
    expect(result.html).not.toContain('--><img');
  });

  it('records class, exact sensitive values and raw-text digests in the manifest', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.className = 'card';
      const a = document.createElement('a');
      a.setAttribute('href', '/account');
      a.setAttribute('target', '_blank');
      const style = document.createElement('style');
      style.textContent = 'body{color:red}';
      div.append(a, style);
      return div;
    }
    const result = await renderToString(Page);
    const entries = Object.values(result.state.nodeManifest || {});
    const link = entries.find(e => e.tag === 'a')!;
    const style = entries.find(e => e.tag === 'style')!;
    const wrapper = entries.find(e => e.tag === 'div')!;

    expect(result.state.manifestVersion).toBe(2);
    expect(result.state.renderId).toMatch(/^[a-f0-9]{16}$/);
    expect(wrapper.attrs).toContain('class');
    expect(link.vals?.href).toBe('/account');
    expect(link.vals?.target).toBe('_blank');
    expect(style.text).toBe(hashString('body{color:red}'));
  });

  it('generates unguessable, per-render tokens', async () => {
    const make = () => async () => {
      const div = document.createElement('div');
      div.textContent = 'x';
      return div;
    };
    const a = await renderToString(make());
    const b = await renderToString(make());
    expect(a.state.renderId).not.toBe(b.state.renderId);
    const tokenA = Object.keys(a.state.nodeManifest || {})[0];
    const tokenB = Object.keys(b.state.nodeManifest || {})[0];
    expect(tokenA).not.toBe(tokenB);
    expect(tokenA).toContain(a.state.renderId);
  });

  it('serializes state so it cannot break out of the JSON script', async () => {
    function Page(_props: any, id: string) {
      const payload = '</script><img src=x onerror=alert(1)>';
      __noopCreateSignal(payload, 'payload', id);
      const div = document.createElement('div');
      div.textContent = payload;
      return div;
    }
    const result = await renderToString(Page);
    const page = buildPage(result);
    const stateJson = /<script id="__NOOP_STATE__"[^>]*>([\s\S]*?)<\/script>/.exec(page)?.[1] || '';
    expect(stateJson).not.toContain('<');
    expect(stateJson).toContain('\\u003C/script');
    expect(page).not.toContain('</script><img');
  });

  it('emits a strict CSP with a nonce and Trusted Types', () => {
    const csp = buildCsp('abc123DEF456ghi789', { trustedTypes: true });
    expect(csp).toContain("script-src 'self' 'nonce-abc123DEF456ghi789'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain('trusted-types noopjs#navigation noopjs#script');
  });

  it('keeps an anchor for empty dynamic text so child indices survive parsing', async () => {
    function Page(_props: any, id: string) {
      const name = __noopCreateSignal('', 'name', id);
      const p = document.createElement('p');
      p.appendChild(document.createTextNode('Name: '));
      const txt = document.createTextNode('');
      p.appendChild(txt);
      bindText(txt, () => String(name.get()), `${id}.name`);
      return p;
    }
    const result = await renderToString(Page);
    expect(result.html).toContain('<!--noop-t-->');
    const binding = result.state.bindings.find(b => b.type === 'text')!;
    expect(binding.childIndex).toBe(1);
    expect(result.html).toContain('Name: <!--noop-t-->');
  });

  it('gates raw innerHTML behind an explicit render option and flags it', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.innerHTML = '<b>trusted</b>';
      return div;
    }

    const blocked = await renderToString(Page);
    expect(blocked.html).not.toContain('<b>trusted</b>');

    const allowed = await renderToString(Page, {}, { allowUnsafeHTML: true });
    expect(allowed.html).toContain('<b>trusted</b>');
    expect(allowed.state.hasRawHtml).toBe(true);
  });

  it('createPage returns matching HTML and headers with one nonce', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.textContent = 'x';
      return div;
    }
    const result = await renderToString(Page);
    const page = createPage(result, { csp: true });
    expect(page.nonce).toMatch(/^[A-Za-z0-9+/]{20,}$/);
    expect(page.html).toContain(`nonce="${page.nonce}"`);
    expect(page.headers['Content-Security-Policy']).toContain(`'nonce-${page.nonce}'`);
    expect(page.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('puts the nonce on every script it emits', async () => {
    function Page(_props: any, _id: string) {
      const div = document.createElement('div');
      div.textContent = 'x';
      return div;
    }
    const result = await renderToString(Page, {}, { clientLevel: 'spa' });
    const page = buildPage(result, { csp: true, nonce: 'noncevalue1234567890' });
    const scriptTags = page.match(/<script\b[^>]*>/g) || [];
    expect(scriptTags.length).toBeGreaterThanOrEqual(2);
    for (const tag of scriptTags) expect(tag).toContain('nonce="noncevalue1234567890"');
    expect(page).toContain('data-noop-bootstrap');
  });
});

describe('SSR concurrency isolation', () => {
  it('does not leak signals or provenance between overlapping async renders', async () => {
    const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

    function make(label: string, wait: number) {
      return function Page(_props: any, id: string) {
        return (async () => {
          await delay(wait);
          __noopCreateSignal(label, 'value', id);
          const div = document.createElement('div');
          div.textContent = label;
          return div;
        })();
      };
    }

    const [a, b] = await Promise.all([
      renderToString(make('REQUEST_A', 20)),
      renderToString(make('REQUEST_B', 5)),
    ]);

    expect(a.state.signals['c0.value']).toBe('REQUEST_A');
    expect(b.state.signals['c0.value']).toBe('REQUEST_B');
    expect(a.html).toContain('REQUEST_A');
    expect(a.html).not.toContain('REQUEST_B');
    expect(b.html).toContain('REQUEST_B');
    expect(b.html).not.toContain('REQUEST_A');
    expect(a.state.renderId).not.toBe(b.state.renderId);
    expect(a.state.renderId).toMatch(/^[a-f0-9]{16}$/);
    expect(b.state.renderId).toMatch(/^[a-f0-9]{16}$/);
  });

  it('isolates many overlapping renders and concurrent streams', async () => {
    const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

    function make(label: string, wait: number) {
      return function Page(_props: any, id: string) {
        return (async () => {
          await delay(wait);
          __noopCreateSignal(label, 'value', id);
          const div = document.createElement('div');
          const p = document.createElement('p');
          p.textContent = label;
          div.appendChild(p);
          return div;
        })();
      };
    }

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => renderToString(make('REQ_' + i + '_DONE', (i * 7) % 30))),
    );

    for (let i = 0; i < results.length; i++) {
      const own = 'REQ_' + i + '_DONE';
      expect(results[i].state.signals['c0.value']).toBe(own);
      expect(results[i].html).toContain(own);
      for (let j = 0; j < results.length; j++) {
        if (i !== j) expect(results[i].html).not.toContain('REQ_' + j + '_DONE');
      }
    }

    async function collect(stream: ReadableStream<Uint8Array>): Promise<string> {
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let out = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return out;
        out += decoder.decode(value, { stream: true });
      }
    }

    const left = renderToStream(make('STREAM_LEFT', 25));
    const right = renderToStream(make('STREAM_RIGHT', 5));
    const [leftHtml, leftState, rightHtml, rightState] = await Promise.all([
      collect(left.stream), left.state, collect(right.stream), right.state,
    ]);

    expect(leftHtml).toContain('STREAM_LEFT');
    expect(leftHtml).not.toContain('STREAM_RIGHT');
    expect(rightHtml).toContain('STREAM_RIGHT');
    expect(rightHtml).not.toContain('STREAM_LEFT');
    expect(leftState.signals['c0.value']).toBe('STREAM_LEFT');
    expect(rightState.signals['c0.value']).toBe('STREAM_RIGHT');
    expect(leftState.renderId).not.toBe(rightState.renderId);
  });
});

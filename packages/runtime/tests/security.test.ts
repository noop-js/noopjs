import { describe, it, expect } from 'vitest';
import {
  applyProps,
  hashString,
  isSafeAttributeName,
  isSafeAttributeValue,
  isSafeSrcset,
  isSafeURL,
  mergeProps,
  styleObjectToString,
} from '../src/security';

describe('URL policy', () => {
  it('allows relative, http(s), mailto and tel URLs', () => {
    for (const url of ['/x', './x', '../x', '#top', '?q=1', 'https://example.com', 'http://example.com', 'mailto:a@b.c', 'tel:+123']) {
      expect(isSafeURL(url)).toBe(true);
    }
  });

  it('blocks executable and unknown schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      '\u0000javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'blob:https://example.com/x',
      'file:///etc/passwd',
    ]) {
      expect(isSafeURL(url)).toBe(false);
    }
  });

  it('coerces non-string values instead of treating them as safe', () => {
    expect(isSafeURL(['javascript:alert(1)'])).toBe(false);
    expect(isSafeURL({ toString: () => 'javascript:alert(1)' })).toBe(false);
    expect(isSafeSrcset(['javascript:alert(1)'])).toBe(false);
    expect(isSafeURL(123)).toBe(true);
  });

  it('allows base64 image data only in image positions', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    expect(isSafeURL(png, { attribute: 'src' })).toBe(true);
    expect(isSafeURL(png, { attribute: 'href' })).toBe(false);
    expect(isSafeURL('data:image/svg+xml;base64,PHN2Zz4=', { attribute: 'src' })).toBe(false);
  });

  it('validates every srcset candidate', () => {
    expect(isSafeSrcset('/a.png 1x, /b.png 2x')).toBe(true);
    expect(isSafeSrcset('/a.png 1x, javascript:alert(1) 2x')).toBe(false);
  });
});

describe('attribute policy', () => {
  it('rejects event-handler and malformed names', () => {
    for (const name of ['onclick', 'ONLOAD', 'onerror', 'bad name', 'x"y', '<img', '', 'srcdoc']) {
      expect(isSafeAttributeName(name)).toBe(false);
    }
    for (const name of ['href', 'class', 'data-x', 'aria-label', 'viewBox', 'xlink:href']) {
      expect(isSafeAttributeName(name)).toBe(true);
    }
    expect(isSafeAttributeName('data-noop-ev')).toBe(false);
    expect(isSafeAttributeName('data-n')).toBe(false);
    expect(isSafeAttributeName('data-noop-ev', { framework: true })).toBe(true);
    expect(isSafeAttributeName('data-n', { framework: true })).toBe(false);
  });

  it('rejects unsafe values', () => {
    expect(isSafeAttributeValue('a', 'href', 'javascript:alert(1)')).toBe(false);
    expect(isSafeAttributeValue('div', 'style', 'background:url(javascript:alert(1))')).toBe(false);
    expect(isSafeAttributeValue('div', 'style', 'color:red')).toBe(true);
    expect(isSafeAttributeValue('meta', 'content', '0;url=javascript:alert(1)')).toBe(false);
    expect(isSafeAttributeValue('meta', 'content', '0;url=/next')).toBe(true);
    expect(isSafeAttributeValue('meta', 'content', 'A description mentioning a url')).toBe(true);
  });
});

describe('props merging', () => {
  it('drops prototype-mutating keys from spread props', () => {
    const evil = JSON.parse('{"__proto__":{"isAdmin":true},"title":"ok"}');
    const merged = mergeProps({ id: 1 }, evil);
    expect(merged.title).toBe('ok');
    expect(merged.id).toBe(1);
    expect((merged as any).isAdmin).toBeUndefined();
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
  });
});

describe('style and hashing', () => {
  it('serializes style objects and drops unsafe declarations', () => {
    const css = styleObjectToString({ color: 'red', backgroundColor: 'blue', width: 10 });
    expect(css).toBe('color:red;background-color:blue;width:10;');
    expect(styleObjectToString({ background: 'url(javascript:alert(1))' })).toBe('');
    expect(styleObjectToString({ '--brand': '#f00' })).toBe('--brand:#f00;');
  });

  it('produces stable 64-bit digests', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
    expect(hashString('abc')).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('applyProps', () => {
  it('maps function handlers to listeners, never attributes', () => {
    const listeners: string[] = [];
    const el: any = {
      tagName: 'BUTTON',
      attributes: new Map<string, string>(),
      setAttribute(n: string, v: string) { this.attributes.set(n, v); },
      removeAttribute(n: string) { this.attributes.delete(n); },
      getAttribute(n: string) { return this.attributes.get(n) ?? null; },
      addEventListener(n: string) { listeners.push(n); },
    };
    applyProps(el, { onClick: () => {}, title: 'x' });
    expect(listeners).toEqual(['click']);
    expect(el.attributes.has('onclick')).toBe(false);
    expect(el.attributes.get('title')).toBe('x');
  });
});

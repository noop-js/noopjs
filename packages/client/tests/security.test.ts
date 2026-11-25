// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { verifyAndClean, ProvenanceError } from '../src/index';
import { applyProps, hashString } from '@noopjs/runtime';

const RID = '0123456789abcdef';
const token = (n: number) => `${RID}-${n}`;

function el(html: string): DocumentFragment {
  const div = document.createElement('div');
  div.innerHTML = html;
  const fragment = document.createDocumentFragment();
  while (div.firstChild) fragment.appendChild(div.firstChild);
  return fragment;
}

describe('authenticated render manifest', () => {
  it('restores security-sensitive values instead of trusting parsed HTML', () => {
    const root = el(`<a data-n="${token(0)}" href="javascript:alert(1)" onclick="alert(2)" class="x">click</a>`);
    const manifest = {
      [token(0)]: { tag: 'a', attrs: ['href', 'class'], vals: { href: '/safe' } },
    };

    verifyAndClean(root, manifest);

    const a = root.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('/safe');
    expect(a.hasAttribute('onclick')).toBe(false);
    expect(a.getAttribute('class')).toBe('x');
  });

  it('rejects a document with an empty manifest even when it has no elements', () => {
    const root = el('');
    expect(() => verifyAndClean(root, {})).toThrow(ProvenanceError);
  });

  it('removes unguessable-token forgeries', () => {
    const root = el(`<a data-n="deadbeefdeadbeef-0" href="/safe">x</a>`);
    const manifest = { [token(0)]: { tag: 'a', attrs: ['href'], vals: { href: '/safe' } } };
    expect(() => verifyAndClean(root, manifest)).toThrow(ProvenanceError);
  });

  it('restores or removes meta-refresh content instead of trusting it', () => {
    const safe = el(`<meta data-n="${token(0)}" http-equiv="refresh" content="0;url=javascript:alert(1)">`);
    verifyAndClean(safe, {
      [token(0)]: { tag: 'meta', attrs: ['http-equiv', 'content'], vals: { 'http-equiv': 'refresh', content: '0;url=/next' } },
    });
    expect(safe.querySelector('meta')!.getAttribute('content')).toBe('0;url=/next');

    const unsafe = el(`<meta data-n="${token(1)}" http-equiv="refresh" content="0;url=javascript:alert(1)">`);
    verifyAndClean(unsafe, {
      [token(1)]: { tag: 'meta', attrs: ['http-equiv', 'content'], vals: { 'http-equiv': 'refresh', content: '0;url=javascript:alert(2)' } },
    });
    expect(unsafe.querySelector('meta')!.hasAttribute('content')).toBe(false);
  });

  it('removes token replays (single-use tokens)', () => {
    const root = el(`<a data-n="${token(0)}" href="/a">a</a><a data-n="${token(0)}" href="/b">b</a>`);
    const manifest = {
      [token(0)]: { tag: 'a', attrs: ['href'], vals: { href: '/a' } },
      [token(1)]: { tag: 'a', attrs: ['href'], vals: { href: '/b' } },
    };
    verifyAndClean(root, manifest);
    const links = root.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/a');
  });

  it('never honours a manifest that lists an executable attribute', () => {
    const root = el(`<img data-n="${token(0)}" src="x" onerror="alert(1)">`);
    verifyAndClean(root, {
      [token(0)]: { tag: 'img', attrs: ['src', 'onerror'], vals: { src: 'x' } },
    });
    const img = root.querySelector('img')!;
    expect(img.hasAttribute('onerror')).toBe(false);
    expect(img.getAttribute('src')).toBe('x');
  });

  it('never honours srcdoc from a manifest', () => {
    const root = el(`<iframe data-n="${token(0)}" srcdoc="<script>alert(1)<\/script>"></iframe>`);
    verifyAndClean(root, {
      [token(0)]: { tag: 'iframe', attrs: ['srcdoc'], text: hashString('') },
    });
    expect(root.querySelector('iframe')!.hasAttribute('srcdoc')).toBe(false);
  });

  it('rejects tag substitution', () => {
    const root = el(`<iframe data-n="${token(0)}"></iframe><a data-n="${token(1)}" href="/ok">ok</a>`);
    const manifest = {
      [token(0)]: { tag: 'a', attrs: [], vals: {} },
      [token(1)]: { tag: 'a', attrs: ['href'], vals: { href: '/ok' } },
    };
    verifyAndClean(root, manifest);
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelector('a')).not.toBeNull();
  });

  it('removes javascript: URLs even when forged inside an allowed attribute', () => {
    const root = el(`<a data-n="${token(0)}" href="java&#x09;script:alert(1)">x</a>`);
    // The parser decodes the entity, so the attribute value is a real javascript: URL.
    expect(root.querySelector('a')!.getAttribute('href')).toContain('script:alert');
    const manifest = { [token(0)]: { tag: 'a', attrs: ['href'] } };
    expect(() => verifyAndClean(root, manifest)).not.toThrow();
    expect(root.querySelector('a')!.hasAttribute('href')).toBe(false);
  });

  it('digest-checks raw-text elements such as <style>', () => {
    const css = 'body{color:red}';
    const root = el(`<style data-n="${token(0)}">${css}</style>`);
    const manifest = { [token(0)]: { tag: 'style', attrs: [], text: hashString(css) } };
    expect(() => verifyAndClean(root, manifest)).not.toThrow();

    const tampered = el(`<style data-n="${token(0)}">body{color:blue}</style>`);
    expect(() => verifyAndClean(tampered, manifest)).toThrow(ProvenanceError);
  });

  it('never trusts descendants of a raw marker during navigation', () => {
    const root = el(
      `<div data-n="${token(0)}" data-noop-raw=""><img src="x" onerror="alert(1)"></div>` +
      `<div data-n="${token(1)}"><img src="x" onerror="alert(2)"></div>`,
    );
    const manifest = {
      [token(0)]: { tag: 'div', attrs: ['data-noop-raw'] },
      [token(1)]: { tag: 'div', attrs: [] },
    };
    verifyAndClean(root, manifest);
    // Raw pages are hard-loaded instead; if verification is reached, every
    // unproven descendant is stripped.
    expect(root.querySelectorAll('img')).toHaveLength(0);
  });

  it('does not honour a raw marker without a valid token', () => {
    const root = el(`<div data-noop-raw=""><img src="x" onerror="alert(1)"></div>`);
    expect(() => verifyAndClean(root, { [token(0)]: { tag: 'div', attrs: [] } })).toThrow(ProvenanceError);
    expect(root.querySelector('img')).toBeNull();
  });

  it('walks template content', () => {
    const root = el(`<template data-n="${token(0)}"><img data-n="${token(1)}" src="x"></template>`);
    const manifest = { [token(0)]: { tag: 'template', attrs: [] } };
    expect(() => verifyAndClean(root, manifest)).not.toThrow();
    expect((root.querySelector('template') as HTMLTemplateElement).content.querySelector('img')).toBeNull();
  });
});

describe('safe prop application', () => {
  let node: HTMLDivElement;
  beforeEach(() => {
    node = document.createElement('div');
  });

  it('never turns props into inline event handlers', () => {
    applyProps(node, { onclick: 'alert(1)', onmouseover: () => {}, href: 'javascript:alert(2)' });
    expect(node.hasAttribute('onclick')).toBe(false);
    expect(node.getAttribute('href')).toBeNull();
  });

  it('applies class, style and safe attributes', () => {
    applyProps(node, { className: 'card', style: { color: 'red' }, title: 'hello' });
    expect(node.className).toBe('card');
    expect(node.getAttribute('style')).toBe('color:red;');
    expect(node.getAttribute('title')).toBe('hello');
  });

  it('reads only own enumerable keys (no prototype smuggling)', () => {
    const props = Object.create({ onclick: 'alert(1)', id: 'polluted' });
    props.title = 'ok';
    applyProps(node, props);
    expect(node.id).toBe('');
    expect(node.hasAttribute('onclick')).toBe(false);
    expect(node.getAttribute('title')).toBe('ok');
  });

  it('ignores dangerouslySetInnerHTML from a spread', () => {
    applyProps(node, { dangerouslySetInnerHTML: { __html: '<img src=x onerror=alert(1)>' } });
    expect(node.innerHTML).toBe('');
  });

  it('adds noopener/noreferrer to target=_blank', () => {
    applyProps(node, { target: '_blank' });
    expect(node.getAttribute('rel')).toContain('noopener');
    expect(node.getAttribute('rel')).toContain('noreferrer');
  });
});

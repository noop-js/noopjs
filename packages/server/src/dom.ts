/**
 * Minimal server-side DOM shim for NoopJS SSR.
 * Implements just enough of the DOM API for compiled NoopJS components.
 *
 * Every element receives an unguessable, per-render `data-n` provenance token.
 * The token plus the element's tag, attribute names, security-sensitive
 * attribute values and raw-text digest are recorded in the render manifest.
 * The client refuses to mount markup that does not match that manifest.
 */
import {
  applyTabnabbingGuard,
  hashString,
  isSafeAttributeName,
  isSafeAttributeValue,
  RAW_TEXT_TAGS,
  securityWarn,
} from '@noopjs/runtime/security';

export interface NodeManifestEntry {
  tag: string;
  attrs: string[];
  /** Exact server-emitted values for security-sensitive attributes. */
  vals?: Record<string, string>;
  /** Content digest for raw-text elements (style, script, textarea, …). */
  text?: string;
}

export interface SentinelHost {
  allocateSentinelId(tag: string): string;
  recordNodeAttribute(token: string, tag: string, attr: string, value: string): void;
  recordNodeText(token: string, digest: string): void;
  markRawHtml(): void;
}

export class ServerTextNode {
  nodeType = 3;
  nodeName = '#text';
  _value: string;
  parentNode: ServerElement | null = null;
  _noopNodeId: string | null = null;
  /** True when this node is a dynamic binding that may legitimately be empty.
   *  An empty text node is dropped by the HTML parser, which would shift every
   *  following child index. Emitting a zero-width anchor keeps indices stable;
   *  the first client update replaces it. */
  _noopDynamic: boolean = false;

  constructor(text: string) {
    this._value = text;
  }

  get nodeValue(): string {
    return this._value;
  }

  set nodeValue(v: string) {
    this._value = v;
  }

  toHTML(): string {
    if (this._value === '' && this._noopDynamic) return '\u200B';
    return escapeHtml(this._value);
  }

  serialize(writer: StreamWriter): void {
    if (this._value === '' && this._noopDynamic) {
      writer.write('\u200B');
      return;
    }
    writer.write(escapeHtml(this._value));
  }
}

export class ServerComment {
  nodeType = 8;
  nodeName = '#comment';
  _value: string;
  parentNode: ServerElement | null = null;
  _noopNodeId: string | null = null;
  /** True when this node is a dynamic binding that may legitimately be empty.
   *  An empty text node is dropped by the HTML parser, which would shift every
   *  following child index. Emitting a zero-width anchor keeps indices stable;
   *  the first client update replaces it. */
  _noopDynamic: boolean = false;

  constructor(text: string) {
    this._value = text;
  }

  toHTML(): string {
    return `<!--${escapeComment(this._value)}-->`;
  }

  serialize(writer: StreamWriter): void {
    writer.write(`<!--${escapeComment(this._value)}-->`);
  }
}

export interface StreamWriter {
  write(chunk: string): void;
  flush(): void;
}

export class ServerElement {
  nodeType = 1;
  tagName: string;
  attributes: Map<string, string> = new Map();
  children: any[] = [];
  parentNode: any = null;
  _noopNodeId: string | null = null;
  _isFragment: boolean = false;
  _isFlushPoint: boolean = false;
  private _className: string = '';
  private _innerHTMLValue: string = '';
  _textContent: string = '';
  _textNode: ServerTextNode | null = null;

  get className(): string {
    return this._className;
  }

  set className(value: string) {
    this._className = value == null ? '' : String(value);
    if (this._sentinelId && this._sentinelHost) {
      this._sentinelHost.recordNodeAttribute(this._sentinelId, this.tagName.toLowerCase(), 'class', this._className);
    }
  }

  get innerHTML(): string {
    return this._innerHTMLValue || '';
  }

  set innerHTML(val: string) {
    if (this._allowUnsafeHTML !== true) {
      throw new Error(
        '[Noop] innerHTML is disabled. Raw HTML requires allowUnsafeHTML: true in the build and in renderToString/renderToStream.',
      );
    }
    this._textContent = '';
    this._textNode = null;
    this.children = [];
    this._innerHTMLValue = val;
    this._sentinelHost?.markRawHtml();
  }

  get value(): string {
    return this.getAttribute('value') || '';
  }

  set value(val: string) {
    this.setAttribute('value', val);
  }
  _sentinelId: string | null = null;
  _sentinelActive: boolean = false;
  _sentinelHost: SentinelHost | null = null;
  _allowUnsafeHTML: boolean = false;

  get textContent(): string {
    if (this._textNode) return this._textNode._value;
    if (this.children.length === 0) return '';
    // Collect text from all text node children
    let text = '';
    for (const child of this.children) {
      if (child instanceof ServerTextNode) text += child._value;
    }
    return text;
  }

  set textContent(val: string) {
    this._textContent = val;
    this._innerHTMLValue = '';
    // Clear existing children and replace with a single text node
    this.children = [];
    this._textNode = new ServerTextNode(val);
    this._textNode.parentNode = this;
    this.children.push(this._textNode);
  }

  get childNodes(): (ServerElement | ServerTextNode)[] {
    return this.children;
  }

  constructor(tagName: string) {
    if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(String(tagName))) {
      throw new Error(`[Noop] Invalid element name: ${String(tagName)}`);
    }
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(name: string, value: string, internal: boolean = false): void {
    if (!isSafeAttributeName(name, { framework: internal })) {
      securityWarn(`Refusing unsafe attribute "${String(name)}" on <${this.tagName.toLowerCase()}>`);
      return;
    }
    if (name === 'data-noop-raw' && this._allowUnsafeHTML !== true) {
      securityWarn('Refusing data-noop-raw without allowUnsafeHTML');
      return;
    }
    const tag = this.tagName.toLowerCase();
    if (!isSafeAttributeValue(tag, name, value)) {
      securityWarn(`Refusing unsafe value for ${tag}[${name}]`, value);
      this.attributes.delete(name);
      return;
    }
    const str = value == null ? '' : String(value);
    if (name === 'class' || name === 'className') {
      this.className = str;
    } else {
      this.attributes.set(name, str);
    }
    applyTabnabbingGuard(this, name, str);
    if (this._sentinelActive && this._sentinelId && this._sentinelHost) {
      this._sentinelHost.recordNodeAttribute(this._sentinelId, tag, name, str);
    }
  }

  getAttribute(name: string): string | null {
    if ((name === 'class' || name === 'className') && this.className) {
      return this.className;
    }
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    if (name === 'class' || name === 'className') {
      this._className = '';
      return;
    }
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    if (name === 'class' || name === 'className') return this._className !== '';
    return this.attributes.has(name);
  }

  toggleAttribute(name: string, force?: boolean): boolean {
    const next = force === undefined ? !this.hasAttribute(name) : !!force;
    if (next) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return next;
  }

  append(...nodes: (ServerElement | ServerTextNode | ServerComment | string | null | undefined)[]): void {
    for (const node of nodes) {
      if (node == null) continue;
      this.appendChild(typeof node === 'string' ? new ServerTextNode(node) : node);
    }
  }

  prepend(...nodes: (ServerElement | ServerTextNode | ServerComment | string | null | undefined)[]): void {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (node == null) continue;
      const child = typeof node === 'string' ? new ServerTextNode(node) : node;
      this.insertBefore(child, this.children[0] ?? null);
    }
  }

  appendChild(child: ServerElement | ServerTextNode | ServerComment | null | undefined): void {
    if (child == null) return;
    child.parentNode = this;
    this.children.push(child);
  }

  insertBefore(child: ServerElement | ServerTextNode | ServerComment | null | undefined, ref: ServerElement | ServerTextNode | ServerComment | null): void {
    if (child == null) return;
    if (!ref) {
      this.appendChild(child);
      return;
    }
    const idx = this.children.indexOf(ref);
    if (idx >= 0) {
      child.parentNode = this;
      this.children.splice(idx, 0, child);
    }
  }

  replaceChild(newChild: ServerElement | ServerTextNode | ServerComment | null | undefined, oldChild: ServerElement | ServerTextNode | ServerComment): void {
    if (newChild == null) return;
    const idx = this.children.indexOf(oldChild);
    if (idx >= 0) {
      oldChild.parentNode = null;
      newChild.parentNode = this;
      this.children.splice(idx, 1, newChild);
    }
  }

  removeChild(child: ServerElement | ServerTextNode | ServerComment): void {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      child.parentNode = null;
      this.children.splice(idx, 1);
    }
  }

  toHTML(): string {
    if (this._isFragment) return this._innerHTML();

    const tag = this.tagName.toLowerCase();

    if (tag === 'html') {
      return `<!DOCTYPE html>\n<html${this._attrs()}>${this._innerHTML()}</html>`;
    }

    if (isVoidElement(tag)) {
      return `<${tag}${this._attrs()}>`;
    }

    // Handle <textarea> value: emit as child text, not attribute
    if (tag === 'textarea' && this.attributes.has('value')) {
      const val = this.attributes.get('value')!;
      this.attributes.delete('value');
      this.children.push(new ServerTextNode(val));
    }

    return `<${tag}${this._attrs()}>${this._innerHTML()}</${tag}>`;
  }

  /** Serialize to a stream, flushing after each child where appropriate.
   *  For fragments, serialize inner children. For flush points, call writer.flush(). */
  serialize(writer: StreamWriter): void {
    if (this._isFlushPoint) {
      writer.flush();
      return;
    }
    if (this._isFragment) {
      this._serializeChildren(writer);
      return;
    }

    const tag = this.tagName.toLowerCase();

    if (tag === 'html') {
      writer.write('<!DOCTYPE html>\n<html');
      writer.write(this._attrs());
      writer.write('>');
      this._serializeChildren(writer);
      writer.write('</html>');
      return;
    }

    if (isVoidElement(tag)) {
      writer.write(`<${tag}${this._attrs()}>`);
      return;
    }

    // Handle <textarea> value: emit as child text, not attribute
    if (tag === 'textarea' && this.attributes.has('value')) {
      const val = this.attributes.get('value')!;
      this.attributes.delete('value');
      this.children.push(new ServerTextNode(val));
    }

    writer.write(`<${tag}${this._attrs()}>`);
    this._serializeChildren(writer);
    writer.write(`</${tag}>`);
  }

  private _serializeChildren(writer: StreamWriter): void {
    this._recordRawTextDigest();
    if (this._innerHTMLValue) {
      writer.write(this._innerHTMLValue);
      return;
    }
    if (this._textContent) {
      writer.write(escapeHtml(this._textContent));
      return;
    }

    // For <select>, set selected on matching <option> based on value attribute
    if (this.tagName === 'SELECT' && this.attributes.has('value')) {
      const selectValue = this.attributes.get('value')!;
      for (const child of this.children) {
        if (child instanceof ServerElement && child.tagName === 'OPTION') {
          child.removeAttribute('selected');
          if (child.getAttribute('value') === selectValue) {
            child.setAttribute('selected', '');
          }
        }
      }
    }

    for (const child of this.children) {
      if (child instanceof ServerElement || child instanceof ServerTextNode || child instanceof ServerComment) {
        child.serialize(writer);
      }
    }
  }

  private _rawTextDigest(): string {
    if (this._innerHTMLValue) return this._innerHTMLValue;
    if (this._textContent) return this._textContent;
    return this.children.map(c => (c as any)._value ?? '').join('');
  }

  private _recordRawTextDigest(): void {
    if (!this._sentinelId || !this._sentinelHost) return;
    const tag = this.tagName.toLowerCase();
    if (!RAW_TEXT_TAGS.has(tag)) return;
    this._sentinelHost.recordNodeText(this._sentinelId, hashString(this._rawTextDigest()));
  }

  private _attrs(): string {
    const parts: string[] = [];
    // Emit the server token first: if an app-supplied attribute tries to spoof
    // data-n, the HTML parser keeps the first occurrence (ours).
    if (this._sentinelId) {
      parts.push(` data-n="${escapeAttr(this._sentinelId)}"`);
    }
    if (this.className) {
      parts.push(` class="${escapeAttr(this.className)}"`);
    }
    for (const [key, val] of this.attributes) {
      parts.push(` ${key}="${escapeAttr(val)}"`);
    }
    return parts.join('');
  }

  private _innerHTML(): string {
    this._recordRawTextDigest();
    if (this._innerHTMLValue) return this._innerHTMLValue;
    if (this._textContent) return escapeHtml(this._textContent);

    // For <select>, set selected on the matching <option> based on the value attribute
    if (this.tagName === 'SELECT' && this.attributes.has('value')) {
      const selectValue = this.attributes.get('value')!;
      for (const child of this.children) {
        if (child instanceof ServerElement && child.tagName === 'OPTION') {
          child.removeAttribute('selected');
          if (child.getAttribute('value') === selectValue) {
            child.setAttribute('selected', '');
          }
        }
      }
    }

    return this.children.map(c => c.toHTML()).join('');
  }
}

// Boolean HTML properties map to attribute presence. The compiler assigns
// properties for ergonomics (`el.disabled = true`), so the server shim must
// translate them back into attributes for SSR and the render manifest.
const BOOLEAN_PROPERTIES: [string, string][] = [
  ['disabled', 'disabled'],
  ['checked', 'checked'],
  ['selected', 'selected'],
  ['readOnly', 'readonly'],
  ['readonly', 'readonly'],
  ['required', 'required'],
  ['multiple', 'multiple'],
  ['hidden', 'hidden'],
  ['open', 'open'],
  ['autofocus', 'autofocus'],
  ['formNoValidate', 'formnovalidate'],
  ['formnovalidate', 'formnovalidate'],
  ['isMap', 'ismap'],
  ['ismap', 'ismap'],
  ['itemScope', 'itemscope'],
  ['itemscope', 'itemscope'],
  ['loop', 'loop'],
  ['muted', 'muted'],
  ['noValidate', 'novalidate'],
  ['novalidate', 'novalidate'],
];

for (const [prop, attr] of BOOLEAN_PROPERTIES) {
  Object.defineProperty(ServerElement.prototype, prop, {
    configurable: true,
    enumerable: false,
    get(this: ServerElement) {
      return this.hasAttribute(attr);
    },
    set(this: ServerElement, value: any) {
      this.toggleAttribute(attr, !!value);
    },
  });
}

export class ServerDocument {
  body: ServerElement;
  head: ServerElement;
  private _root: ServerElement;
  _sentinelHost: SentinelHost | null = null;
  _allowUnsafeHTML: boolean;

  constructor(allowUnsafeHTML: boolean = false) {
    this._allowUnsafeHTML = allowUnsafeHTML;
    this._root = new ServerElement('html');
    this.body = new ServerElement('body');
    this.head = new ServerElement('head');
    this._root.appendChild(this.head);
    this._root.appendChild(this.body);
  }

  createElement(tagName: string): ServerElement {
    const el = new ServerElement(tagName);
    el._allowUnsafeHTML = this._allowUnsafeHTML;
    if (this._sentinelHost) {
      el._sentinelId = this._sentinelHost.allocateSentinelId(tagName);
      el._sentinelActive = true;
      el._sentinelHost = this._sentinelHost;
    }
    return el;
  }

  createTextNode(text: string): ServerTextNode {
    return new ServerTextNode(text);
  }

  createDocumentFragment(): ServerElement {
    const frag = new ServerElement('fragment');
    frag._isFragment = true;
    return frag;
  }

  createComment(text: string): ServerComment {
    return new ServerComment(text);
  }

  createFlushPoint(): ServerElement {
    const fp = new ServerElement('flush');
    fp._isFlushPoint = true;
    return fp;
  }

  get documentElement(): ServerElement {
    return this._root;
  }

  toHTML(): string {
    return this._root.toHTML();
  }

  querySelector(_sel: string): ServerElement | null {
    return null;
  }

  getElementById(_id: string): ServerElement | null {
    return null;
  }
}

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function isVoidElement(tag: string): boolean {
  return VOID_ELEMENTS.has(tag);
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Comments cannot contain `--` or end with `-` (HTML spec), and `>` is
 *  escaped so a comment can never be closed early. */
function escapeComment(s: string): string {
  return s.replace(/--/g, '- -').replace(/-$/g, '- ').replace(/>/g, '&gt;');
}

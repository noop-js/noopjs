/**
 * @noopjs/security — the NoopJS security kernel.
 *
 * Every DOM write that can be influenced by data passes through this module.
 * The rules are intentionally small enough to audit in one sitting:
 *
 *  1. Attribute *names* are validated against a strict grammar, and inline
 *     event-handler attributes (`onclick`, …) can never be produced from data.
 *  2. Attribute *values* for security-sensitive attributes (URLs, style, id,
 *     name, meta refresh, …) are scheme-checked and, during resumption, are
 *     restored from the server's authenticated manifest rather than trusted
 *     from parsed HTML.
 *  3. Raw HTML is never accepted from data. `innerHTML` / `dangerouslySetInnerHTML`
 *     are rejected unless a build explicitly opts in.
 *  4. `target="_blank"` gets `rel="noopener noreferrer"` automatically.
 *
 * The module is dependency-free so the same code runs in the browser, the
 * server renderer, and the compiler.
 */

/** Bump when the manifest/security contract changes. */
export const SECURITY_VERSION = 2;

/** Attributes whose values are parsed as URLs and can navigate/execute. */
export const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'action',
  'background',
  'cite',
  'data',
  'formaction',
  'href',
  'longdesc',
  'manifest',
  'ping',
  'poster',
  'src',
  'usemap',
  'xlink:href',
]);

/** Attributes whose value is a comma-separated candidate list of URLs. */
export const SRCSET_ATTRIBUTES: ReadonlySet<string> = new Set([
  'imagesrcset',
  'srcset',
]);

/**
 * Attributes that are harmless as names but dangerous when an attacker can
 * choose their value. During SPA navigation the value is restored from the
 * authenticated manifest (never from parsed HTML).
 */
export const VALUE_SENSITIVE_ATTRIBUTES: ReadonlySet<string> = new Set([
  'id',
  'name',
  'for',
  'form',
  'style',
  'target',
  'rel',
  'nonce',
  'integrity',
  'crossorigin',
  'sandbox',
  'xml:base',
]);

/** Attributes that are never allowed, at any layer. */
export const FORBIDDEN_ATTRIBUTES: ReadonlySet<string> = new Set([
  'srcdoc',
  'innerhtml',
  'outerhtml',
  'insertadjacenthtml',
  'dynsrc',
  'lowsrc',
]);

/**
 * Elements whose children are raw text in the HTML parser. Their content can
 * never be produced from user data, and during navigation their text hash must
 * match the manifest.
 */
export const RAW_TEXT_TAGS: ReadonlySet<string> = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'plaintext',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);

export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  'disabled', 'checked', 'selected', 'readonly', 'required', 'multiple',
  'hidden', 'open', 'autofocus', 'formnovalidate', 'ismap', 'itemscope',
  'loop', 'muted', 'novalidate',
]);

const BOOLEAN_PROPERTY_NAMES: Record<string, string> = {
  readonly: 'readOnly',
  formnovalidate: 'formNoValidate',
  ismap: 'isMap',
  itemscope: 'itemScope',
  novalidate: 'noValidate',
};

const ATTRIBUTE_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:.-]*$/;
const FRAMEWORK_PREFIX = 'data-noop-';
const EVENT_ATTRIBUTE = /^on/i;
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;

const ALLOWED_SCHEMES: ReadonlySet<string> = new Set([
  'http',
  'https',
  'mailto',
  'tel',
  'sms',
]);

/** Dev-time warning. No-ops in production. */
export function securityWarn(message: string, ...args: unknown[]): void {
  const g = globalThis as any;
  let dev = false;
  try {
    dev = g.__NOOP_DEV === true || g.process?.env?.NODE_ENV !== 'production';
  } catch {
    dev = true;
  }
  if (dev && typeof console !== 'undefined') {
    console.warn(`[Noop:security] ${message}`, ...args);
  }
}

/**
 * The framework owns these names. Only compiler/runtime internals may emit
 * them; application data must never be able to create a provenance token,
 * handler marker or binding marker.
 */
export function isFrameworkAttributeName(name: string): boolean {
  return name === 'data-n' || name.startsWith(FRAMEWORK_PREFIX);
}

/**
 * Is this a legal, non-executable attribute name?
 * `framework: true` is reserved for the compiled/runtime internals.
 */
export function isSafeAttributeName(
  name: unknown,
  options: { framework?: boolean } = {},
): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 128) return false;
  if (!ATTRIBUTE_NAME.test(name)) return false;
  if (EVENT_ATTRIBUTE.test(name)) return false;
  if (FORBIDDEN_ATTRIBUTES.has(name.toLowerCase())) return false;
  if (name === 'data-n') return false;
  if (!options.framework && name.startsWith(FRAMEWORK_PREFIX)) return false;
  return true;
}

/**
 * Strip characters the URL parser ignores or that are used to smuggle a
 * scheme past naive checks (`java\tscript:`).
 */
function normalizeForSchemeCheck(value: string): string {
  return value.replace(/[\u0000-\u0020\u007F-\u009F]/g, '');
}

export interface URLCheckOptions {
  /** Attribute receiving the value (used for `data:` policy). */
  attribute?: string;
}

/** True when `value` may be written to a URL-bearing attribute. */
export function isSafeURL(value: unknown, options: URLCheckOptions = {}): boolean {
  if (value === null || value === undefined) return true;
  let str: string;
  try {
    str = String(value);
  } catch {
    return false;
  }
  const trimmed = str.trim();
  if (trimmed === '') return true;

  // Fragment, query, relative paths and protocol-relative URLs are fine.
  // `//host` carries no scheme and cannot execute script; the client router
  // enforces same-origin before using a URL for navigation.
  if (trimmed.startsWith('#') || trimmed.startsWith('/') || trimmed.startsWith('?') || trimmed.startsWith('.')) {
    return true;
  }

  const compact = normalizeForSchemeCheck(trimmed);
  const match = SCHEME.exec(compact);
  if (!match) return true; // relative URL, no scheme

  const scheme = match[1].toLowerCase();
  if (ALLOWED_SCHEMES.has(scheme)) return true;

  // Inline image data is allowed only where an image is expected.
  if (scheme === 'data') {
    const attr = (options.attribute || '').toLowerCase();
    if ((attr === 'src' || attr === 'poster' || attr === 'background') && DATA_IMAGE.test(compact)) {
      return true;
    }
    return false;
  }

  return false;
}

/** Validate a `srcset`-style comma-separated candidate list. */
export function isSafeSrcset(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  let str: string;
  try {
    str = String(value);
  } catch {
    return false;
  }
  const candidates = str.split(',');
  for (const candidate of candidates) {
    const url = candidate.trim().split(/\s+/)[0];
    if (url && !isSafeURL(url, { attribute: 'src' })) return false;
  }
  return true;
}

/** True when a value may be written to `name` on `tag`. */
export function isSafeAttributeValue(tag: string, name: string, value: unknown): boolean {
  const lower = name.toLowerCase();
  if (URL_ATTRIBUTES.has(lower)) return isSafeURL(value, { attribute: lower });
  if (SRCSET_ATTRIBUTES.has(lower)) return isSafeSrcset(value);
  if (lower === 'style') {
    if (value === null || value === undefined) return true;
    const css = String(value).toLowerCase().replace(/\s+/g, '');
    return !(
      css.includes('expression(') ||
      css.includes('javascript:') ||
      css.includes('-moz-binding') ||
      css.includes('behavior:')
    );
  }
  // <meta http-equiv="refresh" content="0;url=..."> is a navigation sink.
  if (tag.toLowerCase() === 'meta' && lower === 'content' && value != null) {
    const match = /(?:^|;)\s*url\s*=\s*(.+)$/i.exec(String(value));
    if (match) {
      const target = match[1].trim().replace(/^['"]|['"]$/g, '');
      return isSafeURL(target, { attribute: 'href' });
    }
  }
  return true;
}

/**
 * Does this attribute need its exact server-emitted value restored during
 * navigation? `tag` matters for attributes that are only dangerous in a
 * particular context (`content` on `<meta http-equiv>`, `nonce` on scripts).
 */
export function isValueSensitive(tag: string, name: string): boolean {
  const t = tag.toLowerCase();
  const n = name.toLowerCase();
  if (URL_ATTRIBUTES.has(n) || SRCSET_ATTRIBUTES.has(n)) return true;
  if (VALUE_SENSITIVE_ATTRIBUTES.has(n)) return true;
  if (t === 'meta' && (n === 'http-equiv' || n === 'content' || n === 'charset')) return true;
  if (t === 'iframe' && (n === 'allow' || n === 'allowfullscreen' || n === 'referrerpolicy' || n === 'csp')) return true;
  if ((t === 'a' || t === 'area' || t === 'form' || t === 'base') && (n === 'target' || n === 'rel' || n === 'href')) return true;
  if ((t === 'script' || t === 'style' || t === 'link') && (n === 'nonce' || n === 'integrity' || n === 'crossorigin')) return true;
  return false;
}

/**
 * Write an attribute only if both name and value are safe.
 * Returns true when the write happened.
 */
export function safeSetAttribute(el: Element | any, name: string, value: unknown): boolean {
  if (!isSafeAttributeName(name)) {
    securityWarn(`Blocked unsafe attribute name "${String(name)}"`);
    return false;
  }
  if (value === null || value === undefined) {
    el.removeAttribute?.(name);
    return true;
  }
  const tag = String(el.tagName || '').toLowerCase();
  if (!isSafeAttributeValue(tag, name, value)) {
    securityWarn(`Blocked unsafe value for ${tag}[${name}]`, value);
    el.removeAttribute?.(name);
    return false;
  }
  const str = String(value);
  el.setAttribute(name, str);
  applyTabnabbingGuard(el, name, str);
  return true;
}

/** Ensure `target="_blank"` links cannot reach back through `window.opener`. */
export function applyTabnabbingGuard(el: Element | any, name: string, value: string): void {
  if (name.toLowerCase() !== 'target' || value.toLowerCase() !== '_blank') return;
  if (typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') return;
  const rel = String(el.getAttribute('rel') || '');
  const tokens = new Set(rel.toLowerCase().split(/\s+/).filter(Boolean));
  if (!tokens.has('noopener')) tokens.add('noopener');
  if (!tokens.has('noreferrer')) tokens.add('noreferrer');
  el.setAttribute('rel', [...tokens].join(' '));
}

/**
 * Apply a props/spread object to a DOM element without ever creating an
 * executable sink. This is what compiled `{...props}` calls.
 *
 * - `on*` keys require function values and become `addEventListener`.
 * - `dangerouslySetInnerHTML` is always rejected here; raw HTML has its own
 *   explicit, build-time-gated path.
 * - Only own enumerable keys are read (no prototype-chain smuggling).
 */
export function applyProps(el: Element | any, props: Record<string, any> | null | undefined): void {
  if (!props || typeof props !== 'object') return;

  for (const key of Object.keys(props)) {
    if (key === 'children' || key === 'key' || key === 'ref' || key === '__noopId') continue;
    if (key === 'data-n' || key.startsWith('data-noop-')) continue;
    const value = props[key];

    if (key === 'dangerouslySetInnerHTML') {
      securityWarn('dangerouslySetInnerHTML cannot be used from a spread; use the explicit unsafeHTML() build option');
      continue;
    }

    if (EVENT_ATTRIBUTE.test(key) && key.length > 2) {
      if (typeof value === 'function') {
        const eventName = key.slice(2).toLowerCase();
        if (typeof el.addEventListener === 'function') el.addEventListener(eventName, value);
      } else if (value !== null && value !== undefined && value !== false) {
        securityWarn(`Ignored non-function event handler "${key}"`);
      }
      continue;
    }

    if (key === 'className' || key === 'class') {
      if ('className' in el) el.className = value == null ? '' : String(value);
      else safeSetAttribute(el, 'class', value == null ? '' : String(value));
      continue;
    }

    if (key === 'style') {
      if (value == null) {
        el.removeAttribute?.('style');
      } else if (typeof value === 'object') {
        const css = styleObjectToString(value);
        if (css) safeSetAttribute(el, 'style', css);
      } else {
        safeSetAttribute(el, 'style', String(value));
      }
      continue;
    }

    if (key === 'value' && 'value' in el) {
      el.value = value == null ? '' : String(value);
      continue;
    }

    if ((key === 'checked' || key === 'selected' || key === 'disabled' || key === 'readOnly') && key in el) {
      el[key] = !!value;
      continue;
    }

    safeSetAttribute(el, key, value);
  }
}

/**
 * Merge component props without allowing `__proto__`, `constructor` or
 * `prototype` keys from spread data to mutate the props object's prototype.
 * Compiled `<Child {...data} />` uses this instead of Object.assign.
 */
export function mergeProps(...sources: (Record<string, any> | null | undefined)[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of Object.keys(source)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = source[key];
    }
  }
  return out;
}

/** Set a boolean HTML attribute through its property when available. */
export function setBooleanAttribute(el: Element | any, name: string, value: unknown): void {
  const lower = String(name).toLowerCase();
  if (!BOOLEAN_ATTRIBUTES.has(lower)) {
    safeSetAttribute(el, name, value === null || value === undefined ? null : String(value));
    return;
  }
  const prop = BOOLEAN_PROPERTY_NAMES[lower] || lower;
  if (prop in el) {
    try {
      el[prop] = !!value;
      return;
    } catch {
      /* fall through to attribute */
    }
  }
  if (typeof el.toggleAttribute === 'function') el.toggleAttribute(lower, !!value);
  else if (value) el.setAttribute(lower, '');
  else el.removeAttribute(lower);
}

/** Serialize a style object using only safe property names. */
export function styleObjectToString(obj: Record<string, any>): string {
  const parts: string[] = [];
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value === null || value === undefined || value === '') continue;
    if (!/^(?:--[a-zA-Z][a-zA-Z0-9-]*|-?[a-zA-Z][a-zA-Z0-9-]*)$/.test(key)) {
      securityWarn(`Ignored invalid style property "${key}"`);
      continue;
    }
    const prop = key.startsWith('--') ? key : key.replace(/([A-Z])/g, '-$1').toLowerCase();
    const raw = String(value);
    const lower = raw.toLowerCase().replace(/\s+/g, '');
    if (lower.includes('expression(') || lower.includes('javascript:') || lower.includes('-moz-binding')) {
      securityWarn(`Ignored unsafe style value for "${key}"`);
      continue;
    }
    parts.push(`${prop}:${raw}`);
  }
  return parts.length > 0 ? parts.join(';') + ';' : '';
}

/**
 * Stable 64-bit content digest (FNV-1a lanes) used to bind raw-text element
 * content to the authenticated manifest. This is an integrity checksum, not a
 * secret: integrity comes from the manifest being server-authored.
 */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Is this candidate manifest shape acceptable? */
export function isManifestEntry(entry: unknown): entry is {
  tag: string;
  attrs: string[];
  vals?: Record<string, string>;
  text?: string;
} {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as any;
  if (typeof e.tag !== 'string' || !Array.isArray(e.attrs)) return false;
  if (e.vals !== undefined && (typeof e.vals !== 'object' || e.vals === null)) return false;
  if (e.text !== undefined && typeof e.text !== 'string') return false;
  return true;
}

export type ClientLevel = 'none' | 'resume' | 'spa' | 'full';

export interface NodeManifestEntry {
  tag: string;
  attrs: string[];
  /** Exact server-emitted values for security-sensitive attributes. */
  vals?: Record<string, string>;
  /** Content digest for raw-text elements (style, script, textarea, …). */
  text?: string;
}

export interface BindingDescriptor {
  nodeId: string;
  type: 'text' | 'attribute';
  attributeName?: string;
  signalRef: string;
  parentNodeId?: string;
  childIndex?: number;
  /** Parts of the parent's text content, with '{0}' placeholders for signal values.
   *  Only set when parent has mixed static+dynamic content (childIndex >= 1).
   *  Bootstrap uses this to reconstruct full text via string concatenation,
   *  avoiding the SSR text-node merging issue. */
  textParts?: string[];
}

export interface HandlerMeta {
  eventType: string;
  componentId: string;
  handlerIndex: number;
}

export interface SerializedState {
  signals: Record<string, any>;
  bindings: BindingDescriptor[];
  handlers: Record<string, HandlerMeta>;
  handlerSources?: Record<string, string>;
  rootId: string;
  contextValues?: Record<string, any>;
  nodeManifest?: Record<string, NodeManifestEntry>;
  /** True when the page contains an opted-in raw HTML region. */
  hasRawHtml?: boolean;
  /** Per-render, unguessable provenance namespace. */
  renderId?: string;
  /** Manifest contract version. Absent/1 is refused. */
  manifestVersion?: number;
  clientLevel?: ClientLevel;
}

import type { DesignInfo, DesignNodeInfo, DesignNodeMatch } from '../../contract.js';

/** Actions the host can ask the renderer to perform. */
type WorkerAction = 'inspect' | 'preview' | 'export' | 'import-fig' | 'patch' | 'node';

/** Formats a design export can produce. */
export type WorkerFormat = 'png' | 'svg' | 'fig' | 'html-svg' | 'tokens';

/** One request to the renderer child. */
export interface WorkerRequest {
  /** Random marker the host uses to find its response in stdout. */
  nonce: string;
  action: WorkerAction;
  source: string;
  images?: Array<{ hash: string; bytes: string }>;
  /** Longest side of a preview, in pixels. Zero means the design's own size. */
  maxSide?: number;
  format?: WorkerFormat;
  /** Base64 .fig file bytes for an import. The host read the file; the child sees no filesystem. */
  bytes?: string;
  /** The Design JSX of one layer, for a patch. Its single root replaces the layer at `targetPath` in place. */
  patch?: string;
  /** Property changes for one layer, as sent by the host. The worker validates every field. */
  changes?: unknown;
  /** The dotted index path from the page to one layer: the layer a patch replaces, or the layer to preview, export, or read. */
  targetPath?: string;
  /** The name, type, or text a node query looks for. */
  query?: string;
  /** The page a request reads or renders, by name. The first page when omitted. */
  page?: string;
}

/** One successful answer. */
export interface WorkerSuccess {
  ok: true;
  info: DesignInfo;
  images?: Array<{ hash: string; bytes: string }>;
  mediaType?: string;
  data?: string;
  width?: number;
  height?: number;
  scale?: number;
  /** The stored Design JSX an import produced. */
  source?: string;
  /** The layer name when the request rendered one node. */
  name?: string;
  /** The one layer a node read returned. */
  node?: DesignNodeInfo;
  /** The layers a node query matched, at most 50. */
  matches?: DesignNodeMatch[];
  /** Whether more layers matched than `matches` holds. */
  truncated?: boolean;
}

/** One failed answer, with a stable artifact error code. */
interface WorkerFailure {
  ok: false;
  code: string;
  message: string;
}

export type WorkerResponse = WorkerSuccess | WorkerFailure;

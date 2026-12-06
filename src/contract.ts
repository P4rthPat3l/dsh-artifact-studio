/** Wire shapes shared by the host route, the tools, and the browser client. */

export const ARTIFACT_TYPES = ['page', 'doc', 'design', 'sheet'] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/**
 * Tell an artifact type from an unknown string without widening to string[].
 * @param value a candidate type.
 * @returns whether it is a supported type.
 */
export function isArtifactType(value: unknown): value is ArtifactType {
  return ARTIFACT_TYPES.some((type) => type === value);
}

export const SCOPES = ['workspace', 'library'] as const;
export type Scope = (typeof SCOPES)[number];

/** How an artifact moves into another workspace: leave a copy, or leave this one. */
export const TRANSFER_MODES = ['copy', 'move'] as const;
export type TransferMode = (typeof TRANSFER_MODES)[number];

export const EXPORT_FORMATS = ['html', 'md', 'docx', 'png', 'svg', 'fig', 'html-svg', 'csv', 'xlsx', 'tokens'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Which exporters each type supports. */
export const FORMATS_BY_TYPE: Readonly<Record<ArtifactType, readonly ExportFormat[]>> = {
  page: ['html'],
  doc: ['md', 'docx', 'html'],
  design: ['png', 'svg', 'fig', 'html', 'html-svg', 'tokens'],
  sheet: ['csv', 'xlsx'],
};

/** Content file name inside `content/`, by type. */
export const CONTENT_FILE: Readonly<Record<ArtifactType, string>> = {
  page: 'index.html',
  doc: 'document.md',
  design: 'design.jsx',
  sheet: 'sheet.json',
};

export const ID_PATTERN = /^art_(ws|lib)_[a-z0-9]{10,32}$/;
/** A recipe id: lowercase words joined by hyphens. */
export const RECIPE_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
export const MAX_TITLE = 120;
export const MAX_LIST_LIMIT = 50;

/** Who produced a version. */
export interface VersionSource {
  origin: 'agent' | 'user';
  action: 'create' | 'update' | 'restore';
  sessionId?: string;
  restoredFrom?: number;
}

/** The authoritative metadata in `artifact.json`. */
export interface Manifest {
  schemaVersion: 1;
  id: string;
  scope: Scope;
  type: ArtifactType;
  title: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  contentFile: string;
  contentBytes: number;
  contentHash: string;
  source: VersionSource;
  /** The recipe the artifact follows: its content structure for one intent. Absent on artifacts made before recipes. */
  recipe?: string;
  generation?: GenerationSummary;
}

/** One immutable snapshot as `history` lists it. */
export interface VersionEntry {
  version: number;
  createdAt: string;
  contentHash: string;
  contentBytes: number;
  source: VersionSource;
  generation?: GenerationSummary;
}

/** One gallery row. */
export interface ListResult {
  items: Manifest[];
  total: number;
  hasMore: boolean;
  truncated: boolean;
}

/** Semantic colors shared by pages, documents, and mockups. */
export interface TokenColors {
  primary: string;
  accent: string;
  surface: string;
  text: string;
  muted: string;
  background: string;
  raised: string;
  border: string;
  control: string;
  action: string;
  actionText: string;
  focus: string;
  success: string;
  warning: string;
  danger: string;
}

export const COLOR_ROLES = [
  'primary', 'accent', 'surface', 'text', 'muted', 'background', 'raised',
  'border', 'control', 'action', 'actionText', 'focus', 'success', 'warning', 'danger',
] as const satisfies readonly (keyof TokenColors)[];

export interface DesignTokens {
  colors: TokenColors;
  /** Colors for a dark theme. A page opts in with a color-scheme meta that names dark. */
  colorsDark: TokenColors;
  typography: { fontFamily: string; displayFamily: string; monoFamily: string; scale: number[] };
  spacing: { unit: number; scale: number[] };
  radius: { sm: number; md: number; lg: number };
}

/** One targetable layer. Its path is the dotted index chain from the page. */
export type DesignOutlineRow = {
  path: string;
  name: string;
  type: string;
  /** Direct children included in the bounded outline. */
  children?: DesignOutlineRow[];
};

/** What a rendered design reports about its own scene graph. */
export interface DesignInfo {
  pages: number;
  /** The page names in source order. */
  pageNames: string[];
  nodes: number;
  types: Record<string, number>;
  fonts: string[];
  warnings: string[];
  /** The targetable layers, when the caller asked for them. */
  outline?: DesignOutlineRow[];
}

/** Properties an agent can change on one design layer. */
export interface DesignNodeChanges {
  text?: string;
  fill?: string;
  stroke?: string;
  opacity?: number;
  visible?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** One layer read from a design by its dotted path. */
export type DesignNodeInfo = {
  path: string;
  name: string;
  type: string;
  parentPath: string | null;
  parentName: string | null;
  /** The layer's axis-aligned box in page coordinates, rotation included. */
  bounds: { x: number; y: number; width: number; height: number };
  local: { x: number; y: number; width: number; height: number; rotation: number; opacity: number; visible: boolean; locked: boolean };
  layout: {
    mode: string;
    direction: string;
    gap: number;
    padding: { top: number; right: number; bottom: number; left: number };
    primaryAlign: string;
    counterAlign: string;
    positioning: string;
  };
  /** The text properties of a TEXT layer; null for every other type. */
  text: {
    characters: string;
    family: string;
    weight: number;
    size: number;
    lineHeight: number | null;
    letterSpacing: number;
    align: string;
    verticalAlign: string;
    autoResize: string;
    case: string;
    maxLines: number | null;
  } | null;
  constraints: { horizontal: string; vertical: string };
  /** One entry per fill. A gradient keeps its type, opacity, and visibility but no stops. */
  fills: Array<{ type: string; color: string | null; opacity: number; visible: boolean }>;
  strokes: Array<{ type: string; color: string | null; weight: number; align: string }>;
  effects: Array<{ type: string; radius: number; spread: number; x: number; y: number }>;
  /** How many direct children the layer has. */
  children: number;
  /** The main component's name for an INSTANCE, whose JSX serializes as a Frame. */
  componentName: string | null;
  jsx: string;
};

/** One layer a design query matched. */
export type DesignNodeMatch = {
  path: string;
  name: string;
  type: string;
};

/** One rendered preview of a design, plus the summary that came with it. */
export interface PreviewResult {
  mediaType: string;
  data: string;
  width: number;
  height: number;
  scale: number;
  info: DesignInfo;
  /** The layer name, when the preview rendered one layer. */
  name?: string;
}

/**
 * Narrow a design summary read from the wire or a cache file.
 * @param value the value.
 * @returns whether it is a design summary.
 */
export function isDesignInfo(value: unknown): value is DesignInfo {
  if (value === null || typeof value !== 'object') return false;
  const record: Record<string, unknown> = { ...value };
  return (
    typeof record.pages === 'number' &&
    Array.isArray(record.pageNames) &&
    record.pageNames.every((name) => typeof name === 'string') &&
    typeof record.nodes === 'number' &&
    record.types !== null &&
    typeof record.types === 'object' &&
    Array.isArray(record.fonts) &&
    record.fonts.every((font) => typeof font === 'string') &&
    Array.isArray(record.warnings) &&
    record.warnings.every((warning) => typeof warning === 'string') &&
    (record.outline === undefined || Array.isArray(record.outline))
  );
}

/** What `get` returns: the content and the version it came from. */
export interface ArtifactPayload {
  manifest: Manifest;
  content: string;
  version: number;
  generation?: GenerationSummary;
  /** The compiled summary of a design, when the read could produce one. */
  designInfo?: DesignInfo;
}

/** What the route `export` endpoint returns; the browser turns `data` into a download. */
export interface ExportedFile {
  path: string;
  bytes: number;
  fileName: string;
  mediaType: string;
  data: string;
}

/**
 * Narrow a version source read from disk or the wire.
 * @param value the parsed value.
 * @returns whether it is a version source.
 */
export function isVersionSource(value: unknown): value is VersionSource {
  if (value === null || typeof value !== 'object') return false;
  const origin = 'origin' in value ? value.origin : undefined;
  const action = 'action' in value ? value.action : undefined;
  return (
    (origin === 'agent' || origin === 'user') &&
    (action === 'create' || action === 'update' || action === 'restore')
  );
}

/**
 * Narrow a manifest read from disk or the wire.
 * @param value the parsed value.
 * @returns whether it is a manifest.
 */
export function isManifest(value: unknown): value is Manifest {
  if (value === null || typeof value !== 'object') return false;
  const record: Record<string, unknown> = { ...value };
  return (
    record.schemaVersion === 1 &&
    typeof record.id === 'string' &&
    ID_PATTERN.test(record.id) &&
    (record.scope === 'workspace' || record.scope === 'library') &&
    typeof record.type === 'string' &&
    isArtifactType(record.type) &&
    typeof record.title === 'string' &&
    typeof record.createdAt === 'string' &&
    typeof record.updatedAt === 'string' &&
    typeof record.version === 'number' &&
    Number.isInteger(record.version) &&
    record.version >= 1 &&
    typeof record.contentFile === 'string' &&
    typeof record.contentBytes === 'number' &&
    typeof record.contentHash === 'string' &&
    isVersionSource(record.source) &&
    (record.recipe === undefined || (typeof record.recipe === 'string' && RECIPE_PATTERN.test(record.recipe))) &&
    (record.generation === undefined || isGenerationSummary(record.generation))
  );
}

const ADDRESS_PREFIX = 'dsh-resource://artifact/';

/** The root attribute that selects the dark token colors. */
export const THEME_ATTRIBUTE = 'data-artifact-theme';

/** How a composed page picks its colors: the light set, the dark set, or the viewer's system setting. */
export type PageTheme = 'light' | 'dark' | 'auto';

/** One artifact address split into its parts. */
export type ArtifactAddress =
  | { scope: 'workspace'; workspaceId: string; id: string }
  | { scope: 'library'; id: string };

/**
 * Build the tab address of an artifact.
 * @param address the scope, workspace, and id.
 * @returns the `dsh-resource://artifact/...` address.
 */
export function formatArtifactAddress(address: ArtifactAddress): string {
  return address.scope === 'workspace'
    ? `${ADDRESS_PREFIX}workspace/${encodeURIComponent(address.workspaceId)}/${address.id}`
    : `${ADDRESS_PREFIX}library/${address.id}`;
}

/**
 * Read an artifact address.
 * @param value a candidate address.
 * @returns the parts, or undefined when the value is not an artifact address.
 */
export function parseArtifactAddress(value: string | null | undefined): ArtifactAddress | undefined {
  if (typeof value !== 'string' || !value.startsWith(ADDRESS_PREFIX)) return undefined;
  const parts = value.slice(ADDRESS_PREFIX.length).split('/');
  if (parts[0] === 'library' && parts.length === 2) {
    const id = parts[1] ?? '';
    return ID_PATTERN.test(id) && id.startsWith('art_lib_') ? { scope: 'library', id } : undefined;
  }
  if (parts[0] === 'workspace' && parts.length === 3) {
    const id = parts[2] ?? '';
    let workspaceId: string;
    try {
      workspaceId = decodeURIComponent(parts[1] ?? '');
    } catch {
      return undefined;
    }
    if (workspaceId === '' || !ID_PATTERN.test(id) || !id.startsWith('art_ws_')) return undefined;
    return { scope: 'workspace', workspaceId, id };
  }
  return undefined;
}

/**
 * The scope an id belongs to, read from its prefix.
 * @param id an artifact id.
 * @returns the scope, or undefined for a malformed id.
 */
export function scopeOfId(id: string): Scope | undefined {
  if (!ID_PATTERN.test(id)) return undefined;
  return id.startsWith('art_ws_') ? 'workspace' : 'library';
}

/** The one built-in token set: readable in both themes and offline. */
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif';
export const DEFAULT_TOKENS: DesignTokens = {
  colors: {
    primary: '#3a6ad6', accent: '#4176e6', surface: '#ffffff', text: '#0f1115', muted: '#61666b',
    background: '#ffffff', raised: '#f5f6f7', border: '#e5e5e5', control: '#81858c',
    action: '#0f1115', actionText: '#ffffff', focus: '#4176e6',
    success: '#15803d', warning: '#b45309', danger: '#c81e1e',
  },
  colorsDark: {
    primary: '#7aaaff', accent: '#7aaaff', surface: '#232324', text: '#f9fafb', muted: '#cfd3d6',
    background: '#151517', raised: '#2c2c2e', border: '#3b3b3d', control: '#81858c',
    action: '#f9fafb', actionText: '#0f1115', focus: '#7aaaff',
    success: '#4ed17e', warning: '#f7ad31', danger: '#f87171',
  },
  typography: {
    fontFamily: SANS,
    displayFamily: SANS,
    monoFamily: '"SF Mono", "JetBrains Mono", "Fira Code", Consolas, "Liberation Mono", Menlo, Courier, monospace',
    scale: [12, 14, 16, 20, 24, 32, 40],
  },
  spacing: { unit: 4, scale: [4, 8, 12, 16, 24, 32, 48] },
  radius: { sm: 8, md: 12, lg: 16 },
};

/** Map JSON role names to the CSS naming convention. */
function colorProperty(role: keyof TokenColors): string {
  return `--artifact-color-` + role.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
}

/**
 * Turn tokens into CSS custom properties on `:root`.
 * @param tokens the design tokens.
 * @returns a CSS rule.
 */
export function tokensToCss(tokens: DesignTokens): string {
  const lines: string[] = [];
  for (const role of COLOR_ROLES) lines.push(`${colorProperty(role)}: ${tokens.colors[role]};`);
  lines.push(`--artifact-font-family: ${tokens.typography.fontFamily};`);
  lines.push(`--artifact-font-display: ${tokens.typography.displayFamily};`);
  lines.push(`--artifact-font-mono: ${tokens.typography.monoFamily};`);
  tokens.typography.scale.forEach((size, index) => lines.push(`--artifact-font-size-${index}: ${size}px;`));
  lines.push(`--artifact-space-unit: ${tokens.spacing.unit}px;`);
  tokens.spacing.scale.forEach((size, index) => lines.push(`--artifact-space-${index}: ${size}px;`));
  for (const [key, value] of Object.entries(tokens.radius)) lines.push(`--artifact-radius-${key}: ${value}px;`);
  const dark = COLOR_ROLES.map((role) => `${colorProperty(role)}: ${tokens.colorsDark[role]};`).join('\n  ');
  return [
    `:root {\n  ${lines.join('\n  ')}\n}`,
    `:root[${THEME_ATTRIBUTE}="dark"] {\n  color-scheme: dark;\n  ${dark}\n}`,
    `@media (prefers-color-scheme: dark) {\n  :root[${THEME_ATTRIBUTE}="auto"] {\n    color-scheme: dark;\n    ${dark.replace(/\n  /g, '\n    ')}\n  }\n}`,
  ].join('\n');
}

/**
 * The token variables as a style object for one theme, for surfaces the plugin
 * draws itself instead of a frame.
 * @param tokens the design tokens.
 * @param dark whether to use the dark colors.
 * @returns custom property names and values.
 */
export function tokenVariables(tokens: DesignTokens, dark: boolean): Record<string, string> {
  const colors = dark ? tokens.colorsDark : tokens.colors;
  const vars: Record<string, string> = {
    '--artifact-font-family': tokens.typography.fontFamily,
    '--artifact-font-display': tokens.typography.displayFamily,
    '--artifact-font-mono': tokens.typography.monoFamily,
  };
  for (const role of COLOR_ROLES) vars[colorProperty(role)] = colors[role];
  tokens.typography.scale.forEach((size, index) => { vars[`--artifact-font-size-${index}`] = `${size}px`; });
  tokens.spacing.scale.forEach((size, index) => { vars[`--artifact-space-${index}`] = `${size}px`; });
  for (const [key, value] of Object.entries(tokens.radius)) vars[`--artifact-radius-${key}`] = `${value}px`;
  return vars;
}

export const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

/** The bounded summary of the generation a version pinned. */
export interface GenerationSummary {
  hash: string;
  bytes: number;
  recipe: string | null;
  kit: string | null;
}

export function isGenerationSummary(value: unknown): value is GenerationSummary {
  if (value === null || typeof value !== 'object') return false;
  const row: Record<string, unknown> = { ...value };
  return typeof row.hash === 'string' && DIGEST_PATTERN.test(row.hash)
    && typeof row.bytes === 'number' && Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= 65536
    && (row.recipe === null || typeof row.recipe === 'string' && RECIPE_PATTERN.test(row.recipe))
    && (row.kit === null || typeof row.kit === 'string' && row.kit.length <= 20);
}

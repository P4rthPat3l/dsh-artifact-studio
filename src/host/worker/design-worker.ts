import { selectImportImages } from './import-images.js';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import { SceneGraph, getAxisAlignedWorldBounds } from '@open-pencil/scene-graph';
import type { Effect, Fill, SceneNode, Stroke } from '@open-pencil/scene-graph';
import { designJSXRenderer } from '@open-pencil/core/design-jsx';
import { fontManager } from '@open-pencil/core/text';
import { createLinter } from '@open-pencil/core/lint';
import { computeContentBounds, headlessRenderNodes, initCanvasKit } from '@open-pencil/core/io/formats/raster';
import { SkiaRenderer } from '@open-pencil/core/canvas';
import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg';
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig';
import { sceneNodeToJSX, selectionToJSX } from '@open-pencil/design-jsx';
import { getTextMeasurer, installTextMeasurer, layoutAuthoredNodes } from '@open-pencil/core/layout';
import type { DesignInfo, DesignNodeInfo, DesignNodeMatch, DesignOutlineRow } from '../../contract.js';
import { BUNDLED_FAMILIES, aliasUnbundledFamilies } from '../../fonts.js';
import { withFillAlpha } from '../../svg-fills.js';
import { designTokenDocument } from '../../design-tokens.js';
import type { TokenUsage } from '../../design-tokens.js';
import { joinDesignPages, splitDesignPages } from '../../design-pages.js';
import type { DesignSection } from '../../design-pages.js';
import { bundledIconProvider } from '../../icon-set.js';
import { descendants, isNodeVisible } from '../../scene-walk.js';
import { buildPageModel, colorHex } from './page-model.js';
import type { WorkerRequest, WorkerResponse } from './protocol.js';

/** The Roboto faces the package ships, by style. */
const EXTRA_FONTS: ReadonlyArray<readonly [string, string]> = [
  ['Regular', 'Roboto-Regular.woff2'],
  ['Medium', 'Roboto-Medium.woff2'],
  ['Bold', 'Roboto-Bold.woff2'],
];

/**
 * Load the extra bundled faces into the font manager before anything compiles.
 * The engine's own manifest only knows Inter and Noto, so a family is added here.
 */
async function loadExtraFonts(): Promise<void> {
  for (const [style, file] of EXTRA_FONTS) {
    const bytes = await fs.readFile(new URL('../../../assets/fonts/' + file, import.meta.url));
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    fontManager.markLoaded('Roboto', style, copy.buffer);
  }
}

/**
 * Lay text out with the renderer's own measurements. The engine cannot parse its
 * fonts through Node's module shape, so without a measurer every text box is
 * 0.6 × font size per character. That reports a correct mockup as overflowed and
 * gives every preview the wrong text height, while the panel, which measures with
 * CanvasKit, disagrees.
 */
async function installLayoutMeasurer(): Promise<void> {
  const canvasKit = await initCanvasKit();
  const surface = canvasKit.MakeSurface(1, 1);
  if (surface === null) throw new Error('The design renderer could not create a surface.');
  const renderer = new SkiaRenderer(canvasKit, surface);
  renderer.viewportWidth = 1;
  renderer.viewportHeight = 1;
  renderer.dpr = 1;
  await renderer.loadFonts();
  installTextMeasurer((node, maxWidth) => renderer.measureTextNode(node, maxWidth));
}

/**
 * Read one bundled Inter face, used to draw a family the package does not ship.
 * @param file the file name under assets/fonts.
 * @returns the bytes.
 */
async function readBundledFace(file: string): Promise<ArrayBuffer> {
  const bytes = await fs.readFile(new URL('../../../assets/fonts/' + file, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/** The bundled Material Design Icons set, read on the first icon. */
const { renderJSX } = designJSXRenderer(
  bundledIconProvider(async () => JSON.parse(await fs.readFile(new URL('../../../assets/icons.json', import.meta.url), 'utf8'))),
);

interface Compiled {
  graph: SceneGraph;
  pages: SceneNode[];
  page: SceneNode;
  marked: boolean;
  renderWarnings: string[];
}

/**
 * The message of a thrown value.
 * @param error the value.
 * @returns its message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Compile a source into a graph with one engine page per page section, keeping the
 * renderer's warnings about ignored props and helper options.
 * @param source the Design JSX source.
 * @param images the referenced image bytes.
 * @param pageName the page to select by name; the first page when omitted.
 * @returns the graph, its pages, the selected page, and warnings.
 */
async function compile(source: string, images: Array<{ hash: string; bytes: string }> = [], pageName?: string): Promise<Compiled> {
  const graph = new SceneGraph();
  for (const image of images) graph.images.set(image.hash, Buffer.from(image.bytes, 'base64'));
  const sections = splitDesignPages(source);
  const marked = sections.some((section) => section.name !== null);
  const renderWarnings: string[] = [];
  for (const [index, section] of sections.entries()) {
    const page = index === 0 ? graph.getPages()[0] : graph.addPage(section.name ?? 'Page ' + String(index + 1));
    if (page === undefined) throw new Error('The design has no page.');
    if (index === 0 && section.name !== null) graph.updateNode(page.id, { name: section.name });
    const results = await renderJSX(graph, section.source, { parentId: page.id });
    for (const result of results) {
      for (const warning of result.warnings ?? []) {
        if (!renderWarnings.includes(warning)) renderWarnings.push(warning);
      }
    }
  }
  const pages = graph.getPages();
  const page = pageName === undefined ? pages[0] : pages.find((candidate) => candidate.name === pageName);
  if (page === undefined) {
    throw new Error('Page "' + String(pageName) + '" does not exist. Pages: ' + pages.map((candidate) => candidate.name).join(', ') + '.');
  }
  return { graph, pages, page, marked, renderWarnings };
}

/**
 * The stored source of every page in order, with page markers when the design has more than one page.
 * @param compiled the compiled design.
 * @returns the Design JSX, or null when a page serialized to nothing.
 */
function serializeDesign(compiled: Compiled): string | null {
  const sections: DesignSection[] = [];
  for (const page of compiled.pages) {
    const source = selectionToJSX(page.childIds, compiled.graph);
    if (source === null) return null;
    sections.push({ name: compiled.marked ? page.name : null, source });
  }
  return joinDesignPages(sections);
}

/** The most rows an outline carries, with shallower layers listed first. */
const OUTLINE_ROWS = 120;

/**
 * List targetable layers by depth so a busy screen cannot hide its siblings.
 * Paths use the original child indexes so they still resolve when capped.
 * @param graph the graph.
 * @param page the page node.
 * @returns the outline rows.
 */
function outlineOf(graph: SceneGraph, page: SceneNode): DesignOutlineRow[] {
  const rows: DesignOutlineRow[] = [];
  const queue = [{ node: page, path: '', rows }];
  let budget = OUTLINE_ROWS;
  for (const parent of queue) {
    if (budget === 0) break;
    for (const [index, childId] of parent.node.childIds.entries()) {
      if (budget === 0) break;
      const node = graph.getNode(childId);
      if (node === undefined) continue;
      budget -= 1;
      const path = parent.path === '' ? String(index) : parent.path + '.' + String(index);
      const row: DesignOutlineRow = { path, name: node.name, type: String(node.type) };
      parent.rows.push(row);
      if (node.childIds.length > 0) {
        row.children = [];
        queue.push({ node, path, rows: row.children });
      }
    }
  }
  return rows;
}

/**
 * Whether the design holds component instances or sets, which the JSX writer
 * downgrades to plain frames on a save. A patch re-serializes the whole design.
 * @param graph the graph.
 * @param page the page node.
 * @returns whether an instance-like node exists.
 */
function hasInstanceLike(graph: SceneGraph, page: SceneNode): boolean {
  return descendants(graph, page).some((node) => node.type === 'INSTANCE' || node.type === 'COMPONENT_SET');
}

/**
 * The first LIMIT warnings, with one line counting the rest.
 * @param lines the warnings.
 * @param noun what the rest are, in the closing line.
 * @returns the capped warnings.
 */
function capWarnings(lines: readonly string[], noun: string): string[] {
  const LIMIT = 12;
  const kept = lines.slice(0, LIMIT);
  const rest = lines.length - kept.length;
  return rest > 0 ? [...kept, `And ${rest} more ${noun}.`] : [...kept];
}

/**
 * Every node below a page, depth first.
 * @param graph the graph.
 * @param page the page node.
 * @returns the nodes.
 */
/**
 * The failure a compile or patch render produced, with guidance where the
 * engine message names a limitation the model can act on.
 * @param error the thrown value.
 * @returns the failure response.
 */
function compileFailure(error: unknown): WorkerResponse {
  const message = messageOf(error);
  const missing = /^Icon "([^"]+)" not found$/.exec(message);
  if (missing !== null) {
    return { ok: false, code: 'artifact/design-icon-not-found', message: 'The bundled mdi set has no "' + (missing[1] ?? '') + '". Use a name from the mdi set.' };
  }
  if (/^Icon set "[^"]+" is not bundled\./.test(message)) {
    return { ok: false, code: 'artifact/design-icon-not-found', message };
  }
  if (/^Variable "[^"]+" not found$/.test(message)) {
    return {
      ok: false,
      code: 'artifact/design-variable',
      message: 'Design JSX cannot create variables; designVar() and defineVars() only reference variables the document already has, which a .fig import may carry. Use literal colors instead.',
    };
  }
  return { ok: false, code: 'artifact/design-invalid', message };
}

/**
 * The highest design-lint severities, as the summary's warnings.
 * Info rules stay out: token adoption and structure hygiene are suggestions.
 * min-text-size stays out too: mockups legitimately carry small labels as content.
 * A lint failure must never block saving, so any throw returns nothing.
 * @param graph the compiled graph.
 * @returns the warnings.
 */
function lintWarnings(graph: SceneGraph): string[] {
  try {
    const result = createLinter({ preset: 'recommended' }).lintGraph(graph);
    const relevant = result.messages.filter((message) => {
      if (message.severity !== 'error' && message.severity !== 'warning') return false;
      if (message.ruleId === 'min-text-size') return false;
      const node = graph.getNode(message.nodeId);
      return node !== undefined && isNodeVisible(graph, node);
    });
    return capWarnings(relevant.map((message) => `Design issue, ${message.nodePath.join(' / ')}: ${message.message}`), 'design issues');
  } catch {
    return [];
  }
}

/**
 * Count the design's nodes, record its types and fonts, and warn about
 * families the engine cannot load, ignored authoring options, lint issues, and
 * layout the engine does not lint.
 * @param graph the graph.
 * @param pages every page of the design.
 * @param page the selected page, whose outline is listed.
 * @param renderWarnings the renderer's own warnings about the source.
 * @returns the summary.
 */
function summarize(graph: SceneGraph, pages: readonly SceneNode[], page: SceneNode, renderWarnings: readonly string[]): DesignInfo {
  const nodes = pages.flatMap((candidate) => descendants(graph, candidate));
  const types: Record<string, number> = {};
  const fonts = new Set<string>();
  for (const node of nodes) {
    const type = String(node.type);
    types[type] = (types[type] ?? 0) + 1;
    if (isNodeVisible(graph, node) && typeof node.fontFamily === 'string' && node.fontFamily.trim() !== '') fonts.add(node.fontFamily.trim());
  }
  const sorted = [...fonts].sort();
  const warnings = sorted
    .filter((family) => !BUNDLED_FAMILIES.has(family))
    .map((family) => `Font "${family}" is not bundled; the mockup draws it in Inter. Use Inter, Roboto, or Noto Naskh Arabic for the face you want.`);
  return {
    pages: pages.length,
    pageNames: pages.map((candidate) => candidate.name),
    nodes: nodes.length,
    types,
    fonts: sorted,
    outline: outlineOf(graph, page),
    warnings: [
      ...warnings,
      ...capWarnings([...new Set(nodes.flatMap((node) => node.fills.filter((fill) => fill.type === 'IMAGE' && fill.imageHash && !graph.images.has(fill.imageHash)).map((fill) => 'Image asset ' + fill.imageHash + ' is not stored; add it with artifact_asset')))].sort(), 'missing images'),
      ...capWarnings(renderWarnings, 'render warnings'),
      ...lintWarnings(graph),
      ...capWarnings(pages.flatMap((candidate) => layoutWarnings(graph, candidate)), 'layout issues'),
    ],
  };
}

/**
 * Convert a .fig file into stored Design JSX: the first page that holds elements,
 * serialized like the panel's own save path. Non-empty pages after it are named
 * in warnings, because the stored mockup keeps one page.
 * @param bytes64 the base64 file bytes the host read.
 * @returns the response.
 */
async function handleImport(bytes64: string): Promise<WorkerResponse> {
  const bytes = Buffer.from(bytes64, 'base64');
  if (bytes.byteLength === 0) {
    return { ok: false, code: 'artifact/bad-request', message: 'The import received no .fig bytes.' };
  }
  const view = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let graph: SceneGraph;
  try {
    graph = await parseFigFile(view, { populate: 'all' });
  } catch (error) {
    return { ok: false, code: 'artifact/bad-request', message: 'The file is not a readable .fig document: ' + messageOf(error) };
  }
  const pages = graph.getPages().filter((candidate) => candidate.childIds.length > 0);
  const [first] = pages;
  if (first === undefined) {
    return { ok: false, code: 'artifact/bad-request', message: 'The file has no page with elements. Draw the mockup in Figma before exporting it.' };
  }
  const marked = pages.length > 1;
  const sections: DesignSection[] = [];
  for (const page of pages) {
    const source = selectionToJSX(page.childIds, graph);
    if (source === null) return { ok: false, code: 'artifact/design-render-failed', message: 'The design produced no source.' };
    sections.push({ name: marked ? page.name : null, source });
  }
  const names = sections.map((section) => section.name);
  if (new Set(names).size !== names.length) {
    return { ok: false, code: 'artifact/bad-request', message: 'Two pages in the file share a name. Rename one in the design app before exporting it.' };
  }
  const source = joinDesignPages(sections);
  const info = summarize(graph, pages, first, []);
  const selected = selectImportImages(graph.images);
  if (selected.skippedImages > 0) info.warnings.push('Skipped ' + selected.skippedImages + ' image(s) over the 5 MiB per-image or 20 MiB total limit.');
  return { ok: true, info, source, images: selected.images.map(([hash, data]) => ({ hash, bytes: Buffer.from(data).toString('base64') })) };
}

/**
 * The layer at a dotted index path from the page, or undefined when any step
 * is out of range or the path is not a chain of whole numbers.
 * @param graph the graph.
 * @param page the page node.
 * @param path the dotted path, such as "0.1".
 * @returns the node, or undefined.
 */
function nodeAtPath(graph: SceneGraph, page: SceneNode, path: string): SceneNode | undefined {
  const parts = path.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length === 0 || parts.some((part) => !Number.isInteger(part) || part < 0)) return undefined;
  let node = page;
  for (const part of parts) {
    const child = graph.getNode(node.childIds[part] ?? '');
    if (child === undefined) return undefined;
    node = child;
  }
  return node;
}


/**
 * A paint as a node read reports it: a solid keeps its hex, and a gradient
 * carries no stops.
 * @param paint the engine paint.
 * @returns the summary.
 */
function paintOf(paint: Fill): DesignNodeInfo['fills'][number] {
  return {
    type: String(paint.type),
    color: paint.type === 'SOLID' ? colorHex(paint.color) : null,
    opacity: paint.opacity,
    visible: paint.visible,
  };
}

/**
 * A stroke as a node read reports it.
 * @param stroke the engine stroke.
 * @returns the summary.
 */
function strokeOf(stroke: Stroke): DesignNodeInfo['strokes'][number] {
  return {
    type: String(stroke.type),
    color: stroke.type === 'SOLID' ? colorHex(stroke.color) : null,
    weight: stroke.weight,
    align: String(stroke.align),
  };
}

/**
 * An effect as a node read reports it.
 * @param effect the engine effect.
 * @returns the summary.
 */
function effectOf(effect: Effect): DesignNodeInfo['effects'][number] {
  return {
    type: String(effect.type),
    radius: effect.radius,
    spread: effect.spread,
    x: effect.offset.x,
    y: effect.offset.y,
  };
}

/**
 * Every layer below the page with the dotted path that reaches it.
 * @param graph the graph.
 * @param page the page node.
 * @returns the layers in page order.
 */
function layeredNodes(graph: SceneGraph, page: SceneNode): Array<{ node: SceneNode; path: string }> {
  const layers: Array<{ node: SceneNode; path: string }> = [];
  const queue = [{ node: page, path: '' }];
  for (const parent of queue) {
    for (const [index, id] of parent.node.childIds.entries()) {
      const node = graph.getNode(id);
      if (node === undefined) continue;
      const path = parent.path === '' ? String(index) : parent.path + '.' + String(index);
      layers.push({ node, path });
      queue.push({ node, path });
    }
  }
  return layers;
}

/**
 * Whether a layer answers a query: a name or text substring, or its exact type.
 * @param node the layer.
 * @param needle the lowercased query.
 * @returns whether it matches.
 */
function matchesQuery(node: SceneNode, needle: string): boolean {
  if (node.name.toLowerCase().includes(needle)) return true;
  if (String(node.type).toLowerCase() === needle) return true;
  return node.type === 'TEXT' && node.text.toLowerCase().includes(needle);
}

/**
 * One layer's readable summary, bounded to what a revision needs: no engine
 * properties, paint stops, or child nodes beyond their counts.
 * @param graph the graph.
 * @param page the page node.
 * @param node the layer.
 * @param path the layer's dotted path.
 * @returns the summary.
 */
function nodeInfo(graph: SceneGraph, page: SceneNode, node: SceneNode, path: string): DesignNodeInfo {
  const bounds = getAxisAlignedWorldBounds(node, graph);
  const parent = node.parentId === null ? undefined : graph.getNode(node.parentId);
  const isTopLevel = parent === undefined || parent.id === page.id;
  const component = node.type === 'INSTANCE' ? graph.getMainComponent(node.id) : undefined;
  return {
    path,
    name: node.name,
    type: String(node.type),
    parentPath: isTopLevel ? null : path.slice(0, path.lastIndexOf('.')),
    parentName: isTopLevel || parent === undefined ? null : parent.name,
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    local: {
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      rotation: node.rotation,
      opacity: node.opacity,
      visible: node.visible,
      locked: node.locked,
    },
    layout: {
      mode: String(node.layoutMode),
      direction: node.layoutDirection,
      gap: node.itemSpacing,
      padding: { top: node.paddingTop, right: node.paddingRight, bottom: node.paddingBottom, left: node.paddingLeft },
      primaryAlign: String(node.primaryAxisAlign),
      counterAlign: String(node.counterAxisAlign),
      positioning: String(node.layoutPositioning),
    },
    text: node.type === 'TEXT'
      ? {
          characters: node.text,
          family: node.fontFamily,
          weight: node.fontWeight,
          size: node.fontSize,
          lineHeight: node.lineHeight,
          letterSpacing: node.letterSpacing,
          align: String(node.textAlignHorizontal),
          verticalAlign: String(node.textAlignVertical),
          autoResize: String(node.textAutoResize),
          case: String(node.textCase),
          maxLines: node.maxLines,
        }
      : null,
    constraints: { horizontal: String(node.horizontalConstraint), vertical: String(node.verticalConstraint) },
    fills: node.fills.map(paintOf),
    strokes: node.strokes.map(strokeOf),
    effects: node.effects.map(effectOf),
    children: node.childIds.length,
    componentName: component?.name ?? null,
    jsx: sceneNodeToJSX(node.id, graph),
  };
}

/**
 * Apply one patch to a compiled design and return the stored source that
 * results. The patch renders beside its target with layout deferred, takes the
 * target's place in its parent's child order, and the target is deleted before
 * layout, in the same order the engine's own preview stage uses.
 * @param source the stored Design JSX source.
 * @param request the patch action and its target.
 * @returns the response.
 */
async function handlePatch(source: string, request: WorkerRequest): Promise<WorkerResponse> {
  const patch = request.patch;
  const changes = request.changes;
  const targetPath = request.targetPath ?? '';
  if ((patch === undefined) === (changes === undefined) || targetPath === '' || (patch !== undefined && patch.trim() === '')) {
    return { ok: false, code: 'artifact/bad-request', message: 'Send a targetPath and exactly one of patch or changes.' };
  }
  let compiled: Compiled;
  try {
    compiled = await compile(source, request.images, request.page);
  } catch (error) {
    return compileFailure(error);
  }
  if (compiled.pages.some((candidate) => hasInstanceLike(compiled.graph, candidate))) {
    return {
      ok: false,
      code: 'artifact/design-instances',
      message: 'This design holds component instances, and a patch save would downgrade them to plain frames. Send the complete source through artifact_update instead.',
    };
  }
  const target = nodeAtPath(compiled.graph, compiled.page, targetPath);
  if (target === undefined) {
    return { ok: false, code: 'artifact/bad-request', message: 'Patch path "' + targetPath + '" does not exist in the current design. Read it again for a fresh outline.' };
  }
  const parentId = target.parentId;
  if (parentId === null) {
    return { ok: false, code: 'artifact/bad-request', message: 'Patch path "' + targetPath + '" has no parent.' };
  }
  const parent = compiled.graph.getNode(parentId);
  if (parent === undefined) {
    return { ok: false, code: 'artifact/bad-request', message: 'Patch path "' + targetPath + '" has no parent.' };
  }
  if (changes !== undefined) {
    if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
      return { ok: false, code: 'artifact/bad-request', message: 'changes must be an object.' };
    }
    const fail = (field: string, reason: string): WorkerResponse => ({
      ok: false, code: 'artifact/bad-request',
      message: 'Layer "' + target.name + '" at ' + targetPath + ': ' + field + ' ' + reason + ". Send that layer's JSX through patch.",
    });
    const values: Record<string, unknown> = { ...changes };
    const entries = Object.entries(values);
    if (entries.length === 0) return fail('changes', 'must not be empty');
    const fields: Partial<SceneNode> = {};
    const color = (hex: string, previous: { r: number; g: number; b: number; a: number }) => ({
      ...previous, r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255,
    });
    for (const [key, value] of entries) {
      if (key === 'text') {
        if (typeof value !== 'string' || value === '') return fail(key, 'must be a non-empty string');
        if (target.type !== 'TEXT') return fail(key, 'requires a TEXT layer');
        if (target.styleRuns.length > 0) return fail(key, 'cannot replace styled text runs');
        fields.text = value;
      } else if (key === 'fill') {
        if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return fail(key, 'must be a #rrggbb color');
        const fill = target.fills[0];
        if (target.fills.length !== 1 || fill?.type !== 'SOLID') return fail(key, 'requires exactly one solid paint');
        fields.fills = [{ ...fill, color: color(value, fill.color) }];
      } else if (key === 'stroke') {
        if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return fail(key, 'must be a #rrggbb color');
        const stroke = target.strokes[0];
        if (target.strokes.length !== 1 || stroke?.type !== 'SOLID') return fail(key, 'requires exactly one solid paint');
        fields.strokes = [{ ...stroke, color: color(value, stroke.color) }];
      } else if (key === 'visible') {
        if (typeof value !== 'boolean') return fail(key, 'must be boolean');
        fields.visible = value;
      } else if (key === 'opacity' || key === 'x' || key === 'y' || key === 'width' || key === 'height') {
        if (typeof value !== 'number' || !Number.isFinite(value)) return fail(key, 'must be finite');
        if (key === 'opacity' && (value < 0 || value > 1)) return fail(key, 'must be between 0 and 1');
        if ((key === 'x' || key === 'y') && parent.layoutMode !== 'NONE' && target.layoutPositioning !== 'ABSOLUTE') return fail(key, 'is owned by the parent layout');
        if (key === 'width' || key === 'height') {
          if (value <= 0) return fail(key, 'must be positive');
          if (target.type === 'TEXT') return fail(key, 'cannot size a TEXT layer');
          if (parent.layoutMode !== 'NONE') return fail(key, 'is owned by the parent layout');
          const hugs = target.layoutMode === 'HORIZONTAL' ? (key === 'width' ? target.primaryAxisSizing : target.counterAxisSizing) === 'HUG'
            : target.layoutMode === 'VERTICAL' ? (key === 'height' ? target.primaryAxisSizing : target.counterAxisSizing) === 'HUG'
            : target.layoutMode === 'GRID' && key === 'height' && target.gridTemplateRows.length === 0;
          if (hugs) return fail(key, 'is recomputed by the layer layout');
          if (key === 'width') fields.width = value;
          else fields.height = value;
        } else if (key === 'opacity') fields.opacity = value;
        else if (key === 'x') fields.x = value;
        else if (key === 'y') fields.y = value;
      } else return fail(key, 'is not supported');
    }
    if (!sceneNodeToJSX(target.id, compiled.graph)) return fail('changes', 'cannot serialize this layer');
    compiled.graph.updateNode(target.id, fields);
    layoutAuthoredNodes(compiled.graph, [target.id]);
    const next = serializeDesign(compiled);
    if (next === null) return { ok: false, code: 'artifact/design-render-failed', message: 'The patched design produced no source.' };
    return { ok: true, source: next, info: summarize(compiled.graph, compiled.pages, compiled.page, compiled.renderWarnings) };
  }
  if (patch === undefined) return { ok: false, code: 'artifact/bad-request', message: 'A patch needs JSX.' };
  const index = parent.childIds.indexOf(target.id);
  let results;
  try {
    results = await renderJSX(compiled.graph, patch, { parentId, deferLayout: true });
  } catch (error) {
    return compileFailure(error);
  }
  if (results.length !== 1) {
    return { ok: false, code: 'artifact/bad-request', message: 'A patch must hold exactly one top-level element; this one rendered ' + String(results.length) + '.' };
  }
  const newId = results[0]?.id;
  if (newId === undefined) {
    return { ok: false, code: 'artifact/design-render-failed', message: 'The patch produced no layer.' };
  }
  const patchWarnings: string[] = [];
  for (const result of results) {
    for (const warning of result.warnings ?? []) {
      if (!patchWarnings.includes(warning)) patchWarnings.push(warning);
    }
  }
  compiled.graph.reorderChild(newId, parentId, index);
  compiled.graph.deleteNode(target.id);
  layoutAuthoredNodes(compiled.graph, [newId]);
  const next = serializeDesign(compiled);
  if (next === null) {
    return { ok: false, code: 'artifact/design-render-failed', message: 'The patched design produced no source.' };
  }
  const info = summarize(compiled.graph, compiled.pages, compiled.page, patchWarnings);
  return { ok: true, info, source: next };
}

/** A box in page coordinates. */
interface PageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A text layer's opening words, for a warning that has to name the layer.
 * @param node the text node.
 * @returns the label.
 */
function textLabel(node: SceneNode): string {
  const text = String(node.text ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') return '(empty)';
  return text.length > 40 ? text.slice(0, 40) + '...' : text;
}

/**
 * What the layout gets wrong: a line height under the font size, text outside
 * its frame, texts that stack without flex, and an instance that spills into
 * a caption below its wrapper. The engine lints contrast but not geometry.
 * @param graph the graph.
 * @param page the page node.
 * @returns the warnings.
 */
function layoutWarnings(graph: SceneGraph, page: SceneNode): string[] {
  const messages: string[] = [];
  const measure = getTextMeasurer();
  const boxes = new Map<string, PageBox>();
  const boxOf = (node: SceneNode): PageBox => {
    const cached = boxes.get(node.id);
    if (cached !== undefined) return cached;
    let x = node.x;
    let y = node.y;
    let parentId = node.parentId;
    while (parentId !== null && parentId !== page.id) {
      const parent = graph.getNode(parentId);
      if (parent === undefined) break;
      x += parent.x;
      y += parent.y;
      parentId = parent.parentId;
    }
    const box = { x, y, w: node.width, h: node.height };
    boxes.set(node.id, box);
    return box;
  };
  const siblings = new Map<string, SceneNode[]>();
  for (const node of descendants(graph, page)) {
    if (node.visible === false) continue;
    if (node.type === 'INSTANCE' && node.rotation === 0) {
      const wrapper = node.parentId === null ? undefined : graph.getNode(node.parentId);
      if (wrapper?.type !== 'FRAME' || wrapper.visible === false || wrapper.clipsContent || wrapper.rotation !== 0) continue;
      const top = wrapper.y + node.y;
      const bottom = top + node.height;
      const wrapperBottom = wrapper.y + wrapper.height;
      if (bottom <= wrapperBottom + 0.5) continue;
      const column = wrapper.parentId === null ? undefined : graph.getNode(wrapper.parentId);
      if (column?.layoutMode !== 'VERTICAL') continue;
      const frame = boxOf(column);
      const instance = boxOf(node);
      let left = instance.x;
      let right = left + instance.w;
      let visibleTop = instance.y;
      let visibleBottom = visibleTop + instance.h;
      for (let ancestor: SceneNode | undefined = column; ancestor !== undefined && ancestor.id !== page.id && ancestor.rotation === 0; ancestor = ancestor.parentId === null ? undefined : graph.getNode(ancestor.parentId)) {
        if (!ancestor.clipsContent) continue;
        const clip = boxOf(ancestor);
        left = Math.max(left, clip.x);
        right = Math.min(right, clip.x + clip.w);
        visibleTop = Math.max(visibleTop, clip.y);
        visibleBottom = Math.min(visibleBottom, clip.y + clip.h);
      }
      for (const id of column.childIds) {
        const caption = graph.getNode(id);
        if (caption?.type !== 'TEXT' || caption.visible === false || caption.rotation !== 0) continue;
        if (caption.layoutPositioning === 'ABSOLUTE' || caption.y < wrapperBottom - 0.5) continue;
        const captionX = frame.x + caption.x;
        const captionY = frame.y + caption.y;
        const overlapY = Math.min(visibleBottom, captionY + caption.height) - Math.max(visibleTop, captionY);
        const overlapX = Math.min(right, captionX + caption.width) - Math.max(left, captionX);
        if (overlapX > 0.5 && overlapY > 0.5) {
          messages.push(
            `Instance "${node.name}" extends below its frame "${wrapper.name}" and overlaps text "${textLabel(caption)}". Give the wrapper enough height and use a numeric instance width and inset.`,
          );
        }
      }
    }
    if (node.type !== 'TEXT') continue;
    const lineHeight = node.lineHeight ?? 0;
    if (lineHeight > 0 && lineHeight < node.fontSize) {
      messages.push(
        `Text "${textLabel(node)}" sets lineHeight ${String(Number(lineHeight.toFixed(2)))} under its ${String(Number(node.fontSize.toFixed(2)))} px size, so its lines overlap. Set a pixel line height of at least the font size, or leave it out.`,
      );
    }
    const parent = node.parentId === null ? undefined : graph.getNode(node.parentId);
    if (parent !== undefined && parent.id !== page.id && node.layoutPositioning !== 'ABSOLUTE') {
      const inner = boxOf(node);
      const frame = boxOf(parent);
      if (inner.x + inner.w > frame.x + frame.w + 0.5 || inner.y + inner.h > frame.y + frame.h + 0.5) {
        messages.push(`Text "${textLabel(node)}" leaves its frame "${parent.name}". Give the text a width, or widen the frame.`);
      } else if (node.textAutoResize === 'WIDTH_AND_HEIGHT' && (node.maxLines ?? 0) <= 0 && measure !== null) {
        // Layout can wrap an auto-width text while the paint still draws one line
        // (OpenPencil 0.16.0). Warn when the drawn line is wider than the box.
        const natural = measure(node, undefined);
        if (natural !== null && natural.width > node.width + 1) {
          messages.push(`Text "${textLabel(node)}" is drawn as one line wider than its box. Give it w="fill" or a numeric width, or widen the frame.`);
        }
      }
    }
    const key = node.parentId ?? '';
    const list = siblings.get(key);
    if (list === undefined) siblings.set(key, [node]);
    else list.push(node);
  }
  for (const [parentId, list] of siblings) {
    const parent = graph.getNode(parentId);
    if (parent === undefined || parent.id === page.id || parent.layoutMode !== 'NONE') continue;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const first = list[i];
        const second = list[j];
        if (first === undefined || second === undefined) continue;
        if (first.layoutPositioning === 'ABSOLUTE' || second.layoutPositioning === 'ABSOLUTE') continue;
        const a = boxOf(first);
        const b = boxOf(second);
        const shared = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const height = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        const smaller = Math.min(a.w * a.h, b.w * b.h);
        if (shared > 0 && height > 0 && smaller > 0 && (shared * height) / smaller > 0.2) {
          messages.push(
            `Text "${textLabel(first)}" overlaps "${textLabel(second)}" in "${parent.name}", because that frame has no flex. Give the frame flex with a gap, or position them on purpose.`,
          );
        }
      }
    }
  }
  return messages;
}

/**
 * Read a PNG's pixel size from its IHDR chunk.
 * @param bytes the PNG file.
 * @returns the size.
 */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Layer types whose fill is vector artwork, which a token export names `other`. */
const VECTOR_TYPES: ReadonlySet<string> = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'LINE', 'STAR', 'POLYGON']);

/**
 * The colors, text styles, and spacing the visible layers use, for a token export.
 * A layer under a hidden frame contributes nothing, so review notes never leak.
 * @param graph the graph.
 * @param page the page node.
 * @returns the usage.
 */
function tokenUsageOf(graph: SceneGraph, page: SceneNode): TokenUsage {
  const usage: TokenUsage = { colors: [], texts: [], spaces: [] };
  for (const node of descendants(graph, page)) {
    if (!isNodeVisible(graph, node)) continue;
    const role = node.type === 'TEXT' ? 'text' : VECTOR_TYPES.has(String(node.type)) ? 'other' : 'surface';
    for (const fill of node.fills) {
      if (fill.visible && fill.type === 'SOLID') usage.colors.push({ role, r: fill.color.r, g: fill.color.g, b: fill.color.b, alpha: fill.opacity });
    }
    for (const stroke of node.strokes) {
      if (stroke.visible && stroke.type === 'SOLID') usage.colors.push({ role: 'border', r: stroke.color.r, g: stroke.color.g, b: stroke.color.b, alpha: stroke.opacity });
    }
    for (const effect of node.effects) {
      if (effect.visible && (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW')) {
        usage.colors.push({ role: 'shadow', r: effect.color.r, g: effect.color.g, b: effect.color.b, alpha: effect.color.a });
      }
    }
    if (node.type === 'TEXT') {
      usage.texts.push({ family: node.fontFamily, size: node.fontSize, weight: node.fontWeight, letterSpacing: node.letterSpacing, lineHeight: node.lineHeight });
    }
    if (node.layoutMode !== 'NONE') {
      if (node.itemSpacing > 0) usage.spaces.push({ kind: 'gap', value: node.itemSpacing });
      for (const value of [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft]) {
        if (value > 0) usage.spaces.push({ kind: 'padding', value });
      }
    }
  }
  return usage;
}

/**
 * Rasterize nodes, scaled down when the selection is wider or taller than the cap.
 * @param compiled the graph.
 * @param maxSide the longest side, or zero for the selection's own size.
 * @param nodeIds the nodes to render: the page's children, or one layer.
 * @param trimTransparent whether to crop transparent space around the content.
 */
async function renderPng(compiled: Compiled, maxSide: number, nodeIds: string[], trimTransparent: boolean): Promise<{ bytes: Uint8Array; scale: number } | null> {
  await aliasUnbundledFamilies(compiled.graph, compiled.page, readBundledFace);
  const bounds = computeContentBounds(compiled.graph, nodeIds);
  if (bounds === null) return null;
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const longest = Math.max(width, height);
  const scale = maxSide > 0 && longest > maxSide ? maxSide / longest : 1;
  const bytes = await headlessRenderNodes(compiled.graph, compiled.page.id, nodeIds, {
    scale,
    format: 'PNG',
    trimTransparent,
  });
  return bytes === null ? null : { bytes, scale };
}

/**
 * Answer one request.
 * @param source the Design JSX source, or the empty string on an import.
 * @param request the request.
 * @returns the response.
 */
async function handle(source: string, request: WorkerRequest): Promise<WorkerResponse> {
  if (request.action === 'import-fig') return handleImport(request.bytes ?? '');
  if (request.action === 'patch') return handlePatch(source, request);
  let compiled: Compiled;
  try {
    compiled = await compile(source, request.images, request.page);
  } catch (error) {
    return compileFailure(error);
  }
  const info = summarize(compiled.graph, compiled.pages, compiled.page, compiled.renderWarnings);
  if (info.nodes === 0) {
    return {
      ok: false,
      code: 'artifact/design-invalid',
      message: 'The design has no top-level elements. Wrap the layout in a <Frame>.',
    };
  }
  if (request.action === 'node') {
    if (request.targetPath !== undefined) {
      const node = nodeAtPath(compiled.graph, compiled.page, request.targetPath);
      if (node === undefined) {
        return { ok: false, code: 'artifact/bad-request', message: 'Layer path "' + request.targetPath + '" does not exist in the current design. Read the outline again for a fresh path.' };
      }
      return { ok: true, info, node: nodeInfo(compiled.graph, compiled.page, node, request.targetPath) };
    }
    const needle = (request.query ?? '').trim().toLowerCase();
    if (needle === '') {
      return { ok: false, code: 'artifact/bad-request', message: 'A layer query needs a name, type, or text to find.' };
    }
    const matches: DesignNodeMatch[] = [];
    let truncated = false;
    for (const layer of layeredNodes(compiled.graph, compiled.page)) {
      if (!matchesQuery(layer.node, needle)) continue;
      if (matches.length === 50) {
        truncated = true;
        break;
      }
      matches.push({ path: layer.path, name: layer.node.name, type: String(layer.node.type) });
    }
    return { ok: true, info, matches, truncated };
  }
  if (request.action === 'inspect') return { ok: true, info };
  let nodeIds = compiled.page.childIds;
  let name: string | undefined;
  if (request.targetPath !== undefined) {
    const node = nodeAtPath(compiled.graph, compiled.page, request.targetPath);
    if (node === undefined) {
      return { ok: false, code: 'artifact/bad-request', message: 'Layer path "' + request.targetPath + '" does not exist in the current design. Read it again for a fresh outline.' };
    }
    nodeIds = [node.id];
    name = node.name;
  }
  const named = name === undefined ? {} : { name };
  try {
    if (request.action === 'preview') {
      const png = await renderPng(compiled, request.maxSide ?? 1600, nodeIds, request.targetPath === undefined);
      if (png === null) return { ok: false, code: 'artifact/design-render-failed', message: 'The design produced no image.' };
      const size = pngSize(png.bytes);
      return { ok: true, info, ...named, mediaType: 'image/png', data: Buffer.from(png.bytes).toString('base64'), ...size, scale: png.scale };
    }
    if (request.format === 'tokens') {
      const document = designTokenDocument(tokenUsageOf(compiled.graph, compiled.page));
      return { ok: true, info, mediaType: 'application/json', data: Buffer.from(JSON.stringify(document, null, 2), 'utf8').toString('base64') };
    }
    if (request.format === 'fig') {
      const bytes = await exportFigFile(compiled.graph);
      return { ok: true, info, mediaType: 'application/octet-stream', data: Buffer.from(bytes).toString('base64') };
    }
    if (request.format === 'svg') {
      await aliasUnbundledFamilies(compiled.graph, compiled.page, readBundledFace);
      const svg = withFillAlpha(compiled.graph, nodeIds, () =>
        renderNodesToSVG(compiled.graph, compiled.page.id, nodeIds, { xmlDeclaration: true }),
      );
      if (svg === null) return { ok: false, code: 'artifact/design-render-failed', message: 'The design produced no SVG.' };
      return { ok: true, info, ...named, mediaType: 'image/svg+xml', data: Buffer.from(svg, 'utf8').toString('base64') };
    }
    if (request.format === 'html-svg') {
      await aliasUnbundledFamilies(compiled.graph, compiled.page, readBundledFace);
      const model = await buildPageModel(compiled.graph, compiled.page);
      return { ok: true, info, mediaType: 'application/json', data: Buffer.from(JSON.stringify(model), 'utf8').toString('base64') };
    }
    const png = await renderPng(compiled, 0, nodeIds, request.targetPath === undefined);
    if (png === null) return { ok: false, code: 'artifact/design-render-failed', message: 'The design produced no image.' };
    const size = pngSize(png.bytes);
    return { ok: true, info, ...named, mediaType: 'image/png', data: Buffer.from(png.bytes).toString('base64'), ...size };
  } catch (error) {
    return { ok: false, code: 'artifact/design-render-failed', message: messageOf(error) };
  }
}

/**
 * Read the one JSON request from stdin.
 * @returns the request.
 */
async function readRequest(): Promise<WorkerRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (parsed === null || typeof parsed !== 'object') throw new Error('The design request is not an object.');
  const fields: Record<string, unknown> = { ...parsed };
  if (typeof fields.nonce !== 'string' || fields.nonce === '') throw new Error('The design request has no nonce.');
  if (typeof fields.source !== 'string') throw new Error('The design request has no source.');
  if (fields.action !== 'inspect' && fields.action !== 'preview' && fields.action !== 'export' && fields.action !== 'import-fig' && fields.action !== 'patch' && fields.action !== 'node') {
    throw new Error('The design request has an unknown action.');
  }
  return {
    nonce: fields.nonce,
    action: fields.action,
    source: fields.source,
    ...(Array.isArray(fields.images) ? { images: fields.images.filter((item): item is { hash: string; bytes: string } => item !== null && typeof item === 'object' && typeof item.hash === 'string' && typeof item.bytes === 'string') } : {}),
    ...(typeof fields.maxSide === 'number' ? { maxSide: fields.maxSide } : {}),
    ...(fields.format === 'png' || fields.format === 'svg' || fields.format === 'fig' || fields.format === 'html-svg' || fields.format === 'tokens' ? { format: fields.format } : {}),
    ...(typeof fields.bytes === 'string' ? { bytes: fields.bytes } : {}),
    ...(typeof fields.patch === 'string' ? { patch: fields.patch } : {}),
    ...(fields.changes === undefined ? {} : { changes: fields.changes }),
    ...(typeof fields.targetPath === 'string' ? { targetPath: fields.targetPath } : {}),
    ...(typeof fields.query === 'string' ? { query: fields.query } : {}),
    ...(typeof fields.page === 'string' ? { page: fields.page } : {}),
  };
}

await loadExtraFonts();
await installLayoutMeasurer();
const request = await readRequest();
const response = await handle(request.source, request);
process.stdout.write(request.nonce + JSON.stringify(response) + '\n', () => process.exit(0));

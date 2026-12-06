import { createApp, defineComponent, h, reactive, ref } from 'vue';
import type { App } from 'vue';
import { createDefaultEditorState, createEditor } from '@open-pencil/core/editor';
import type { Editor, Tool } from '@open-pencil/core/editor';
import { getCanvasKit } from '@open-pencil/core/canvaskit';
import { designJSXRenderer } from '@open-pencil/core/design-jsx';
import { fontManager } from '@open-pencil/core/text';
import { SceneGraph } from '@open-pencil/scene-graph';
import type { SceneNode } from '@open-pencil/scene-graph';
import { selectionToJSX } from '@open-pencil/design-jsx';
import { CanvasRoot, LayerTreeRoot, provideEditor } from '@open-pencil/vue';
import type { DesignNote } from '../../design-notes.js';
import { aliasUnbundledFamilies } from '../../fonts.js';
import { bundledIconProvider } from '../../icon-set.js';
import { descendants } from '../../scene-walk.js';
import { joinDesignPages, splitDesignPages } from '../../design-pages.js';
import type { DesignSection } from '../../design-pages.js';
import type { CornerValues, EffectPatch, EffectRow, EffectViewType, PaintKind, PaintPatch, PaintRow, StrokeRow } from './appearance.js';
import { createCanvasBridge } from './bridge.js';
import type { SelectionMode } from './bridge.js';
import { renderLayer } from './layer-export.js';
import { CanvasSurface } from './surface.js';
import { clampZoom } from './zoom.js';

export type { CornerValues, EffectPatch, EffectRow, EffectViewType, PaintKind, PaintPatch, PaintRow, PaintStop, PaintViewType, StrokeRow } from './appearance.js';

declare const __CANVAS_ASSET_VERSION__: string;

/** Where the host serves CanvasKit and the bundled fonts. */
const ASSET_BASE = '/artifacts-canvas/';

/** Tools the dock offers. */
export type CanvasTool = 'select' | 'hand' | 'frame' | 'text' | 'rectangle' | 'ellipse' | 'line' | 'polygon' | 'star' | 'pen' | 'pencil';

/** Which editing behaviour a mount allows. */
export type CanvasMode = 'view' | 'edit';

/** The editor tool each dock tool selects. */
const TOOLS: Record<CanvasTool, Tool> = {
  select: 'SELECT',
  hand: 'HAND',
  frame: 'FRAME',
  text: 'TEXT',
  rectangle: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  line: 'LINE',
  polygon: 'POLYGON',
  star: 'STAR',
  pen: 'PEN',
  pencil: 'PENCIL',
};

/** The dock tool for an editor tool, when the dock shows one. */
const DOCK_TOOLS: Readonly<Record<string, CanvasTool>> = {
  SELECT: 'select',
  HAND: 'hand',
  FRAME: 'frame',
  TEXT: 'text',
  RECTANGLE: 'rectangle',
  ELLIPSE: 'ellipse',
  LINE: 'line',
  POLYGON: 'polygon',
  STAR: 'star',
  PEN: 'pen',
  PENCIL: 'pencil',
};

/** The Roboto faces the package ships, by style. */
const EXTRA_FONTS: ReadonlyArray<readonly [string, string]> = [
  ['Regular', 'Roboto-Regular.woff2'],
  ['Medium', 'Roboto-Medium.woff2'],
  ['Bold', 'Roboto-Bold.woff2'],
];

/** One selected layer, as the layer bar and the inspector name it. */
export interface SelectedLayer {
  id: string;
  name: string;
  type: string;
  parentName: string;
}

/** One row of the inspector's layer tree. */
export interface LayerRowView {
  id: string;
  name: string;
  type: string;
  level: number;
  hasChildren: boolean;
  expanded: boolean;
  visible: boolean;
  locked: boolean;
  selected: boolean;
}

/** The numeric fields the inspector can edit. */
export type PropertyKey = 'x' | 'y' | 'width' | 'height' | 'rotation' | 'radius' | 'opacity' | 'fontSize';

/** A text layer's typography, when the selection is one text layer. */
export interface TextProperties {
  family: string;
  weight: number;
  fontSize: number;
}

/** A per-corner radius field. */
export type CornerKey = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft';

/** The blend modes the inspector offers. */
export type BlendModeValue =
  | 'NORMAL' | 'DARKEN' | 'MULTIPLY' | 'COLOR_BURN' | 'LIGHTEN' | 'SCREEN' | 'COLOR_DODGE'
  | 'OVERLAY' | 'SOFT_LIGHT' | 'HARD_LIGHT' | 'DIFFERENCE' | 'EXCLUSION' | 'HUE' | 'SATURATION'
  | 'COLOR' | 'LUMINOSITY' | 'PASS_THROUGH';

/** The selection's properties. A null field means the selected layers disagree. */
export interface CanvasProperties {
  ids: string[];
  name: string | null;
  type: string | null;
  fill: string | null;
  stroke: string | null;
  fills: PaintRow[] | null;
  strokes: StrokeRow[] | null;
  effects: EffectRow[] | null;
  corners: CornerValues | null;
  blendMode: BlendModeValue | null;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  rotation: number | null;
  radius: number | null;
  opacity: number | null;
  visible: boolean | null;
  text: TextProperties | null;
}

/** The editor viewport, in CSS pixels. */
export interface CanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

/** A plain, serializable view of the canvas for the React inspector. */
export interface CanvasSnapshot {
  selection: SelectedLayer[];
  rows: LayerRowView[];
  properties: CanvasProperties;
  isText: boolean;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  viewport: CanvasViewport;
  notes: DesignNote[];
  tool: CanvasTool;
  fit: boolean;
  /** The page the editor shows, by name. */
  pageName: string;
  /** Whether the page holds a linked instance or component set a canvas save would flatten. */
  hasLinkedLayers: boolean;
}

/** One layer exported from the canvas, base64 encoded for a download. */
interface LayerFile {
  data: string;
  mediaType: string;
  name: string;
}

/** What Edit with agent quotes for one selected layer. */
export interface LayerQuote {
  name: string;
  path: string;
  type: string;
  parentName: string;
  jsx: string;
}

/** What the tab gives the canvas. */
export interface DesignCanvasOptions {
  element: HTMLElement;
  source: string;
  mode: CanvasMode;
  /** The page to open, by name. The first page when omitted. */
  page?: string;
  loadImage?: (hash: string) => Promise<Uint8Array | null>;
  onChange(source: string): void;
  onSave(): void;
  onFailure?(message: string): void;
  t(key: string): string;
}

/** What the tab can ask the canvas to do. */
export interface DesignCanvasHandle {
  setSource(source: string): void;
  /** Show one page by name. Resolves false when no page has that name. */
  setPage(name: string): Promise<boolean>;
  setMode(mode: CanvasMode): void;
  setTool(tool: CanvasTool): void;
  undo(): void;
  redo(): void;
  zoomToFit(): void;
  setZoom(zoom: number): void;
  getSnapshot(): CanvasSnapshot;
  subscribe(listener: (snapshot: CanvasSnapshot) => void): () => void;
  select(id: string, mode: SelectionMode): void;
  clearSelection(): void;
  toggleExpand(id: string): void;
  toggleVisibility(id: string): void;
  toggleLock(id: string): void;
  rename(id: string, name: string): void;
  setVisible(visible: boolean): void;
  duplicateSelection(): void;
  groupSelection(): void;
  ungroupSelection(): void;
  changeOrder(change: 'forward' | 'backward'): void;
  alignSelection(axis: 'horizontal' | 'vertical', align: 'min' | 'center' | 'max'): void;
  setColor(kind: 'fill' | 'stroke', hex: string, commit: boolean): void;
  addPaint(kind: PaintKind, color?: string): void;
  removePaint(kind: PaintKind, index: number): void;
  setPaint(kind: PaintKind, index: number, patch: PaintPatch, commit: boolean): void;
  addEffect(type: EffectViewType): void;
  removeEffect(index: number): void;
  setEffect(index: number, patch: EffectPatch, commit: boolean): void;
  previewCorner(corner: CornerKey, value: number): void;
  commitCorner(corner: CornerKey, value: number, previous: number): void;
  setBlendMode(mode: BlendModeValue): void;
  preview(prop: PropertyKey, value: number): void;
  commit(prop: PropertyKey, value: number, previous: number): void;
  setFamily(family: string): void;
  setWeight(weight: number): void;
  quoteSelection(): LayerQuote | null;
  exportSelection(format: 'png' | 'svg'): Promise<LayerFile>;
  destroy(): void;
}

/** The module the tab imports from the engine asset. */
export interface DesignCanvasModule {
  mountDesignCanvas(options: DesignCanvasOptions): Promise<DesignCanvasHandle>;
}

/** One compiled source: the graph and the page its top-level nodes sit on. */
interface Compiled {
  graph: SceneGraph;
  pages: SceneNode[];
  page: SceneNode;
  /** Whether the source marked its pages, so a save writes the markers back. */
  marked: boolean;
}

/**
 * Resolve an engine file, versioned so a package update busts the HTTP cache.
 * @param file the engine file name.
 * @returns the URL.
 */
function assetUrl(file: string): string {
  return ASSET_BASE + file + '?v=' + __CANVAS_ASSET_VERSION__;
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
 * Base64 encode file bytes for a browser download.
 * @param bytes the file bytes.
 * @returns the base64 text.
 */
function base64Of(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Load the extra bundled faces before compiling. The engine's manifest only knows
 * Inter and Noto, so a family is added by loading its file.
 * @returns nothing, once every face is registered.
 */
async function loadExtraFonts(): Promise<void> {
  for (const [style, file] of EXTRA_FONTS) {
    const response = await fetch(assetUrl('fonts/' + file));
    if (!response.ok) throw new Error('The bundled font ' + file + ' is missing.');
    fontManager.markLoaded('Roboto', style, await response.arrayBuffer());
  }
}

/**
 * Read one bundled Inter face, used to draw a family the package does not ship.
 * @param file the file name under fonts/.
 * @returns the bytes.
 */
async function readInterFace(file: string): Promise<ArrayBuffer> {
  const response = await fetch(assetUrl('fonts/' + file));
  if (!response.ok) throw new Error('The bundled font ' + file + ' is missing.');
  return response.arrayBuffer();
}

/**
 * Compile a source into a graph with one engine page per page section.
 * @param source the Design JSX source.
 * @param loadImage reads one stored asset by hash.
 * @returns the graph, its pages, and the first page.
 */
async function compile(source: string, loadImage?: (hash: string) => Promise<Uint8Array | null>): Promise<Compiled> {
  const graph = new SceneGraph();
  if (loadImage !== undefined) {
    const hashes = [...new Set(source.match(/[0-9a-f]{40}/g) ?? [])];
    const images = await Promise.all(hashes.map(async (hash) => ({ hash, bytes: await loadImage(hash) })));
    for (const image of images) if (image.bytes !== null) graph.images.set(image.hash, image.bytes);
  }
  const renderer = designJSXRenderer(
    bundledIconProvider(async () => {
      const response = await fetch(assetUrl('icons.json'));
      if (!response.ok) throw new Error('The bundled icon set is missing.');
      return response.json();
    }),
  );
  const sections = splitDesignPages(source);
  const marked = sections.some((section) => section.name !== null);
  for (const [index, section] of sections.entries()) {
    const page = index === 0 ? graph.getPages()[0] : graph.addPage(section.name ?? 'Page ' + String(index + 1));
    if (page === undefined) throw new Error('The design has no page.');
    if (index === 0 && section.name !== null) graph.updateNode(page.id, { name: section.name });
    await renderer.renderJSX(graph, section.source, { parentId: page.id });
  }
  const pages = graph.getPages();
  const page = pages[0];
  if (page === undefined) throw new Error('The design has no page.');
  return { graph, pages, page, marked };
}

/**
 * Serialize every page of a design, with page markers when the source had them.
 * @param graph the live graph, so a page added in the canvas is kept.
 * @param marked whether the source marked its pages.
 * @returns the Design JSX, or null when a page serializes to nothing.
 */
function serializeDesign(graph: SceneGraph, marked: boolean): string | null {
  const sections: DesignSection[] = [];
  for (const page of graph.getPages()) {
    const source = selectionToJSX(page.childIds, graph);
    if (source === null) return null;
    sections.push({ name: marked ? page.name : null, source });
  }
  return joinDesignPages(sections);
}

/**
 * The path of a node from the page's top-level frame down to the node.
 * @param graph the scene graph.
 * @param id the node.
 * @param pageId the page's id.
 * @returns the names from the top-level frame down, and the parent's name.
 */
function layerPath(graph: SceneGraph, id: string, pageId: string): { names: string[]; parentName: string } {
  const names: string[] = [];
  let node = graph.getNode(id);
  let parentName = '';
  if (node === undefined) return { names, parentName };
  names.push(node.name);
  let parentId = node.parentId;
  let first = true;
  while (parentId !== null && parentId !== pageId) {
    const parent = graph.getNode(parentId);
    if (parent === undefined) break;
    if (first) parentName = parent.name;
    first = false;
    names.unshift(parent.name);
    parentId = parent.parentId;
  }
  return { names, parentName };
}

/**
 * Whether a page holds a linked instance or component set. The engine's JSX
 * writer maps both to a plain frame, so a canvas save would detach them.
 * @param graph the scene graph.
 * @param page the page node.
 * @returns whether the page has a linked layer.
 */
function hasLinkedLayers(graph: SceneGraph, page: SceneNode): boolean {
  return descendants(graph, page).some((node) => node.type === 'INSTANCE' || node.type === 'COMPONENT_SET');
}

/**
 * Mount an editable design canvas over the given element. The caller owns the
 * element and the save flow; the canvas reports serialized edits and never writes.
 * @param options the element, source, mode, and callbacks.
 * @returns the handle, once CanvasKit and the source are ready.
 */
export async function mountDesignCanvas(options: DesignCanvasOptions): Promise<DesignCanvasHandle> {
  const element = options.element;
  await getCanvasKit({ locateFile: (file) => assetUrl(file) });
  fontManager.setBundledFontLocator((file) => assetUrl('fonts/' + file));
  await loadExtraFonts();
  let compiled = await compile(options.source, options.loadImage);
  const initialPage = options.page === undefined ? compiled.page : compiled.pages.find((page) => page.name === options.page) ?? compiled.page;
  await aliasUnbundledFamilies(compiled.graph, initialPage, readInterFace);
  let linkedLayers = compiled.pages.some((page) => hasLinkedLayers(compiled.graph, page));

  const editor: Editor = createEditor({
    graph: compiled.graph,
    state: reactive(createDefaultEditorState(initialPage.id)),
    getViewportSize: () => ({
      width: Math.max(1, element.clientWidth),
      height: Math.max(1, element.clientHeight),
    }),
  });
  editor.zoomToFit();

  const mode = ref<CanvasMode>(options.mode);
  let lastFit = true;
  let fitting = false;
  let lastEmitted = options.source;
  let destroyed = false;

  const bridge = createCanvasBridge(editor, (tool) => DOCK_TOOLS[tool] ?? 'select', () => lastFit, () => linkedLayers);

  const Root = defineComponent({
    setup() {
      provideEditor(editor);
      return () =>
        h('div', { class: 'op-root' }, [
          h('div', { class: 'op-canvas' }, [h(CanvasRoot, null, { default: () => h(CanvasSurface, { mode: mode.value }) })]),
          h(LayerTreeRoot, { class: 'op-bridge', indentPerLevel: 14 }, { default: () => h(bridge.component) }),
        ]);
    },
  });
  const app: App<Element> = createApp(Root);
  app.mount(element);

  // Fit once the canvas has a renderer and a size. Fitting before the first
  // frame leaves the zoom at 1 because the viewport is not measured yet.
  let fitAttempts = 0;
  const fitWhenReady = (): void => {
    if (destroyed) return;
    if (editor.renderer === null && fitAttempts < 300) {
      fitAttempts += 1;
      requestAnimationFrame(fitWhenReady);
      return;
    }
    editor.zoomToFit();
    lastFit = true;
    bridge.notify();
  };
  requestAnimationFrame(fitWhenReady);

  // A history entry is one settled edit, so the serialization is current before
  // the tab can save. Text typing may add entries quickly; the source is small.
  const offHistory = editor.onEditorEvent('history:changed', () => {
    if (destroyed) return;
    const next = serializeDesign(editor.graph, compiled.marked);
    if (next === null) return;
    if (next === lastEmitted) return;
    lastEmitted = next;
    options.onChange(next);
  });
  const offViewport = editor.onEditorEvent('viewport:changed', () => {
    if (fitting) {
      fitting = false;
      lastFit = true;
    } else {
      lastFit = false;
    }
    bridge.notify();
  });
  const offGraph = editor.onEditorEvent('graph:replaced', () => {
    const page = editor.graph.getNode(editor.state.currentPageId);
    linkedLayers = page !== undefined && hasLinkedLayers(editor.graph, page);
    bridge.notify();
  });

  const applyMode = (next: CanvasMode): void => {
    if (mode.value === next) return;
    // A text edit open over the canvas ends before the mode flips, so View
    // never inherits an editing session the disabled input cannot drive.
    if (editor.state.editingTextId !== null) editor.commitTextEdit();
    mode.value = next;
    editor.setTool(TOOLS.select);
    bridge.notify();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (editor.isInteractiveEditing()) return;
    const editing = mode.value === 'edit';
    const meta = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (meta && key === 's') {
      event.preventDefault();
      options.onSave();
      return;
    }
    if (!editing) return;
    if (meta && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) editor.undo.redo();
      else editor.undo.undo();
      return;
    }
    if (meta && key === 'y') {
      event.preventDefault();
      editor.undo.redo();
      return;
    }
    if (meta && key === 'g') {
      event.preventDefault();
      if (event.shiftKey) editor.ungroupSelected();
      else editor.groupSelected();
      return;
    }
    if (meta || event.altKey) return;
    if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      editor.deleteSelected();
      return;
    }
    if (key === 'v') editor.setTool(TOOLS.select);
    else if (key === 'h') editor.setTool(TOOLS.hand);
    else if (key === 'f') editor.setTool(TOOLS.frame);
    else if (key === 't') editor.setTool(TOOLS.text);
    else if (key === 'r') editor.setTool(TOOLS.rectangle);
    else if (key === 'e') editor.setTool(TOOLS.ellipse);
    else if (key === 'l') editor.setTool(TOOLS.line);
    else if (key === 'g') editor.setTool(TOOLS.polygon);
    else if (key === 's') editor.setTool(TOOLS.star);
    else if (key === 'p') editor.setTool(TOOLS.pen);
    else if (key === 'b') editor.setTool(TOOLS.pencil);
  };
  const focus = (): void => {
    element.focus({ preventScroll: true });
  };
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('pointerdown', focus);

  let sourceRevision = 0;
  return {
    setSource(source: string): void {
      const revision = ++sourceRevision;
      const shownPage = editor.graph.getNode(editor.state.currentPageId)?.name;
      void (async () => {
        try {
          const next = await compile(source, options.loadImage);
          await aliasUnbundledFamilies(next.graph, next.page, readInterFace);
          if (destroyed || revision !== sourceRevision) return;
          compiled = next;
          linkedLayers = next.pages.some((page) => hasLinkedLayers(next.graph, page));
          lastEmitted = source;
          editor.replaceGraph(next.graph);
          const keep = shownPage === undefined ? undefined : next.graph.getPages().find((page) => page.name === shownPage);
          if (keep !== undefined && keep.id !== editor.state.currentPageId) await editor.switchPage(keep.id);
          editor.zoomToFit();
          lastFit = true;
          bridge.notify();
        } catch (error) {
          if (!destroyed && revision === sourceRevision) options.onFailure?.(messageOf(error));
        }
      })();
    },
    async setPage(name: string): Promise<boolean> {
      const target = editor.graph.getPages().find((page) => page.name === name);
      if (target === undefined) return false;
      if (target.id !== editor.state.currentPageId) {
        bridge.clearSelection();
        await editor.switchPage(target.id);
        linkedLayers = editor.graph.getPages().some((page) => hasLinkedLayers(editor.graph, page));
      }
      editor.zoomToFit();
      lastFit = true;
      bridge.notify();
      return true;
    },
    setMode(next: CanvasMode): void {
      applyMode(next);
    },
    setTool(tool: CanvasTool): void {
      editor.setTool(TOOLS[tool]);
    },
    undo(): void {
      editor.undo.undo();
    },
    redo(): void {
      editor.undo.redo();
    },
    zoomToFit(): void {
      lastFit = true;
      editor.zoomToFit();
      bridge.notify();
    },
    setZoom(zoom: number): void {
      lastFit = false;
      editor.zoomToLevel(clampZoom(zoom));
      bridge.notify();
    },
    getSnapshot(): CanvasSnapshot {
      return bridge.snapshot();
    },
    subscribe(listener: (snapshot: CanvasSnapshot) => void): () => void {
      return bridge.subscribe(listener);
    },
    select(id: string, selectionMode: SelectionMode): void {
      bridge.select(id, selectionMode);
    },
    clearSelection(): void {
      bridge.clearSelection();
    },
    toggleExpand(id: string): void {
      bridge.toggleExpand(id);
    },
    toggleVisibility(id: string): void {
      bridge.toggleVisibility(id);
    },
    toggleLock(id: string): void {
      bridge.toggleLock(id);
    },
    rename(id: string, name: string): void {
      bridge.rename(id, name);
    },
    setVisible(visible: boolean): void {
      bridge.setVisible(visible);
    },
    duplicateSelection(): void {
      bridge.duplicateSelection();
    },
    groupSelection(): void {
      if (editor.state.selectedIds.size < 2) return;
      editor.groupSelected();
    },
    ungroupSelection(): void {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      if (!ids.some((id) => editor.graph.getNode(id)?.type === 'GROUP')) return;
      editor.ungroupSelected();
    },
    changeOrder(change): void {
      bridge.changeOrder(change);
    },
    alignSelection(axis, align): void {
      bridge.alignSelection(axis, align);
    },
    setColor(kind, hex, commit): void {
      bridge.setColor(kind, hex, commit);
    },
    addPaint(kind, color): void {
      bridge.addPaint(kind, color);
    },
    removePaint(kind, index): void {
      bridge.removePaint(kind, index);
    },
    setPaint(kind, index, patch, commit): void {
      bridge.setPaint(kind, index, patch, commit);
    },
    addEffect(type): void {
      bridge.addEffect(type);
    },
    removeEffect(index): void {
      bridge.removeEffect(index);
    },
    setEffect(index, patch, commit): void {
      bridge.setEffect(index, patch, commit);
    },
    previewCorner(corner, value): void {
      bridge.previewCorner(corner, value);
    },
    commitCorner(corner, value, previous): void {
      bridge.commitCorner(corner, value, previous);
    },
    setBlendMode(mode): void {
      bridge.setBlendMode(mode);
    },
    preview(prop: PropertyKey, value: number): void {
      bridge.preview(prop, value);
    },
    commit(prop: PropertyKey, value: number, previous: number): void {
      bridge.commit(prop, value, previous);
    },
    setFamily(family: string): void {
      bridge.setFamily(family);
    },
    setWeight(weight: number): void {
      bridge.setWeight(weight);
    },
    quoteSelection(): LayerQuote | null {
      const nodes = editor.getSelectedNodes();
      const node = nodes[0];
      if (node === undefined) return null;
      const { names, parentName } = layerPath(editor.graph, node.id, editor.state.currentPageId);
      return {
        name: node.name,
        path: names.join(' / '),
        type: node.type,
        parentName,
        jsx: selectionToJSX([node.id], editor.graph) ?? '',
      };
    },
    async exportSelection(format: 'png' | 'svg'): Promise<LayerFile> {
      const node = editor.getSelectedNodes()[0];
      if (node === undefined) throw new Error('Select a layer to export it.');
      const ck = await getCanvasKit({ locateFile: (file) => assetUrl(file) });
      const rendered = await renderLayer(ck, editor.graph, editor.state.currentPageId, node.id, format);
      return { data: base64Of(rendered.data), mediaType: rendered.mediaType, name: node.name };
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('pointerdown', focus);
      offHistory();
      offViewport();
      offGraph();
      bridge.dispose();
      app.unmount();
      editor.dispose();
    },
  };
}

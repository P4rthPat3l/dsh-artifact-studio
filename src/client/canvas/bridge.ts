import { defineComponent, onScopeDispose, watch } from 'vue';
import type { Component } from 'vue';
import { useAppearance, useEffectsControls, useLayerTree, usePosition, useTypography } from '@open-pencil/vue';
import type { Effect, Fill, SceneNode, Stroke } from '@open-pencil/scene-graph';
import { designNotes } from '../../design-notes.js';
import type { Editor } from '@open-pencil/core/editor';
import {
  applyEffectPatch,
  applyPaintPatch,
  cornerValues,
  defaultEffect,
  defaultPaint,
  effectRow,
  isStrokePaint,
  paintRow,
  strokeRow,
} from './appearance.js';
import type { CornerValues, EffectPatch, EffectViewType, PaintKind, PaintPatch } from './appearance.js';
import type {
  BlendModeValue,
  CanvasProperties,
  CanvasSnapshot,
  CanvasTool,
  CornerKey,
  LayerRowView,
  PropertyKey,
  SelectedLayer,
} from './entry.js';

/** How a row click extends the current selection. */
export type SelectionMode = 'replace' | 'add' | 'range';

/** An empty snapshot, used before the Vue bridge has mounted. */
const EMPTY_SNAPSHOT: CanvasSnapshot = {
  selection: [],
  rows: [],
  properties: { ids: [], name: null, type: null, fill: null, stroke: null, fills: null, strokes: null, effects: null, corners: null, blendMode: null, x: null, y: null, width: null, height: null, rotation: null, radius: null, opacity: null, visible: null, text: null },
  isText: false,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  viewport: { panX: 0, panY: 0, zoom: 1 },
  notes: [],
  tool: 'select',
  fit: true,
  pageName: '',
  hasLinkedLayers: false,
};

/**
 * Turn a selected canvas value into a number, or null when the selection disagrees.
 * @param value the composable's value, which may be the mixed marker.
 * @returns the number or null.
 */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

/** The hex shape the color inputs accept. */
const HEX_COLOR = /^#[0-9a-f]{6}$/;

/**
 * A paint's color as `#rrggbb`, dropping alpha for the picker.
 * @param paint the first fill or stroke.
 * @returns the hex, or null when the paint is not a solid.
 */
function solidHex(paint: Fill | undefined): string | null {
  if (paint === undefined || paint.type !== 'SOLID') return null;
  const bytes = [paint.color.r, paint.color.g, paint.color.b].map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255));
  return '#' + bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A hex color as the engine's RGB channels in 0 to 1.
 * @param hex the `#rrggbb` text.
 * @returns the channels without alpha.
 */
function hexChannels(hex: string): Pick<Fill['color'], 'r' | 'g' | 'b'> {
  const byte = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16) / 255;
  return { r: byte(1), g: byte(3), b: byte(5) };
}

/** The selection's shared first-paint color, or null when any layer disagrees. */
function sharedHex(nodes: SceneNode[], kind: 'fills' | 'strokes'): string | null {
  let value: string | null = null;
  for (const node of nodes) {
    const hex = solidHex(node[kind]?.[0]);
    if (value === null) value = hex;
    else if (value !== hex) return null;
  }
  return value;
}

/**
 * One corner's value across the selection, or null when the layers disagree.
 * @param nodes the selected layers.
 * @param key the corner.
 * @returns the shared radius or null.
 */
function sharedCorner(nodes: readonly SceneNode[], key: CornerKey): number | null {
  let value: number | null = null;
  let first = true;
  for (const node of nodes) {
    const next = cornerValues(node)[key];
    if (first) {
      value = next;
      first = false;
    } else if (next !== value) {
      return null;
    }
  }
  return value;
}

/**
 * The four corner radii across the selection.
 * @param nodes the selected layers.
 * @returns the corners, or null when the selection is empty.
 */
function sharedCorners(nodes: readonly SceneNode[]): CornerValues | null {
  if (nodes.length === 0) return null;
  return {
    topLeft: sharedCorner(nodes, 'topLeft'),
    topRight: sharedCorner(nodes, 'topRight'),
    bottomRight: sharedCorner(nodes, 'bottomRight'),
    bottomLeft: sharedCorner(nodes, 'bottomLeft'),
  };
}

/**
 * The blend mode across the selection.
 * @param nodes the selected layers.
 * @returns the shared mode, or null when they disagree.
 */
function sharedBlend(nodes: readonly SceneNode[]): BlendModeValue | null {
  let value: BlendModeValue | null = null;
  let first = true;
  for (const node of nodes) {
    const next = node.blendMode;
    if (first) {
      value = next;
      first = false;
    } else if (next !== value) {
      return null;
    }
  }
  return value;
}

/**
 * The uniform radius a corner set shows, or null when the corners differ.
 * @param corners the corner values.
 * @returns the shared radius or null.
 */
function sharedRadius(corners: CornerValues | null): number | null {
  if (corners === null) return null;
  const { topLeft, topRight, bottomRight, bottomLeft } = corners;
  if (topLeft === null || topLeft !== topRight || topLeft !== bottomRight || topLeft !== bottomLeft) return null;
  return topLeft;
}

/** The engine field each corner edits. */
const CORNER_FIELDS: Record<CornerKey, 'topLeftRadius' | 'topRightRadius' | 'bottomRightRadius' | 'bottomLeftRadius'> = {
  topLeft: 'topLeftRadius',
  topRight: 'topRightRadius',
  bottomRight: 'bottomRightRadius',
  bottomLeft: 'bottomLeftRadius',
};

/**
 * The paint lists that recolor each selected layer's first solid paint.
 * @param kind whether the first fill or the first stroke changes.
 * @param hex the replacement `#rrggbb` color.
 * @param ids the selected layer ids.
 * @param editor the mounted editor holding the graph.
 * @returns the changes by node id, skipping layers without a solid first paint.
 */
function paintChanges(kind: 'fill' | 'stroke', hex: string, ids: readonly string[], editor: Editor): Map<string, Partial<SceneNode>> {
  const out = new Map<string, Partial<SceneNode>>();
  const channels = hexChannels(hex);
  for (const id of ids) {
    const node = editor.graph.getNode(id);
    if (node === undefined) continue;
    if (kind === 'fill') {
      const paints = node.fills;
      const paint = paints?.[0];
      if (paints === undefined || paint === undefined || paint.type !== 'SOLID') continue;
      const next = [...paints];
      next[0] = { ...paint, color: { ...paint.color, ...channels } };
      out.set(id, { fills: next });
    } else {
      const paints = node.strokes;
      const paint = paints?.[0];
      if (paints === undefined || paint === undefined || paint.type !== 'SOLID') continue;
      const next = [...paints];
      next[0] = { ...paint, color: { ...paint.color, ...channels } };
      out.set(id, { strokes: next });
    }
  }
  return out;
}

/** What the React inspector can ask of the mounted canvas. */
export interface CanvasBridge {
  component: Component;
  snapshot(): CanvasSnapshot;
  subscribe(listener: (snapshot: CanvasSnapshot) => void): () => void;
  notify(): void;
  select(id: string, mode: SelectionMode): void;
  clearSelection(): void;
  toggleExpand(id: string): void;
  toggleVisibility(id: string): void;
  toggleLock(id: string): void;
  rename(id: string, name: string): void;
  setVisible(visible: boolean): void;
  duplicateSelection(): void;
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
  dispose(): void;
}

/**
 * Provide the React inspector with a plain snapshot of the Vue editor and a
 * small set of mutations. The Vue composables only exist inside their provider
 * tree, so a hidden component reads them and hands the results out through this
 * object.
 * @param editor the mounted editor.
 * @param toolFor the panel tool the editor is showing.
 * @param isFit whether the last zoom action was a fit.
 * @param isLinked whether the page holds a linked layer the JSX writer would flatten.
 * @returns the bridge, whose component must render inside LayerTreeRoot.
 */
export function createCanvasBridge(editor: Editor, toolFor: (tool: string) => CanvasTool, isFit: () => boolean, isLinked: () => boolean): CanvasBridge {
  const listeners = new Set<(snapshot: CanvasSnapshot) => void>();
  let current = EMPTY_SNAPSHOT;
  let scheduled = false;
  let ready = false;
  let mounted: {
    tree: ReturnType<typeof useLayerTree>;
    position: ReturnType<typeof usePosition>;
    appearance: ReturnType<typeof useAppearance>;
    typography: ReturnType<typeof useTypography>;
    effects: ReturnType<typeof useEffectsControls>;
  } | null = null;

  const build = (): CanvasSnapshot => {
    if (mounted === null) return EMPTY_SNAPSHOT;
    const { tree, position, appearance, typography } = mounted;
    const nodes = editor.getSelectedNodes();
    const pageId = editor.state.currentPageId;
    const page = editor.graph.getNode(pageId);
    const selection: SelectedLayer[] = nodes.map((node) => {
      const parent = node.parentId === null || node.parentId === pageId ? undefined : editor.graph.getNode(node.parentId);
      return { id: node.id, name: node.name, type: node.type, parentName: parent?.name ?? '' };
    });
    const rows: LayerRowView[] = tree.visibleRows.value.map((row) => ({
      id: row.node.id,
      name: row.node.name,
      type: row.node.type,
      level: row.level,
      hasChildren: row.hasChildren,
      expanded: tree.expanded.value.includes(row.node.id),
      visible: row.node.visible,
      locked: row.node.locked,
      selected: tree.selectedIds.value.has(row.node.id),
    }));
    const primary = position.node.value ?? position.nodes.value[0];
    const singleNode = nodes.length === 1 ? nodes[0] : undefined;
    const corners = appearance.hasCornerRadius.value ? sharedCorners(nodes) : null;
    const properties: CanvasProperties = {
      ids: [...position.ids.value],
      name: primary?.name ?? null,
      type: primary?.type ?? null,
      fill: nodes.length === 0 ? null : sharedHex(nodes, 'fills'),
      stroke: nodes.length === 0 ? null : sharedHex(nodes, 'strokes'),
      fills: singleNode === undefined ? null : singleNode.fills.map((paint) => paintRow(paint, singleNode.width, singleNode.height)),
      strokes: singleNode === undefined ? null : singleNode.strokes.map((paint) => strokeRow(paint, singleNode.width, singleNode.height)),
      effects: singleNode === undefined ? null : singleNode.effects.map(effectRow),
      corners,
      blendMode: sharedBlend(nodes),
      x: numberOrNull(position.prop('x').value),
      y: numberOrNull(position.prop('y').value),
      width: numberOrNull(position.prop('width').value),
      height: numberOrNull(position.prop('height').value),
      rotation: numberOrNull(position.prop('rotation').value),
      radius: sharedRadius(corners),
      opacity: numberOrNull(appearance.opacityPercent.value),
      visible: appearance.visibilityState.value === 'mixed' ? null : appearance.visibilityState.value === 'visible',
      text: typography.node.value?.type === 'TEXT'
        ? { family: typography.fontFamily.value, weight: typography.fontWeight.value, fontSize: typography.fontSize.value }
        : null,
    };
    const selectionText = nodes.length === 1 && nodes[0]?.type === 'TEXT';
    return {
      selection,
      rows,
      properties,
      isText: selectionText,
      canUndo: editor.undo.canUndo,
      canRedo: editor.undo.canRedo,
      zoom: editor.state.zoom,
      viewport: { panX: editor.state.panX, panY: editor.state.panY, zoom: editor.state.zoom },
      notes: page === undefined ? [] : designNotes(editor.graph, page),
      tool: toolFor(editor.state.activeTool),
      fit: isFit(),
      pageName: page?.name ?? '',
      hasLinkedLayers: isLinked(),
    };
  };

  const emit = (): void => {
    current = build();
    for (const listener of listeners) listener(current);
  };

  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      emit();
    });
  };

  /** The paints each selected layer had before a color preview began. */
  const colorPaints = {
    fill: new Map<string, Fill[]>(),
    stroke: new Map<string, Stroke[]>(),
  };

  /** The paints each selected layer had before one paint preview began. */
  const paintBefore = {
    fill: new Map<string, Fill[]>(),
    stroke: new Map<string, Stroke[]>(),
  };

  /**
   * Apply one color to the selection, live while typing and with undo on commit.
   * @param kind whether the first fill or the first stroke changes.
   * @param changes the per-node paint lists from paintChanges.
   * @param commit whether this write ends the edit and gets an undo entry.
   */
  const applyColor = (kind: 'fill' | 'stroke', changes: Map<string, Partial<SceneNode>>, commit: boolean): void => {
    const label = kind === 'fill' ? 'Change fill' : 'Change stroke';
    if (!commit) {
      for (const [id, change] of changes) {
        if (kind === 'fill') {
          if (!colorPaints.fill.has(id)) {
            const paints = editor.graph.getNode(id)?.fills;
            if (Array.isArray(paints)) colorPaints.fill.set(id, paints);
          }
        } else {
          if (!colorPaints.stroke.has(id)) {
            const paints = editor.graph.getNode(id)?.strokes;
            if (Array.isArray(paints)) colorPaints.stroke.set(id, paints);
          }
        }
        editor.updateNode(id, change);
      }
      return;
    }
    editor.undo.runBatch(label, () => {
      for (const [id, change] of changes) {
        if (kind === 'fill') {
          const previous = colorPaints.fill.get(id);
          if (previous !== undefined) editor.commitNodeUpdate(id, { fills: previous }, label);
          else editor.updateNodeWithUndo(id, change, label);
        } else {
          const previous = colorPaints.stroke.get(id);
          if (previous !== undefined) editor.commitNodeUpdate(id, { strokes: previous }, label);
          else editor.updateNodeWithUndo(id, change, label);
        }
      }
    });
    colorPaints[kind].clear();
  };

  const stopEvents = [
    editor.onEditorEvent('history:changed', schedule),
    editor.onEditorEvent('selection:changed', schedule),
    editor.onEditorEvent('viewport:changed', schedule),
    editor.onEditorEvent('tool:changed', schedule),
    editor.onEditorEvent('node:updated', schedule),
    editor.onEditorEvent('node:previewUpdated', schedule),
    editor.onEditorEvent('graph:replaced', schedule),
    editor.onEditorEvent('page:changed', schedule),
  ];

  const Bridge = defineComponent({
    name: 'DesignInspectorBridge',
    setup() {
      const tree = useLayerTree();
      const position = usePosition();
      const appearance = useAppearance();
      const typography = useTypography();
      const effects = useEffectsControls();
      mounted = { tree, position, appearance, typography, effects };
      const stopWatch = watch(
        () => [
          tree.treeVersion.value,
          tree.expanded.value.join(','),
          [...tree.selectedIds.value].join(','),
          position.prop('x').value,
          position.prop('y').value,
          position.prop('width').value,
          position.prop('height').value,
          position.prop('rotation').value,
          appearance.opacityPercent.value,
          appearance.cornerRadiusValue.value,
          appearance.blendModeValue.value,
          appearance.visibilityState.value,
          typography.fontFamily.value,
          typography.fontWeight.value,
          typography.fontSize.value,
        ],
        schedule,
        { flush: 'post' },
      );
      onScopeDispose(stopWatch);
      ready = true;
      schedule();
      return () => null;
    },
  });

  return {
    component: Bridge,
    snapshot: () => {
      if (ready) current = build();
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: schedule,
    select(id, mode) {
      mounted?.tree.select(id, { additive: mode === 'add', range: mode === 'range' });
    },
    clearSelection() {
      editor.clearSelection();
    },
    toggleExpand(id) {
      mounted?.tree.toggleExpand(id);
    },
    toggleVisibility(id) {
      mounted?.tree.toggleVisibility(id);
    },
    toggleLock(id) {
      mounted?.tree.toggleLock(id);
    },
    rename(id, name) {
      mounted?.tree.rename(id, name);
    },
    setVisible(visible) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      editor.undo.runBatch('Change visibility', () => {
        for (const id of ids) editor.updateNodeWithUndo(id, { visible }, 'Change visibility');
      });
    },
    duplicateSelection() {
      if (editor.state.selectedIds.size === 0) return;
      editor.duplicateSelected();
    },
    changeOrder(change) {
      if (editor.state.selectedIds.size === 0) return;
      if (change === 'forward') editor.bringForward();
      else editor.sendBackward();
    },
    alignSelection(axis, align) {
      const ids = [...editor.state.selectedIds];
      if (ids.length < 2) return;
      editor.undo.runBatch('Align layers', () => editor.alignNodes(ids, axis, align));
    },
    setColor(kind, hex, commit) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0 || !HEX_COLOR.test(hex)) return;
      const changes = paintChanges(kind, hex, ids, editor);
      if (changes.size === 0) return;
      applyColor(kind, changes, commit);
    },
    addPaint(kind, color) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      const label = kind === 'fill' ? 'Add fill' : 'Add stroke';
      editor.undo.runBatch(label, () => {
        for (const id of ids) {
          const node = editor.graph.getNode(id);
          if (node === undefined) continue;
          if (kind === 'fill') {
            editor.updateNodeWithUndo(id, { fills: [...node.fills, defaultPaint('fill', color)] }, label);
            continue;
          }
          const stroke = defaultPaint('stroke', color);
          if (!isStrokePaint(stroke)) continue;
          editor.updateNodeWithUndo(id, { strokes: [...node.strokes, stroke] }, label);
        }
      });
    },
    removePaint(kind, index) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      const label = kind === 'fill' ? 'Remove fill' : 'Remove stroke';
      editor.undo.runBatch(label, () => {
        for (const id of ids) {
          const node = editor.graph.getNode(id);
          if (node === undefined) continue;
          if (kind === 'fill') editor.updateNodeWithUndo(id, { fills: node.fills.filter((_, current) => current !== index) }, label);
          else editor.updateNodeWithUndo(id, { strokes: node.strokes.filter((_, current) => current !== index) }, label);
        }
      });
    },
    setPaint(kind, index, patch, commit) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      const label = kind === 'fill' ? 'Change fill' : 'Change stroke';
      if (!commit) {
        for (const id of ids) {
          const node = editor.graph.getNode(id);
          if (node === undefined) continue;
          if (kind === 'fill') {
            const list = node.fills;
            const current = list[index];
            if (current === undefined) continue;
            if (!paintBefore.fill.has(id)) paintBefore.fill.set(id, list);
            const next = [...list];
            next[index] = applyPaintPatch(current, patch, node.width, node.height);
            editor.updateNode(id, { fills: next });
            continue;
          }
          const list = node.strokes;
          const current = list[index];
          if (current === undefined) continue;
          if (!paintBefore.stroke.has(id)) paintBefore.stroke.set(id, list);
          const next = [...list];
          const changed = applyPaintPatch(current, patch, node.width, node.height);
          if (!isStrokePaint(changed)) continue;
          next[index] = changed;
          editor.updateNode(id, { strokes: next });
        }
        return;
      }
      const before = kind === 'fill' ? paintBefore.fill : paintBefore.stroke;
      if (before.size === 0) {
        editor.undo.runBatch(label, () => {
          for (const id of ids) {
            const node = editor.graph.getNode(id);
            if (node === undefined) continue;
            if (kind === 'fill') {
              const list = node.fills;
              const current = list[index];
              if (current === undefined) continue;
              const next = [...list];
              next[index] = applyPaintPatch(current, patch, node.width, node.height);
              editor.updateNodeWithUndo(id, { fills: next }, label);
              continue;
            }
            const list = node.strokes;
            const current = list[index];
            if (current === undefined) continue;
            const next = [...list];
            const changed = applyPaintPatch(current, patch, node.width, node.height);
            if (!isStrokePaint(changed)) continue;
            next[index] = changed;
            editor.updateNodeWithUndo(id, { strokes: next }, label);
          }
        });
        return;
      }
      editor.undo.runBatch(label, () => {
        if (kind === 'fill') {
          for (const [id, previous] of paintBefore.fill) editor.commitNodeUpdate(id, { fills: previous }, label);
          paintBefore.fill.clear();
          return;
        }
        for (const [id, previous] of paintBefore.stroke) editor.commitNodeUpdate(id, { strokes: previous }, label);
        paintBefore.stroke.clear();
      });
    },
    addEffect(type) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      const effect = defaultEffect(type);
      editor.undo.runBatch('Add effect', () => {
        for (const id of ids) {
          const node = editor.graph.getNode(id);
          if (node === undefined) continue;
          editor.updateNodeWithUndo(id, { effects: [...node.effects, effect] }, 'Add effect');
        }
      });
    },
    removeEffect(index) {
      const ids = [...editor.state.selectedIds];
      if (ids.length === 0) return;
      editor.undo.runBatch('Remove effect', () => {
        for (const id of ids) {
          const node = editor.graph.getNode(id);
          if (node === undefined) continue;
          editor.updateNodeWithUndo(id, { effects: node.effects.filter((_, current) => current !== index) }, 'Remove effect');
        }
      });
    },
    setEffect(index, patch, commit) {
      if (mounted === null) return;
      const current = editor.getSelectedNodes()[0]?.effects[index];
      if (current === undefined) return;
      const next: Effect = applyEffectPatch(current, patch);
      if (commit) mounted.effects.commitEffect(index, next);
      else mounted.effects.scrubEffect(index, next);
    },
    previewCorner(corner, value) {
      mounted?.appearance.updateCornerProp(CORNER_FIELDS[corner], value);
    },
    commitCorner(corner, value, previous) {
      mounted?.appearance.commitCornerProp(CORNER_FIELDS[corner], value, previous);
    },
    setBlendMode(mode) {
      mounted?.appearance.setBlendMode(mode);
    },
    preview(prop, value) {
      if (mounted === null) return;
      if (prop === 'radius') mounted.appearance.updateUniformRadius(value);
      else if (prop === 'opacity') mounted.appearance.updateProp('opacityPercent', value);
      else if (prop === 'fontSize') mounted.typography.updateProp('fontSize', value);
      else mounted.position.updateProp(prop, value);
    },
    commit(prop, value, previous) {
      if (mounted === null) return;
      if (prop === 'radius') {
        mounted.appearance.updateUniformRadius(value);
        mounted.appearance.commitUniformRadius();
      } else if (prop === 'opacity') mounted.appearance.commitProp('opacityPercent', value, previous);
      else if (prop === 'fontSize') mounted.typography.commitProp('fontSize', value, previous);
      else mounted.position.commitProp(prop, value, previous);
    },
    setFamily(family) {
      void mounted?.typography.setFamily(family);
    },
    setWeight(weight) {
      void mounted?.typography.setWeight(weight);
    },
    dispose() {
      for (const stop of stopEvents) stop();
      listeners.clear();
      mounted = null;
      ready = false;
    },
  };
}

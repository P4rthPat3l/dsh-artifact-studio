import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph';
import { descendants, isNodeVisible } from './scene-walk.js';

/** One note pinned to a layer, in page coordinates. */
export interface DesignNote {
  /** The parent layer's id, stable within one compiled document. */
  nodeId: string;
  /** The layer's name, used as the card heading. */
  title: string;
  /** The note text, as the hidden Text layer carries it. */
  text: string;
  /** The pinned layer's box in page coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The notes a design carries: hidden Text layers named \`Note\`, pinned to the layer
 * they sit in. Several notes on one layer share one pin and one card.
 * @param graph the scene graph.
 * @param page the page node.
 * @returns the notes in reading order.
 */
export function designNotes(graph: SceneGraph, page: SceneNode): DesignNote[] {
  const byLayer = new Map<string, DesignNote>();
  for (const node of descendants(graph, page)) {
    if (node.type !== 'TEXT' || node.name !== 'Note' || node.visible !== false) continue;
    const text = node.text.trim();
    if (text === '') continue;
    const parentId = node.parentId;
    if (parentId === null || parentId === page.id) continue;
    const parent = graph.getNode(parentId);
    if (parent === undefined || !isNodeVisible(graph, parent)) continue;
    const bounds = graph.getAbsoluteBounds(parent.id);
    if (bounds.width < 1 || bounds.height < 1) continue;
    const current = byLayer.get(parent.id);
    if (current === undefined) {
      byLayer.set(parent.id, {
        nodeId: parent.id,
        title: parent.name || 'Note',
        text,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    } else {
      current.text += '\n\n' + text;
    }
  }
  return [...byLayer.values()].sort((left, right) => left.y - right.y || left.x - right.x);
}

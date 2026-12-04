import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph';

/**
 * Every node below the page, depth first.
 * @param graph the scene graph.
 * @param page the page node.
 * @returns the nodes.
 */
export function descendants(graph: SceneGraph, page: SceneNode): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node === undefined) return;
    out.push(node);
    for (const child of node.childIds) visit(child);
  };
  for (const id of page.childIds) visit(id);
  return out;
}

/**
 * Whether a node and every ancestor are visible.
 * @param graph the scene graph.
 * @param node the node.
 * @returns whether the node is drawn.
 */
export function isNodeVisible(graph: SceneGraph, node: SceneNode): boolean {
  let current: SceneNode | undefined = node;
  let guard = 0;
  while (current !== undefined && guard < 200) {
    if (current.visible === false) return false;
    current = current.parentId === null ? undefined : graph.getNode(current.parentId);
    guard += 1;
  }
  return true;
}

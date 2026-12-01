import type { Fill, GeometryPath, SceneGraph, SceneNode } from '@open-pencil/scene-graph';

/** Figma's identity gradient map, so a substituted paint covers the layer it replaces. */
const IDENTITY_GRADIENT = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

/**
 * The same paint with its alpha carried by a gradient stop, or null when the paint is opaque.
 *
 * The engine's SVG writer (0.16.0) turns a solid paint into hex, which has no alpha, and ignores
 * a gradient paint's opacity, so a pill drawn at `#ffffff1f` exports as solid white. A gradient
 * stop keeps its alpha, so a translucent paint becomes a two-stop gradient of one colour. The
 * engine paints `fill.opacity` and replaces the colour's own alpha (`setAlphaf`), so that field
 * is the alpha to keep. Delete this with the engine upgrade that emits `fill-opacity` itself.
 */
function withPaintedAlpha(fill: Fill): Fill | null {
  if (!fill.visible || !(fill.opacity < 1)) return null;
  if (fill.type === 'SOLID') {
    const color = { ...fill.color, a: fill.opacity };
    return {
      ...fill,
      type: 'GRADIENT_LINEAR',
      gradientStops: [
        { color, position: 0 },
        { color: { ...color }, position: 1 },
      ],
      gradientTransform: IDENTITY_GRADIENT,
    };
  }
  if (fill.type.startsWith('GRADIENT') && fill.gradientStops !== undefined) {
    return {
      ...fill,
      opacity: 1,
      gradientStops: fill.gradientStops.map((stop) => ({
        ...stop,
        color: { ...stop.color, a: stop.color.a * fill.opacity },
      })),
    };
  }
  return null;
}

/** The paints with their painted alpha, or null when every one is opaque. */
function withAlphaFills(fills: readonly Fill[]): Fill[] | null {
  let changed = false;
  const next = fills.map((fill) => {
    const replacement = withPaintedAlpha(fill);
    if (replacement === null) return fill;
    changed = true;
    return replacement;
  });
  return changed ? next : null;
}

/** One node's paints, kept so the draw leaves the graph as it found it. */
interface PaintedNode {
  node: SceneNode;
  fills: Fill[];
}

/** One path's own paints, kept for the same reason. */
interface PaintedPath {
  path: GeometryPath;
  fills: Fill[];
}

/**
 * Draw an SVG with every translucent paint at the alpha the canvas gives it.
 *
 * The engine's SVG writer drops a paint's alpha (see {@link withPaintedAlpha}). Each translucent
 * paint is swapped for a gradient of the same colour before the draw, and the graph is restored
 * after it, so a live document is unchanged by its own export. Only the given roots and their
 * descendants are swapped.
 */
export function withFillAlpha<T>(graph: SceneGraph, rootIds: readonly string[], draw: () => T): T {
  const nodes: PaintedNode[] = [];
  const paths: PaintedPath[] = [];
  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node === undefined) return;
    const fills = withAlphaFills(node.fills);
    if (fills !== null) {
      nodes.push({ node, fills: node.fills });
      node.fills = fills;
    }
    for (const path of node.fillGeometry) {
      if (path.fills === undefined) continue;
      const pathFills = withAlphaFills(path.fills);
      if (pathFills === null) continue;
      paths.push({ path, fills: path.fills });
      path.fills = pathFills;
    }
    for (const child of node.childIds) visit(child);
  };
  for (const id of rootIds) visit(id);
  try {
    return draw();
  } finally {
    for (const { node, fills } of nodes) node.fills = fills;
    for (const { path, fills } of paths) path.fills = fills;
  }
}

import {
  DEFAULT_GRADIENT_TRANSFORM,
  applyGradientTransform,
  defaultGradientStops,
  invertGradientTransform,
  linearGradientTransform,
} from '@open-pencil/scene-graph/gradient';
import type { Color, Effect, Fill, GradientStop, SceneNode, Stroke } from '@open-pencil/scene-graph';

/** Which paint list a row edits. */
export type PaintKind = 'fill' | 'stroke';

/** The paint kinds the inspector can edit. */
export type PaintViewType = 'SOLID' | 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR' | 'GRADIENT_DIAMOND' | 'OTHER';

/** A stroke's cap, limited to the values the inspector offers. */
type StrokeCapView = 'NONE' | 'ROUND' | 'SQUARE';

/** A stroke's join, limited to the values the inspector offers. */
type StrokeJoinView = 'MITER' | 'BEVEL' | 'ROUND';

/** The dash presets the inspector offers. */
type DashPreset = 'solid' | 'dashed' | 'dotted';

/** The effect kinds the inspector offers. */
export type EffectViewType = Effect['type'];

/** One gradient stop as the inspector edits it. */
export interface PaintStop {
  /** The stop color as `#rrggbb`. */
  color: string;
  /** The stop alpha, 0 to 100. */
  alpha: number;
  /** The stop position, 0 to 100. */
  position: number;
}

/** One fill or stroke paint as the inspector shows it. */
export interface PaintRow {
  type: PaintViewType;
  /** The solid color, or a gradient's first stop. */
  color: string;
  /** The paint's own alpha, 0 to 100. */
  alpha: number;
  visible: boolean;
  /** The gradient stops, or null for a solid or an unsupported paint. */
  stops: PaintStop[] | null;
  /** The linear gradient's screen angle in degrees, 0 to 360. */
  angle: number | null;
}

/** One stroke paint, with the geometry a stroke carries. */
export interface StrokeRow extends PaintRow {
  weight: number;
  align: Stroke['align'];
  cap: StrokeCapView;
  join: StrokeJoinView;
  dash: DashPreset;
}

/** One effect as the inspector shows it. */
export interface EffectRow {
  type: EffectViewType;
  color: string;
  /** The shadow color alpha, 0 to 100. */
  alpha: number;
  x: number;
  y: number;
  /** The shadow or blur radius. */
  blur: number;
  spread: number;
  visible: boolean;
}

/** A layer's four corners, or null where a mixed selection disagrees. */
export interface CornerValues {
  topLeft: number | null;
  topRight: number | null;
  bottomRight: number | null;
  bottomLeft: number | null;
}

/** The fields one paint edit can change. */
export interface PaintPatch {
  type?: PaintViewType;
  color?: string;
  alpha?: number;
  visible?: boolean;
  stops?: PaintStop[];
  angle?: number;
  weight?: number;
  align?: Stroke['align'];
  cap?: StrokeCapView;
  join?: StrokeJoinView;
  dash?: DashPreset;
}

/** The fields one effect edit can change. */
export interface EffectPatch {
  type?: EffectViewType;
  color?: string;
  alpha?: number;
  x?: number;
  y?: number;
  blur?: number;
  spread?: number;
  visible?: boolean;
}

/** Clamp a percent to 0 to 100. */
function percent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** One color channel as a two-digit hex pair. */
function channelHex(value: number): string {
  return Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0');
}

/**
 * A color as `#rrggbb`, dropping alpha.
 * @param color the engine color.
 * @returns the hex text.
 */
function colorToHex(color: Color): string {
  return '#' + channelHex(color.r) + channelHex(color.g) + channelHex(color.b);
}

/**
 * A `#rrggbb` color with an optional alpha.
 * @param hex the text.
 * @param alpha the alpha, 0 to 1.
 * @returns the engine color.
 */
function hexToColor(hex: string, alpha = 1): Color {
  const byte = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16) / 255;
  return { r: byte(1), g: byte(3), b: byte(5), a: alpha };
}

/** Whether a paint type is a gradient. */
function isGradientType(type: Fill['type']): boolean {
  return type === 'GRADIENT_LINEAR' || type === 'GRADIENT_RADIAL' || type === 'GRADIENT_ANGULAR' || type === 'GRADIENT_DIAMOND';
}

/** Whether a paint is a stroke at runtime. */
export function isStrokePaint(paint: Fill): paint is Stroke {
  return 'weight' in paint;
}

/** The inspector's type for an engine paint type. */
function paintViewType(type: Fill['type']): PaintViewType {
  if (type === 'SOLID') return 'SOLID';
  if (type === 'GRADIENT_LINEAR') return 'GRADIENT_LINEAR';
  if (type === 'GRADIENT_RADIAL') return 'GRADIENT_RADIAL';
  if (type === 'GRADIENT_ANGULAR') return 'GRADIENT_ANGULAR';
  if (type === 'GRADIENT_DIAMOND') return 'GRADIENT_DIAMOND';
  return 'OTHER';
}

/** The inspector's dash preset for a dash pattern. */
function dashPreset(pattern: readonly number[] | undefined): DashPreset {
  if (pattern === undefined || pattern.length === 0) return 'solid';
  return pattern[0] !== undefined && pattern[0] <= 1 ? 'dotted' : 'dashed';
}

/** The dash pattern for a preset. */
function dashPattern(preset: DashPreset, weight: number): number[] {
  if (preset === 'solid') return [];
  const unit = Math.max(1, weight);
  return preset === 'dotted' ? [unit, unit * 2] : [unit * 3, unit * 2];
}

/** Normalize an angle to 0 up to 360. */
function normalizeAngle(angle: number): number {
  const wrapped = angle % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/**
 * The screen angle of a linear gradient.
 * @param paint the gradient paint.
 * @param width the layer width.
 * @param height the layer height.
 * @returns the angle in degrees, or null for a non-linear paint.
 */
function gradientAngle(paint: Fill, width: number, height: number): number | null {
  if (paint.type !== 'GRADIENT_LINEAR' || paint.gradientTransform === undefined) return null;
  const inverse = invertGradientTransform(paint.gradientTransform);
  const start = applyGradientTransform(inverse, { x: 0, y: 0.5 });
  const end = applyGradientTransform(inverse, { x: 1, y: 0.5 });
  const dx = (end.x - start.x) * Math.max(1, width);
  const dy = (end.y - start.y) * Math.max(1, height);
  return Math.round(normalizeAngle((Math.atan2(dy, dx) * 180) / Math.PI));
}

/**
 * A linear gradient transform for a screen angle that spans the layer's box.
 * @param angle the angle in degrees, 0 running left to right.
 * @param width the layer width.
 * @param height the layer height.
 * @returns the transform.
 */
function gradientTransformForAngle(angle: number, width: number, height: number): NonNullable<Fill['gradientTransform']> {
  const radians = (normalizeAngle(angle) * Math.PI) / 180;
  const unitX = Math.cos(radians) / Math.max(1, width);
  const unitY = Math.sin(radians) / Math.max(1, height);
  const length = Math.hypot(unitX, unitY) || 1;
  const dx = unitX / length;
  const dy = unitY / length;
  const reachX = dx === 0 ? Number.POSITIVE_INFINITY : 0.5 / Math.abs(dx);
  const reachY = dy === 0 ? Number.POSITIVE_INFINITY : 0.5 / Math.abs(dy);
  const reach = Math.min(reachX, reachY);
  return linearGradientTransform(
    { x: 0.5 - dx * reach, y: 0.5 - dy * reach },
    { x: 0.5 + dx * reach, y: 0.5 + dy * reach },
    Math.max(1, width),
    Math.max(1, height),
  );
}

/** One gradient stop as the inspector shows it. */
function stopRow(stop: GradientStop): PaintStop {
  return { color: colorToHex(stop.color), alpha: Math.round(percent(stop.color.a * 100)), position: Math.round(stop.position * 1000) / 10 };
}

/** One inspector stop as the engine stores it. */
function stopValue(stop: PaintStop): GradientStop {
  const alpha = percent(stop.alpha) / 100;
  return { color: hexToColor(stop.color, alpha), position: percent(stop.position) / 100 };
}

/**
 * One paint as the inspector shows it.
 * @param paint the engine paint.
 * @param width the layer width.
 * @param height the layer height.
 * @returns the row.
 */
export function paintRow(paint: Fill, width: number, height: number): PaintRow {
  const type = paintViewType(paint.type);
  const stops = paint.gradientStops?.map(stopRow) ?? null;
  const first = stops?.[0];
  return {
    type,
    color: type === 'SOLID' || first === undefined ? colorToHex(paint.color) : first.color,
    alpha: Math.round(percent(paint.opacity * 100)),
    visible: paint.visible,
    stops: isGradientType(paint.type) ? stops : null,
    angle: gradientAngle(paint, width, height),
  };
}

/**
 * One stroke as the inspector shows it.
 * @param stroke the engine stroke.
 * @param width the layer width.
 * @param height the layer height.
 * @returns the row.
 */
export function strokeRow(stroke: Stroke, width: number, height: number): StrokeRow {
  const cap: StrokeCapView = stroke.cap === 'ROUND' || stroke.cap === 'SQUARE' ? stroke.cap : 'NONE';
  const join: StrokeJoinView = stroke.join === 'BEVEL' || stroke.join === 'ROUND' ? stroke.join : 'MITER';
  return {
    ...paintRow(stroke, width, height),
    weight: stroke.weight,
    align: stroke.align,
    cap,
    join,
    dash: dashPreset(stroke.dashPattern),
  };
}

/**
 * Change one paint into the requested kind, keeping what the new kind can carry.
 * @param current the stored paint.
 * @param type the requested kind.
 * @returns the changed paint.
 */
function convertPaint(current: Fill, type: PaintViewType): Fill {
  if (type === 'OTHER') return current;
  if (type === 'SOLID') {
    const color = isGradientType(current.type) ? current.gradientStops?.[0]?.color ?? current.color : current.color;
    const solid: Fill = { type: 'SOLID', color: { ...color }, opacity: current.opacity, visible: current.visible };
    if (current.blendMode !== undefined) solid.blendMode = current.blendMode;
    if (!isStrokePaint(current)) return solid;
    const stroke: Stroke = { ...solid, weight: current.weight, align: current.align };
    if (current.cap !== undefined) stroke.cap = current.cap;
    if (current.join !== undefined) stroke.join = current.join;
    if (current.dashPattern !== undefined) stroke.dashPattern = current.dashPattern;
    return stroke;
  }
  const stops = current.gradientStops?.length ? current.gradientStops : defaultGradientStops(current.color);
  return {
    ...current,
    type,
    gradientStops: stops,
    gradientTransform: current.gradientTransform ?? { ...DEFAULT_GRADIENT_TRANSFORM },
  };
}

/** The stroke fields a paint patch changes. */
function strokeChanges(patch: PaintPatch, weight: number): Partial<Stroke> {
  const changes: Partial<Stroke> = {};
  if (patch.weight !== undefined) changes.weight = Math.max(0, patch.weight);
  if (patch.align !== undefined) changes.align = patch.align;
  if (patch.cap !== undefined) changes.cap = patch.cap;
  if (patch.join !== undefined) changes.join = patch.join;
  if (patch.dash !== undefined) changes.dashPattern = dashPattern(patch.dash, Math.max(1, patch.weight ?? weight));
  return changes;
}

/**
 * Apply one inspector edit to a stored paint.
 * @param current the stored paint.
 * @param patch the edit.
 * @param width the layer width.
 * @param height the layer height.
 * @returns the changed paint.
 */
export function applyPaintPatch(current: Fill, patch: PaintPatch, width: number, height: number): Fill {
  let next = current;
  if (patch.type !== undefined && patch.type !== paintViewType(current.type)) next = convertPaint(current, patch.type);
  if (patch.visible !== undefined) next = { ...next, visible: patch.visible };
  if (patch.alpha !== undefined) next = { ...next, opacity: percent(patch.alpha) / 100 };
  if (next.type === 'SOLID' && patch.color !== undefined) next = { ...next, color: hexToColor(patch.color) };
  if (isGradientType(next.type)) {
    if (patch.stops !== undefined) next = { ...next, gradientStops: patch.stops.map(stopValue) };
    if (patch.angle !== undefined) {
      const angle = normalizeAngle(patch.angle);
      if (angle !== gradientAngle(next, width, height)) next = { ...next, gradientTransform: gradientTransformForAngle(angle, width, height) };
    }
  }
  if (isStrokePaint(next)) next = { ...next, ...strokeChanges(patch, next.weight) };
  return next;
}

/**
 * A new paint for an empty list.
 * @param kind whether the paint is a fill or a stroke.
 * @param color the solid color as `#rrggbb`, defaulting to the engine's shape gray.
 * @returns the paint.
 */
export function defaultPaint(kind: PaintKind, color = '#d9d9d9'): Fill {
  const paint: Fill = { type: 'SOLID', color: hexToColor(color), opacity: 1, visible: true };
  if (kind === 'fill') return paint;
  const stroke: Stroke = { ...paint, weight: 1, align: 'INSIDE' };
  return stroke;
}

/**
 * One effect as the inspector shows it.
 * @param effect the engine effect.
 * @returns the row.
 */
export function effectRow(effect: Effect): EffectRow {
  return {
    type: effect.type,
    color: colorToHex(effect.color),
    alpha: Math.round(percent(effect.color.a * 100)),
    x: effect.offset.x,
    y: effect.offset.y,
    blur: effect.radius,
    spread: effect.spread,
    visible: effect.visible,
  };
}

/**
 * Apply one inspector edit to a stored effect.
 * @param current the stored effect.
 * @param patch the edit.
 * @returns the changed effect.
 */
export function applyEffectPatch(current: Effect, patch: EffectPatch): Effect {
  return {
    ...current,
    type: patch.type ?? current.type,
    color: hexToColor(patch.color ?? colorToHex(current.color), percent(patch.alpha ?? current.color.a * 100) / 100),
    offset: {
      x: patch.x ?? current.offset.x,
      y: patch.y ?? current.offset.y,
    },
    radius: patch.blur ?? current.radius,
    spread: patch.spread ?? current.spread,
    visible: patch.visible ?? current.visible,
  };
}

/**
 * A new effect of the requested kind, matching the engine's own default shadow.
 * @param type the effect kind.
 * @returns the effect.
 */
export function defaultEffect(type: EffectViewType): Effect {
  const shadow = type === 'DROP_SHADOW' || type === 'INNER_SHADOW';
  return {
    type,
    color: { r: 0, g: 0, b: 0, a: shadow ? 0.25 : 1 },
    offset: { x: 0, y: shadow ? 4 : 0 },
    radius: 4,
    spread: 0,
    visible: true,
  };
}

/**
 * A layer's four corners, using the independent fields when it has them.
 * @param node the layer.
 * @returns the corners.
 */
export function cornerValues(node: SceneNode): CornerValues {
  if (node.independentCorners) {
    return {
      topLeft: node.topLeftRadius,
      topRight: node.topRightRadius,
      bottomRight: node.bottomRightRadius,
      bottomLeft: node.bottomLeftRadius,
    };
  }
  return {
    topLeft: node.cornerRadius,
    topRight: node.cornerRadius,
    bottomRight: node.cornerRadius,
    bottomLeft: node.cornerRadius,
  };
}

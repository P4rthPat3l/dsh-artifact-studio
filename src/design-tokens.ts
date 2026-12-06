/** The colors, text styles, and spacing a mockup paints, as W3C design tokens (DTCG 2025.10). No engine import: the worker collects the uses. */

/** The part a painted color plays in its layer. */
type ColorRole = 'text' | 'surface' | 'border' | 'shadow' | 'other';

/** One painted color: its channels from 0 to 1 and the alpha it is painted at. */
interface ColorUse {
  role: ColorRole;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

/** One text style a visible text layer uses. */
interface TextUse {
  family: string;
  size: number;
  weight: number;
  letterSpacing: number;
  lineHeight: number | null;
}

/** One gap or padding a visible flex frame uses. */
interface SpaceUse {
  kind: 'gap' | 'padding';
  value: number;
}

export interface TokenUsage {
  colors: ColorUse[];
  texts: TextUse[];
  spaces: SpaceUse[];
}

/** The multiplier browsers use for `normal`, which DTCG writes for an undeclared line height. */
const AUTO_LINE_HEIGHT = 1.2;

/** How many layers use one token, and its DTCG value. */
interface Tally {
  count: number;
  value: Record<string, unknown>;
}

/**
 * Round to six decimals, enough to hold every painted value without float noise.
 * @param value the number.
 * @returns the rounded number.
 */
function round(value: number): number {
  return Number(value.toFixed(6));
}

/**
 * One channel as two lowercase hex digits.
 * @param value the channel from 0 to 1.
 * @returns the digits.
 */
function channelHex(value: number): string {
  return Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
}

/**
 * Count one use of a token, creating it on first use. A name keeps the value it
 * was first given, so names must carry every field the value holds.
 * @param tallies the group's tokens.
 * @param name the token name.
 * @param value the token's DTCG value.
 */
function tally(tallies: Map<string, Tally>, name: string, value: Record<string, unknown>): void {
  const existing = tallies.get(name);
  if (existing === undefined) tallies.set(name, { count: 1, value });
  else existing.count += 1;
}

/**
 * A color's token name: its role and hex, with its alpha when it is translucent,
 * so one hex painted at two alphas gets two tokens.
 * @param use the color.
 * @returns the name.
 */
function colorName(use: ColorUse): string {
  const hex = channelHex(use.r) + channelHex(use.g) + channelHex(use.b);
  return use.role + '-' + hex + (use.alpha < 1 ? '-a' + String(Math.round(use.alpha * 100)) : '');
}

/**
 * A text style's token name: family, size, and weight, with line height and letter
 * spacing when the style sets them, so two styles that differ only there get two tokens.
 * @param use the text style.
 * @returns the name.
 */
function typeName(use: TextUse): string {
  const family = use.family.trim().toLowerCase().replace(/\s+/g, '-');
  const lineHeight = use.lineHeight === null ? '' : '-lh' + String(round(use.lineHeight));
  const letterSpacing = use.letterSpacing === 0 ? '' : '-ls' + String(round(use.letterSpacing));
  return family + '-' + String(use.size) + '-' + String(use.weight) + lineHeight + letterSpacing;
}

/**
 * A group's tokens, most used first and then by name, so one design always writes
 * the same bytes. An empty group is left out.
 * @param type the DTCG type the group declares.
 * @param tallies the group's tokens.
 * @returns the group, or undefined when it has no tokens.
 */
function group(type: string, tallies: Map<string, Tally>): Record<string, unknown> | undefined {
  if (tallies.size === 0) return undefined;
  const ordered = [...tallies].sort(([nameA, a], [nameB, b]) => {
    if (a.count !== b.count) return b.count - a.count;
    return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
  });
  return { $type: type, ...Object.fromEntries(ordered.map(([name, token]) => [name, { $value: token.value }])) };
}

/**
 * The DTCG document for one design's usage: a color group, a type group, and a
 * space group, each left out when the design has none of that kind.
 * @param usage the colors, text styles, and spacing the visible layers use.
 * @returns the document, ready for JSON.
 */
export function designTokenDocument(usage: TokenUsage): Record<string, unknown> {
  const colors = new Map<string, Tally>();
  for (const use of usage.colors) {
    tally(colors, colorName(use), {
      colorSpace: 'srgb',
      components: [round(use.r), round(use.g), round(use.b)],
      alpha: round(use.alpha),
      hex: '#' + channelHex(use.r) + channelHex(use.g) + channelHex(use.b),
    });
  }
  const types = new Map<string, Tally>();
  for (const use of usage.texts) {
    tally(types, typeName(use), {
      fontFamily: use.family,
      fontSize: { value: round(use.size), unit: 'px' },
      fontWeight: use.weight,
      lineHeight: use.lineHeight === null || use.size <= 0 ? AUTO_LINE_HEIGHT : round(use.lineHeight / use.size),
      letterSpacing: { value: round(use.letterSpacing), unit: 'px' },
    });
  }
  const spaces = new Map<string, Tally>();
  for (const use of usage.spaces) {
    tally(spaces, use.kind + '-' + String(round(use.value)), { value: round(use.value), unit: 'px' });
  }
  const document: Record<string, unknown> = {};
  const colorGroup = group('color', colors);
  if (colorGroup !== undefined) document.color = colorGroup;
  const typeGroup = group('typography', types);
  if (typeGroup !== undefined) document.type = typeGroup;
  const spaceGroup = group('dimension', spaces);
  if (spaceGroup !== undefined) document.space = spaceGroup;
  return document;
}

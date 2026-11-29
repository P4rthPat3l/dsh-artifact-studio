import { COLOR_ROLES } from '../../contract.js';
import type { DesignTokens, TokenColors } from '../../contract.js';
import { ArtifactError } from './errors.js';

/**
 * Values reach a `<style>` block, so only characters that cannot close a
 * declaration, a rule, or the element are accepted.
 */
const SAFE_VALUE = /^[#\w\s,.'"()%+-]{1,200}$/;

type Record_ = Record<string, unknown>;

/**
 * Whether a value is a plain object.
 * @param value the value.
 * @returns whether it is an object.
 */
function isObject(value: unknown): value is Record_ {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read a CSS-safe string.
 * @param value the value.
 * @param field the field name for the error.
 * @returns the string.
 */
function cssString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_VALUE.test(value)) {
    throw new ArtifactError('artifact/invalid-tokens', `${field} must be a short CSS value without ; { } < or >.`, {
      field,
    });
  }
  return value.trim();
}

/**
 * Read a list of pixel sizes.
 * @param value the value.
 * @param field the field name for the error.
 * @returns the sizes.
 */
function sizes(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) {
    throw new ArtifactError('artifact/invalid-tokens', `${field} must be a list of 1 to 12 numbers.`, { field });
  }
  return value.map((item) => size(item, field));
}

/**
 * Read one pixel size.
 * @param value the value.
 * @param field the field name for the error.
 * @returns the size.
 */
function size(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 512) {
    throw new ArtifactError('artifact/invalid-tokens', `${field} must be a number from 0 to 512.`, { field });
  }
  return value;
}

/**
 * Merge one color set.
 * @param base the colors to start from.
 * @param patch the patch value for this set.
 * @param field the field name for errors.
 * @returns valid colors.
 */
function mergeColors(base: TokenColors, patch: unknown, field: string): TokenColors {
  const source = isObject(patch) ? patch : {};
  const colors = { ...base };
  for (const role of COLOR_ROLES) colors[role] = cssString(source[role] ?? base[role], `${field}.${role}`);
  return colors;
}

/**
 * Merge a partial token patch onto a base and validate the result.
 * @param base the tokens to start from.
 * @param patch a partial or full token object.
 * @returns valid tokens.
 */
export function mergeTokens(base: DesignTokens, patch: unknown): DesignTokens {
  if (!isObject(patch)) throw new ArtifactError('artifact/invalid-tokens', 'Tokens must be an object.');
  const typography = isObject(patch.typography) ? patch.typography : {};
  const spacing = isObject(patch.spacing) ? patch.spacing : {};
  const radius = isObject(patch.radius) ? patch.radius : {};
  const name = patch.name ?? base.name;
  const notes = patch.notes ?? base.notes;
  if (typeof name !== 'string' || name.trim() === '' || name.length > 80) {
    throw new ArtifactError('artifact/invalid-tokens', 'name must be 1 to 80 characters.');
  }
  if (typeof notes !== 'string' || notes.length > 4000) {
    throw new ArtifactError('artifact/invalid-tokens', 'notes must be text up to 4000 characters.');
  }
  return {
    schemaVersion: 1,
    name: name.trim(),
    colors: mergeColors(base.colors, patch.colors, 'colors'),
    colorsDark: mergeColors(base.colorsDark, patch.colorsDark, 'colorsDark'),
    typography: {
      fontFamily: cssString(typography.fontFamily ?? base.typography.fontFamily, 'typography.fontFamily'),
      displayFamily: cssString(typography.displayFamily ?? base.typography.displayFamily, 'typography.displayFamily'),
      monoFamily: cssString(typography.monoFamily ?? base.typography.monoFamily, 'typography.monoFamily'),
      scale: sizes(typography.scale ?? base.typography.scale, 'typography.scale'),
    },
    spacing: {
      unit: size(spacing.unit ?? base.spacing.unit, 'spacing.unit'),
      scale: sizes(spacing.scale ?? base.spacing.scale, 'spacing.scale'),
    },
    radius: {
      sm: size(radius.sm ?? base.radius.sm, 'radius.sm'),
      md: size(radius.md ?? base.radius.md, 'radius.md'),
      lg: size(radius.lg ?? base.radius.lg, 'radius.lg'),
    },
    notes,
  };
}

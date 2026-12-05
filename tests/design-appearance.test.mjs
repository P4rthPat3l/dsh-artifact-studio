import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEffectPatch,
  applyPaintPatch,
  cornerValues,
  defaultEffect,
  defaultPaint,
  effectRow,
  paintRow,
  strokeRow,
} from '../src/client/canvas/appearance.ts';

const red = { r: 1, g: 0, b: 0, a: 1 };

/** A color as hex, for assertions. */
function hex(color) {
  return '#' + [color.r, color.g, color.b].map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('');
}

test('FEAT-007 AC-135: a solid paint becomes a gradient and keeps its color', () => {
  const solid = { type: 'SOLID', color: red, opacity: 1, visible: true };
  const gradient = applyPaintPatch(solid, { type: 'GRADIENT_LINEAR' }, 320, 200);
  assert.equal(gradient.type, 'GRADIENT_LINEAR');
  assert.equal(gradient.gradientStops.length, 2);
  assert.equal(hex(gradient.gradientStops[0].color), '#ff0000');
  const row = paintRow(gradient, 320, 200);
  assert.equal(row.type, 'GRADIENT_LINEAR');
  assert.equal(row.stops.length, 2);
  assert.equal(row.angle, 90, 'the default gradient runs top to bottom');
  const back = applyPaintPatch(gradient, { type: 'SOLID', color: '#00ff00' }, 320, 200);
  assert.equal(back.type, 'SOLID');
  assert.equal(back.gradientStops, undefined, 'a solid paint kept gradient stops');
  assert.equal(hex(back.color), '#00ff00');
});

test('FEAT-007 AC-135: an angular gradient keeps its kind and stops', () => {
  const angular = applyPaintPatch({ type: 'SOLID', color: red, opacity: 1, visible: true }, { type: 'GRADIENT_ANGULAR' }, 320, 200);
  assert.equal(angular.type, 'GRADIENT_ANGULAR');
  const row = paintRow(angular, 320, 200);
  assert.equal(row.type, 'GRADIENT_ANGULAR');
  assert.equal(row.stops.length, 2);
  assert.equal(row.angle, null);
});

test('FEAT-007 AC-135: a gradient angle round-trips and a stop edit keeps its transform', () => {
  const gradient = applyPaintPatch({ type: 'SOLID', color: red, opacity: 1, visible: true }, { type: 'GRADIENT_LINEAR' }, 320, 200);
  const angled = applyPaintPatch(gradient, { angle: 45 }, 320, 200);
  const row = paintRow(angled, 320, 200);
  assert.equal(row.angle, 45);
  const stops = row.stops.map((stop) => ({ ...stop, color: '#0000ff' }));
  const recolored = applyPaintPatch(angled, { stops }, 320, 200);
  assert.deepEqual(recolored.gradientTransform, angled.gradientTransform, 'a stop edit moved the gradient');
  assert.equal(hex(recolored.gradientStops[0].color), '#0000ff');
  assert.equal(paintRow(recolored, 320, 200).angle, 45);
});

test('FEAT-007 AC-135: an unsupported paint keeps its type and fields', () => {
  const image = { type: 'IMAGE', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, imageHash: 'abc' };
  const faded = applyPaintPatch(image, { alpha: 40 }, 100, 100);
  assert.equal(faded.type, 'IMAGE');
  assert.equal(faded.imageHash, 'abc');
  assert.equal(faded.opacity, 0.4);
  const row = paintRow(faded, 100, 100);
  assert.equal(row.type, 'OTHER');
  assert.equal(row.alpha, 40);
});

test('FEAT-007 AC-135: a stroke patch changes its geometry', () => {
  const stroke = { type: 'SOLID', color: red, opacity: 1, visible: true, weight: 2, align: 'CENTER', cap: 'ROUND', join: 'ROUND', dashPattern: [] };
  const changed = applyPaintPatch(stroke, { weight: 4, align: 'OUTSIDE', dash: 'dashed' }, 100, 100);
  assert.equal(changed.weight, 4);
  assert.equal(changed.align, 'OUTSIDE');
  assert.deepEqual(changed.dashPattern, [12, 8]);
  const row = strokeRow(changed, 100, 100);
  assert.equal(row.weight, 4);
  assert.equal(row.align, 'OUTSIDE');
  assert.equal(row.dash, 'dashed');
  assert.equal(row.cap, 'ROUND');
});

test('FEAT-007 AC-135: an effect patch changes its geometry and alpha', () => {
  const shadow = defaultEffect('DROP_SHADOW');
  const row = effectRow(shadow);
  assert.equal(row.blur, 4);
  assert.equal(row.alpha, 25);
  assert.equal(row.y, 4);
  const moved = applyEffectPatch(shadow, { x: 2, y: 6, blur: 9, spread: 1, color: '#112233', alpha: 50 });
  const next = effectRow(moved);
  assert.deepEqual([next.x, next.y, next.blur, next.spread], [2, 6, 9, 1]);
  assert.equal(next.color, '#112233');
  assert.equal(next.alpha, 50);
  assert.equal(moved.type, 'DROP_SHADOW');
});

test('FEAT-007 AC-135: corners read the independent fields only when the layer has them', () => {
  const uniform = { independentCorners: false, cornerRadius: 8, topLeftRadius: 0, topRightRadius: 0, bottomRightRadius: 0, bottomLeftRadius: 0 };
  assert.deepEqual(cornerValues(uniform), { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 });
  const independent = { ...uniform, independentCorners: true, topLeftRadius: 8, topRightRadius: 4, bottomRightRadius: 2, bottomLeftRadius: 1 };
  assert.deepEqual(cornerValues(independent), { topLeft: 8, topRight: 4, bottomRight: 2, bottomLeft: 1 });
});

test('FEAT-007 AC-135: a new fill and a new stroke start from the engine defaults', () => {
  const fill = defaultPaint('fill');
  assert.equal(fill.type, 'SOLID');
  assert.equal(hex(fill.color), '#d9d9d9');
  assert.equal(fill.weight, undefined);
  const stroke = defaultPaint('stroke');
  assert.equal(stroke.weight, 1);
  assert.equal(stroke.align, 'INSIDE');
});

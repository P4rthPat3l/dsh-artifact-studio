import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designTokenDocument } from '../dist/design-tokens.js';

test('FEAT-017 AC-001: colors group by role, name their hex, and keep the most used first', () => {
  const document = designTokenDocument({
    colors: [
      { role: 'surface', r: 1, g: 1, b: 1, alpha: 1 },
      { role: 'surface', r: 1, g: 1, b: 1, alpha: 1 },
      { role: 'text', r: 0.043137254901960784, g: 0.07058823529411765, b: 0.12549019607843137, alpha: 1 },
      { role: 'surface', r: 1, g: 1, b: 1, alpha: 0.12156862745098039 },
    ],
    texts: [],
    spaces: [],
  });
  assert.deepEqual(Object.keys(document), ['color']);
  assert.equal(document.color.$type, 'color');
  assert.deepEqual(Object.keys(document.color), ['$type', 'surface-ffffff', 'surface-ffffff-a12', 'text-0b1220']);
  assert.deepEqual(document.color['surface-ffffff'].$value, { colorSpace: 'srgb', components: [1, 1, 1], alpha: 1, hex: '#ffffff' });
  assert.deepEqual(document.color['text-0b1220'].$value, { colorSpace: 'srgb', components: [0.043137, 0.070588, 0.125490], alpha: 1, hex: '#0b1220' });
  assert.equal(document.color['surface-ffffff-a12'].$value.alpha, 0.121569);
});

test('FEAT-017 AC-002: type, spacing, and an empty design keep every value a token carries', () => {
  const document = designTokenDocument({
    colors: [],
    texts: [
      { family: 'Inter', size: 14, weight: 400, letterSpacing: 0, lineHeight: null },
      { family: 'Inter', size: 14, weight: 400, letterSpacing: 0, lineHeight: 20 },
      { family: 'Inter', size: 14, weight: 400, letterSpacing: 0.5, lineHeight: null },
    ],
    spaces: [{ kind: 'gap', value: 24 }, { kind: 'padding', value: 24 }, { kind: 'padding', value: 24 }],
  });
  assert.deepEqual(Object.keys(document), ['type', 'space']);
  assert.deepEqual(Object.keys(document.type), ['$type', 'inter-14-400', 'inter-14-400-lh20', 'inter-14-400-ls0.5']);
  assert.deepEqual(document.type['inter-14-400'].$value, {
    fontFamily: 'Inter',
    fontSize: { value: 14, unit: 'px' },
    fontWeight: 400,
    lineHeight: 1.2,
    letterSpacing: { value: 0, unit: 'px' },
  });
  assert.equal(document.type['inter-14-400-lh20'].$value.lineHeight, 1.428571);
  assert.deepEqual(Object.keys(document.space), ['$type', 'padding-24', 'gap-24']);
  assert.deepEqual(document.space['padding-24'].$value, { value: 24, unit: 'px' });
  assert.deepEqual(designTokenDocument({ colors: [], texts: [], spaces: [] }), {});
});

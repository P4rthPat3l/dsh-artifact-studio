import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasLinkedLayers } from '../src/client/design-guard.ts';

test('FEAT-007 AC-136: a summary with a linked layer turns off canvas editing', () => {
  assert.equal(hasLinkedLayers({ FRAME: 1, INSTANCE: 1 }), true);
  assert.equal(hasLinkedLayers({ FRAME: 1, COMPONENT_SET: 1 }), true);
  assert.equal(hasLinkedLayers({ FRAME: 1, COMPONENT: 1 }), false);
  assert.equal(hasLinkedLayers({ FRAME: 1 }), false);
  assert.equal(hasLinkedLayers(undefined), false);
});

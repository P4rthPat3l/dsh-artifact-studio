import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteCardBox, notePinBox } from '../src/client/note-layer.ts';

const NOTE = { nodeId: 'n1', title: 'Card', text: 'A note.', x: 100, y: 200, width: 26, height: 26 };

test('FEAT-007 AC-090: a note pin follows the viewport and keeps a minimum target', () => {
  assert.deepEqual(notePinBox(NOTE, { panX: 0, panY: 0, zoom: 1 }), { left: 94, top: 194, width: 38, height: 38 });
  const fitted = notePinBox(NOTE, { panX: 10, panY: 20, zoom: 0.2 });
  assert.equal(fitted.width, 12);
  assert.equal(fitted.height, 12);
  assert.equal(Number(fitted.left.toFixed(2)), 26.6);
  assert.equal(Number(fitted.top.toFixed(2)), 56.6);
});

test('FEAT-007 AC-090: a note card flips and clamps inside the pane', () => {
  const card = { width: 300, height: 120 };
  const pane = { width: 800, height: 600 };
  assert.deepEqual(noteCardBox({ left: 100, top: 100, width: 38, height: 38 }, card, pane), { left: 150, top: 92 });
  assert.deepEqual(noteCardBox({ left: 700, top: 560, width: 38, height: 38 }, card, pane), { left: 388, top: 468 });
});

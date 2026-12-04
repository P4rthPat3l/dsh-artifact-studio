import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DesignRenderer } from '../dist/host/lib/design-render.js';

const SOURCE =
  '<Frame name="Card" w={320} p={24} bg="#ffffff" flex="col" gap={8}>' +
  '<Text size={20} weight={700}>Quarterly</Text>' +
  '<Text name="Note" visible={false} position="absolute" x={0} y={0} w={320} size={13}>The card carries one note.</Text>' +
  '</Frame>';

test('FEAT-007 AC-089: a hidden Note layer becomes one note pinned to its parent', async () => {
  const renderer = new DesignRenderer();
  const model = await renderer.pageModel(SOURCE);
  assert.equal(model.notes.length, 1);
  const [note] = model.notes;
  assert.ok(note.nodeId.length > 0, 'the note names its parent layer');
  assert.equal(note.title, 'Card');
  assert.equal(note.text, 'The card carries one note.');
  assert.equal(note.width, 320);
  assert.ok(note.height > 0);
  assert.ok(!model.texts.some((box) => box.text.includes('carries one note')), 'the note must not render as text');
  assert.deepEqual(model.families, ['Inter']);
  const info = await renderer.inspect(SOURCE);
  assert.deepEqual(info.warnings, []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildSvgViewerHtml } from '../dist/host/lib/svg-viewer.js';

/** The shapes the engine would hand over, without any text. */
const SHAPES = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="900" viewBox="0 0 400 900"><rect width="400" height="900" fill="#ffffff"/></svg>';

/**
 * One text box for a synthetic model.
 * @param index the row.
 * @param overrides fields to replace.
 * @returns the box.
 */
function box(index, overrides = {}) {
  return {
    width: 300,
    height: 18,
    matrix: { a: 1, b: 0, c: 0, d: 1, e: 10, f: index * 20 },
    text: 'Row ' + index,
    family: 'Inter',
    size: 13,
    weight: 400,
    italic: false,
    letterSpacing: 0,
    lineHeight: null,
    wrap: true,
    textCase: 'ORIGINAL',
    align: 'LEFT',
    verticalAlign: 'TOP',
    color: '#111111',
    alpha: 1,
    runs: [],
    clip: null,
    ...overrides,
  };
}

/**
 * A page model around the given boxes.
 * @param texts the text boxes.
 * @param overrides fields to replace.
 * @returns the model.
 */
function model(texts, overrides = {}) {
  return { width: 400, height: 900, svg: SHAPES, texts, notes: [], families: ['Inter'], ...overrides };
}

/**
 * One note for a synthetic model.
 * @param overrides fields to replace.
 * @returns the note.
 */
function note(overrides = {}) {
  return { nodeId: 'n1', title: 'Change 1', text: 'The header shows what can be cashed out.', x: 40, y: 60, width: 26, height: 26, ...overrides };
}

test('AC-SVG-001: the page is one self-contained document with shapes and text boxes', async () => {
  const html = (await buildSvgViewerHtml({ title: 'Card', model: model([box(0), box(1)]) })).toString('utf8');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.match(html, /<svg /);
  assert.equal((html.match(/class="t"/g) ?? []).length, 2);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /font-src data:/);
  assert.ok(!/<script[^>]+src=/.test(html), 'the page must not load a script');
  assert.ok(!/src="https?:/.test(html) && !/href="https?:/.test(html) && !/url\(https?:/.test(html), 'the page must not reference a network address');
  assert.ok(!html.includes('<text'), 'the shapes must carry no text elements');
});

test('AC-SVG-002: the page stays under 5 MB and embeds only the used family', async () => {
  const texts = [];
  for (let index = 0; index < 420; index += 1) {
    texts.push(box(index, { text: ('Row ' + index + ' ').padEnd(180, 'x') }));
  }
  const html = (await buildSvgViewerHtml({ title: 'Big card', model: model(texts) })).toString('utf8');
  assert.ok(html.length < 5_000_000, 'the page is ' + html.length + ' characters');
  assert.equal((html.match(/@font-face/g) ?? []).length, 5, 'only the Inter faces should travel');
  assert.ok(!html.includes('Roboto'), 'an unused family must not travel');
  assert.ok(!html.includes('Noto Naskh Arabic'), 'an unused family must not travel');
});

test('AC-SVG-005: a rotated box keeps its transform, and markup in the text is escaped', async () => {
  const radians = (30 * Math.PI) / 180;
  const rotation = { a: Math.cos(radians), b: Math.sin(radians), c: -Math.sin(radians), d: Math.cos(radians), e: 40, f: 200 };
  const html = (await buildSvgViewerHtml({
    title: 'Rotated',
    model: model([box(0, { matrix: rotation, text: '</script><script>alert(1)</script>' })]),
  })).toString('utf8');
  assert.match(html, /transform:matrix\(0\.866\d*,\s*0\.49\d*,\s*-0\.49\d*,/);
  assert.ok(html.includes(',40,200)'), 'the box must land at its transformed origin');
  assert.ok(!html.includes('<script>alert'), 'the text must not open a script element');
  assert.ok(html.includes('&lt;script&gt;'), 'the text must be escaped');
});

test('CASE-SVG-001: clipped text sits inside a wrapper at the clipping box', async () => {
  const html = (await buildSvgViewerHtml({
    title: 'Clipped',
    model: model([box(0, { matrix: { a: 1, b: 0, c: 0, d: 1, e: 30, f: 50 }, clip: { x: 20, y: 40, width: 200, height: 100 } })]),
  })).toString('utf8');
  assert.match(html, /overflow:hidden/);
  assert.match(html, /transform:matrix\(1,0,0,1,10,10\)/);
});

test('AC-SVG-009: two touch pointers pinch the page and one finger pans after it', async () => {
  const html = (await buildSvgViewerHtml({ title: 'Pinch', model: model([box(0)], { families: [] }) })).toString('utf8');
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom;
  const host = window.document.getElementById('dsh-mockup');
  const stage = window.document.getElementById('dsh-stage');
  const pan = window.document.getElementById('dsh-pan');
  const fitted = Number(stage.style.zoom);
  const captured = new Set();
  window.HTMLElement.prototype.setPointerCapture = (id) => captured.add(id);
  window.HTMLElement.prototype.hasPointerCapture = (id) => captured.has(id);
  window.HTMLElement.prototype.releasePointerCapture = (id) => captured.delete(id);
  const pointer = (type, id, x, y) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: id });
    Object.defineProperty(event, 'pointerType', { value: 'touch' });
    host.dispatchEvent(event);
  };
  try {
    pointer('pointerdown', 1, 400, 400);
    pointer('pointerdown', 2, 500, 400);
    pointer('pointermove', 1, 350, 400);
    pointer('pointermove', 2, 550, 400);
    const pinched = Number(stage.style.zoom);
    assert.ok(pinched > fitted * 1.5, 'two fingers did not zoom: ' + fitted + ' -> ' + pinched);
    pointer('pointerup', 2, 550, 400);
    const beforePan = pan.style.transform;
    pointer('pointermove', 1, 400, 430);
    assert.notEqual(pan.style.transform, beforePan, 'one finger did not pan after the pinch');
  } finally {
    dom.window.close();
  }
});

test('AC-SVG-010: a note renders a pin over its layer and a card with its text', async () => {
  const html = (await buildSvgViewerHtml({
    title: 'Notes',
    model: model([box(0)], { notes: [note()] }),
  })).toString('utf8');
  assert.equal((html.match(/class="dsh-note-pin"/g) ?? []).length, 1);
  assert.match(html, /style="left:34px;top:54px;width:38px;height:38px"/);
  assert.match(html, /aria-label="Show note: Change 1"/);
  assert.match(html, /id="dsh-note-card"/);
  assert.match(html, /Hover a dashed badge/);
  assert.ok(html.includes('The header shows what can be cashed out.'));
  assert.ok(!/src="https?:/.test(html) && !/href="https?:/.test(html) && !/url\(https?:/.test(html));
  const hostile = (await buildSvgViewerHtml({
    title: 'Notes',
    model: model([box(0)], { notes: [note({ title: '<Note>', text: '</script><script>alert(1)</script>' })] }),
  })).toString('utf8');
  assert.ok(!hostile.includes('</script><script>alert'), 'a note must not close the page script');
  assert.ok(hostile.includes('\\u003c/script>'), 'a note is JSON-escaped');
  assert.ok(hostile.includes('aria-label="Show note: &lt;Note&gt;"'), 'a note title is attribute-escaped');
  assert.ok(hostile.includes('<span class="t">&lt;Note&gt;</span>'), 'a note title is escaped in the notes list');
});

test('AC-SVG-014: the notes list opens a note and centers it on a phone', async () => {
  const html = (await buildSvgViewerHtml({
    title: 'Notes',
    model: model([box(0)], { notes: [note(), note({ nodeId: 'n2', title: 'Second note', text: 'Another note body.', x: 300, y: 400 }), note({ nodeId: 'n3', title: 'Change 1', x: 200, y: 300 })] }),
  })).toString('utf8');
  assert.match(html, /Notes <span class="count">2<\/span>/, 'a repeated note makes one row');
  assert.match(html, /@media \(max-width:720px\),\(pointer:coarse\)\{/);
  assert.match(html, /#dsh-note-close\{width:40px;height:40px/);
  assert.match(html, /\.dsh-note-pin\{display:none\}/);
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom;
  try {
    const toggle = window.document.getElementById('dsh-notes-toggle');
    const sheet = window.document.getElementById('dsh-notes-sheet');
    const card = window.document.getElementById('dsh-note-card');
    const bar = window.document.getElementById('dsh-pan');
    const stage = window.document.getElementById('dsh-stage');
    const rows = window.document.querySelectorAll('#dsh-notes-sheet .row');
    assert.equal(rows.length, 2, 'a repeated note makes one row');
    assert.equal(window.document.querySelectorAll('.dsh-note-pin').length, 3);
    assert.equal(sheet.hidden, true);
    toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(sheet.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(card.hidden, true, 'opening the list closes an open card');
    const before = bar.style.transform;
    rows[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(sheet.hidden, true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(window.document.getElementById('dsh-note-title').textContent, 'Second note');
    assert.equal(window.document.getElementById('dsh-note-text').textContent, 'Another note body.');
    assert.equal(card.hidden, false);
    assert.notEqual(bar.style.transform, before, 'the page centers the tapped note');
    assert.ok(Number(stage.style.zoom) >= 0.6, 'a focused note keeps a readable zoom');
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(card.hidden, true);
  } finally {
    window.close();
  }
});

test('AC-SVG-011: a note opens on hover, stays when clicked, and closes on Escape', async () => {
  const html = (await buildSvgViewerHtml({
    title: 'Notes',
    model: model([box(0)], { notes: [note()] }),
  })).toString('utf8');
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom;
  try {
    const pin = window.document.querySelector('.dsh-note-pin');
    const card = window.document.getElementById('dsh-note-card');
    const title = window.document.getElementById('dsh-note-title');
    const body = window.document.getElementById('dsh-note-text');
    const hint = window.document.getElementById('dsh-note-hint');
    assert.equal(card.hidden, true, 'the card starts hidden');
    pin.dispatchEvent(new window.MouseEvent('pointerenter'));
    assert.equal(card.hidden, false);
    assert.equal(title.textContent, 'Change 1');
    assert.equal(body.textContent, 'The header shows what can be cashed out.');
    assert.equal(pin.getAttribute('aria-expanded'), 'true');
    assert.equal(hint.hidden, true);
    pin.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    pin.dispatchEvent(new window.MouseEvent('pointerleave'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(card.hidden, false, 'a clicked note stays open');
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(card.hidden, true);
    assert.equal(pin.getAttribute('aria-expanded'), 'false');
  } finally {
    window.close();
  }
});

test('AC-SVG-012: a page without notes carries no note layer', async () => {
  const html = (await buildSvgViewerHtml({ title: 'Plain', model: model([box(0)]) })).toString('utf8');
  assert.ok(!html.includes('dsh-note-pin'));
  assert.ok(!html.includes('dsh-note-card'));
  assert.ok(!html.includes('dsh-note-hint'));
  assert.ok(!html.includes('dsh-notes-toggle'));
  assert.ok(!html.includes('dsh-notes-sheet'));
});


test('AC-SVG-013: a pinned card follows the note the reader moves to', async () => {
  const html = (await buildSvgViewerHtml({
    title: 'Notes',
    model: model([box(0)], { notes: [note(), note({ nodeId: 'n2', title: 'Change 2', text: 'Second note.', x: 40, y: 140 })] }),
  })).toString('utf8');
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom;
  try {
    const pins = window.document.querySelectorAll('.dsh-note-pin');
    const card = window.document.getElementById('dsh-note-card');
    const title = window.document.getElementById('dsh-note-title');
    pins[0].dispatchEvent(new window.MouseEvent('pointerenter'));
    pins[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(card.hidden, false);
    pins[1].dispatchEvent(new window.MouseEvent('pointerenter'));
    assert.equal(title.textContent, 'Change 2');
    pins[1].dispatchEvent(new window.MouseEvent('pointerleave'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(card.hidden, false, 'the pinned card stays on the note the reader moved to');
    assert.equal(title.textContent, 'Change 2');
    assert.equal(pins[0].getAttribute('aria-expanded'), 'false');
    assert.equal(pins[1].getAttribute('aria-expanded'), 'true');
  } finally {
    window.close();
  }
});

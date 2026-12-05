/** Optional real-GUI check for mockup notes: run against the live Harness with `node tests/note-browser.mjs`. Uses an existing Playwright install and moves the mockup it creates to the trash. */
import assert from 'node:assert/strict';
import { openDshSession } from '../scripts/dsh-web-check.mjs';

const SOURCE = [
  '<Frame w={600} h={400} bg="#f5f6f7">',
  '  <Frame name="Alpha" position="absolute" x={80} y={80} w={80} h={50} bg="#2563eb">',
  '    <Text name="Note" visible={false} position="absolute" x={0} y={0} w={220} size={13}>Alpha note text.</Text>',
  '  </Frame>',
  '  <Frame name="Beta" position="absolute" x={420} y={260} w={80} h={50} bg="#2563eb">',
  '    <Text name="Note" visible={false} position="absolute" x={0} y={0} w={220} size={13}>Beta note text.</Text>',
  '  </Frame>',
  '</Frame>',
].join('\n');

const TITLE = 'Note pin regression ' + Date.now();
const { base, browser, context } = await openDshSession();
const page = await context.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const log = (...parts) => console.log('[live]', ...parts);
page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text().slice(0, 200)); });

/** The pin boxes keyed by the layer name in the label, in viewport pixels. */
const readPins = () => page.evaluate(() => [...document.querySelectorAll('.art-note-pin')].map((pin) => {
  const rect = pin.getBoundingClientRect();
  return {
    name: (pin.getAttribute('aria-label') || '').split(': ').slice(1).join(': '),
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };
}));

/** Each pin's movement between two reads, in viewport pixels. */
function deltas(before, after) {
  return after.map((pin, index) => ({
    name: pin.name,
    dx: pin.x - before[index].x,
    dy: pin.y - before[index].y,
  }));
}

function closeTo(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, message + ': expected ' + expected.toFixed(2) + ', got ' + actual.toFixed(2));
}

const openMenuEntry = async (label) => {
  await page.locator('.art-editor-actions').getByRole('button', { name: 'Show more', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
};

const clickHeaderSave = async () => {
  await page.locator('.art-editor-actions').getByRole('button', { name: 'Save', exact: true }).click();
};

const deleteOpenArtifact = async () => {
  try {
    if ((await page.locator('.art-editor-actions').count()) === 0) return;
    await openMenuEntry('Move to trash');
    await page.getByRole('button', { name: 'Move to trash', exact: true }).last().click({ timeout: 5000 });
    await page.waitForTimeout(600);
    log('moved the mockup to the trash');
  } catch (error) {
    log('cleanup issue:', String(error).slice(0, 200));
  }
};

try {
  await page.goto(base.href, { waitUntil: 'load' });
  await page.waitForTimeout(2000);
  // The shell stacks notices from other sessions over the page, and its overlay
  // swallows clicks even where it has no text. Clear them as they appear.
  await page.evaluate(() => {
    const clear = () => {
      for (const button of document.querySelectorAll('[data-shell-overlay="true"] button[aria-label="Dismiss"]')) button.click();
    };
    clear();
    new MutationObserver(clear).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByText('Artifacts', { exact: true }).first().click();
  await page.locator('.art-gallery').waitFor({ timeout: 15000 });
  await page.getByText('Mockup', { exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'New artifact' }).click();
  await page.locator('button', { hasText: 'New mockup' }).first().click();
  await page.waitForTimeout(2500);
  await page.locator('.art-canvas-mount[data-ready="1"]').waitFor({ timeout: 20000 });
  log('created a mockup');

  // Name it before asserting, so a failed run can still remove exactly this mockup.
  await openMenuEntry('Rename');
  await page.getByRole('textbox', { name: 'Rename', exact: true }).fill(TITLE);
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await page.waitForFunction(
    (title) => (document.querySelector('.art-editor-header')?.textContent ?? '').includes(title),
    TITLE,
    { timeout: 15000 },
  );

  // Replace the starter source with two noted layers.
  await page.locator('[id$="-source"]').click();
  await page.waitForTimeout(400);
  await page.getByText('Edit code', { exact: true }).click();
  await page.waitForTimeout(400);
  await page.locator('textarea').fill(SOURCE);
  await clickHeaderSave();
  await page.waitForTimeout(1500);
  await page.locator('[id$="-view"]').click();
  await page.locator('.art-note-pin').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);

  const box = await page.locator('.art-canvas-mount').boundingBox();
  assert.ok(box !== null, 'the canvas box is missing');
  const stage = { x: box.x, y: box.y, width: box.width, height: box.height };
  const at = (fx, fy) => ({ x: stage.x + stage.width * fx, y: stage.y + stage.height * fy });

  const pins = await readPins();
  assert.equal(pins.length, 2, 'two hidden Note layers must place two pins');
  assert.deepEqual(pins.map((pin) => pin.name).sort(), ['Alpha', 'Beta']);

  // Hover opens the card and leaves the pin where it is; click keeps it, Escape closes it.
  const alpha = pins.find((pin) => pin.name === 'Alpha');
  await page.mouse.move(alpha.x, alpha.y);
  await page.waitForTimeout(300);
  const card = page.locator('[data-testid="mockup-note-card"]');
  await card.waitFor({ timeout: 5000 });
  assert.ok((await card.innerText()).includes('Alpha'), 'the card must name the noted layer');
  assert.ok((await card.innerText()).includes('Alpha note text.'), 'the card must carry the note text');
  const hovered = await readPins();
  assert.deepEqual(hovered, pins, 'hovering a note must not move any pin');
  await page.mouse.move(stage.x + 10, stage.y + stage.height - 10);
  await page.waitForTimeout(400);
  assert.equal(await card.count(), 0, 'leaving an unpinned pin closes its card');

  const beta = pins.find((pin) => pin.name === 'Beta');
  await page.mouse.click(beta.x, beta.y);
  await card.waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.equal(await card.count(), 0, 'Escape closes the pinned card');

  // Zoom with Ctrl+wheel about an empty anchor: every pin scales about that anchor.
  const anchor = at(0.1, 0.85);
  const beforeZoom = await readPins();
  await page.mouse.move(anchor.x, anchor.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await page.waitForTimeout(500);
  const afterZoom = await readPins();
  const ratio = (afterZoom[1].x - afterZoom[0].x) / (beforeZoom[1].x - beforeZoom[0].x);
  assert.ok(ratio > 1.05, 'Ctrl+wheel must zoom the canvas in, ratio ' + ratio.toFixed(3));
  for (const [index, pin] of afterZoom.entries()) {
    closeTo(pin.x, anchor.x + (beforeZoom[index].x - anchor.x) * ratio, 1, 'pin ' + pin.name + ' x after wheel zoom');
    closeTo(pin.y, anchor.y + (beforeZoom[index].y - anchor.y) * ratio, 1, 'pin ' + pin.name + ' y after wheel zoom');
  }
  log('wheel zoom keeps both pins on their layers');

  // Drag panning must move the pins with the design, not leave them behind.
  const dragFrom = at(0.05, 0.9);
  const beforeDrag = await readPins();
  await page.mouse.move(dragFrom.x, dragFrom.y);
  await page.mouse.down();
  await page.mouse.move(dragFrom.x - 120, dragFrom.y - 70, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const afterDrag = await readPins();
  for (const pin of deltas(beforeDrag, afterDrag)) {
    closeTo(pin.dx, -120, 1, 'pin ' + pin.name + ' x after drag pan');
    closeTo(pin.dy, -70, 1, 'pin ' + pin.name + ' y after drag pan');
  }
  log('drag panning moves both pins with the design');

  // The same for the middle button.
  const beforeMiddle = await readPins();
  const middleFrom = at(0.9, 0.2);
  await page.mouse.move(middleFrom.x, middleFrom.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(middleFrom.x + 60, middleFrom.y + 40, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(500);
  const afterMiddle = await readPins();
  for (const pin of deltas(beforeMiddle, afterMiddle)) {
    closeTo(pin.dx, 60, 1, 'pin ' + pin.name + ' x after middle pan');
    closeTo(pin.dy, 40, 1, 'pin ' + pin.name + ' y after middle pan');
  }
  log('middle-button panning moves both pins with the design');

  // Zooming after a pan, the case the note layer used to lose, keeps the pins on the design.
  const beforeStep = await readPins();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(600);
  const afterStep = await readPins();
  const center = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  const stepRatio = (afterStep[1].x - afterStep[0].x) / (beforeStep[1].x - beforeStep[0].x);
  assert.ok(stepRatio > 1.05, 'the dock zoom must step in, ratio ' + stepRatio.toFixed(3));
  for (const [index, pin] of afterStep.entries()) {
    closeTo(pin.x, center.x + (beforeStep[index].x - center.x) * stepRatio, 1, 'pin ' + pin.name + ' x after dock zoom');
    closeTo(pin.y, center.y + (beforeStep[index].y - center.y) * stepRatio, 1, 'pin ' + pin.name + ' y after dock zoom');
  }
  log('dock zoom after panning keeps both pins on the design');

  // Edit hides the pins so a click meant for the design never lands on a note.
  await page.locator('[id$="-edit"]').click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator('[data-testid="mockup-note-layer"]').count(), 0, 'Edit must hide the note layer');
  await page.locator('[id$="-view"]').click();
  await page.locator('.art-note-pin').first().waitFor({ timeout: 5000 });
  log('Edit hides the notes and View brings them back');

  assert.deepEqual(errors, [], 'the page reported no error');
  await page.screenshot({ path: '.scratch/web-check/note-pins.png' });
  log('LIVE PASS');
} finally {
  console.log('pageErrors:', JSON.stringify(errors));
  await deleteOpenArtifact();
  await browser.close();
}
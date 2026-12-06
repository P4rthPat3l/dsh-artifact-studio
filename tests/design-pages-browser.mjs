/** Optional real-GUI check for mockup pages: run against the live Harness with `node tests/design-pages-browser.mjs`. Deletes the mockup it creates. */
import { openDshSession } from '../scripts/dsh-web-check.mjs';

const { base, browser, context } = await openDshSession();
const page = await context.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
const log = (...parts) => console.log('[live]', ...parts);
page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text().slice(0, 200)); });

const assert = (ok, message) => { if (!ok) throw new Error('ASSERT: ' + message); };
/** A shell notice covers the stage; drop it, then click past any late one. */
const tap = async (locator) => {
  await page.evaluate(() => { for (const node of document.querySelectorAll('.dsm-notice')) node.remove(); }).catch(() => {});
  await locator.click({ force: true, timeout: 15000 });
};
const rows = async () => page.evaluate(() => [...document.querySelectorAll('.art-layer-row .art-layer-name')].map((row) => row.textContent));
const pageMenu = () => page.locator('[data-testid="artifact-design-page-menu"]');
const mountPage = async () => page.locator('.art-canvas-mount').getAttribute('data-page');
const save = async () => {
  await tap(page.getByRole('button', { name: 'Save', exact: true }).last());
  for (let step = 0; step < 40; step += 1) {
    const disabled = await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find((item) => (item.textContent ?? '').trim() === 'Save');
      return button === undefined || button.disabled === true || button.getAttribute('aria-disabled') === 'true';
    });
    if (disabled) return;
    await page.waitForTimeout(250);
  }
  throw new Error('ASSERT: Save never settled');
};
const openPage = async (name) => {
  await tap(pageMenu());
  await page.waitForTimeout(400);
  await tap(page.getByText(name, { exact: true }).last());
  await page.waitForTimeout(900);
};
const TWO = `// page: Home
<Frame name="Hero" w={320} h={200} bg="#ffffff" flex="col" gap={8} p={20}><Text name="Greeting" size={20} color="#111111">Hello</Text></Frame>

// page: Checkout
<Frame name="Pay" w={320} h={200} bg="#000000" flex="col" gap={8} p={20}><Text name="Total" size={20} color="#ffffff">Pay</Text></Frame>`;

try {
  await page.goto(base.href, { waitUntil: 'load' });
  await page.getByText('Artifacts', { exact: true }).first().click();
  await page.locator('.art-gallery').waitFor({ timeout: 15000 });
  await tap(page.getByText('Mockup', { exact: true }));
  await tap(page.getByRole('button', { name: 'New artifact' }));
  await page.waitForTimeout(400);
  await tap(page.locator('button', { hasText: 'New mockup' }).first());
  await page.waitForTimeout(2500);
  await page.locator('.art-canvas-mount[data-ready="1"]').waitFor({ timeout: 20000 });
  log('fresh mockup open');
  assert((await pageMenu().count()) === 0, 'a one-page mockup must not show the page menu');

  await tap(page.locator('[id$="-source"]'));
  await page.waitForTimeout(600);
  const edit = page.getByText('Edit code', { exact: true });
  if ((await edit.count()) > 0) await tap(edit);
  await page.waitForTimeout(300);
  await page.locator('textarea').fill(TWO);
  await save();
  await tap(page.locator('[id$="-view"]'));
  await page.waitForTimeout(1500);
  await page.locator('.art-canvas-mount[data-ready="1"]').waitFor({ timeout: 20000 });
  await pageMenu().waitFor({ timeout: 15000 });
  assert((await pageMenu().innerText()).includes('Home'), 'the menu should name the first page');
  assert((await mountPage()) === 'Home', 'the canvas should show the first page');
  log('two-page source saved, menu shows Home');

  await openPage('Checkout');
  await page.waitForTimeout(900);
  assert((await mountPage()) === 'Checkout', 'the canvas did not switch to Checkout');
  assert((await pageMenu().innerText()).includes('Checkout'), 'the menu did not name Checkout');
  log('switched to Checkout');

  await tap(page.locator('[id$="-edit"]'));
  await page.waitForTimeout(1800);
  const checkoutRows = await rows();
  assert(checkoutRows.includes('Pay'), 'the layer tree should list the Checkout page: ' + JSON.stringify(checkoutRows));
  assert(!checkoutRows.includes('Hero'), 'the layer tree still lists the Home page');
  await openPage('Home');
  await page.waitForTimeout(900);
  const homeRows = await rows();
  assert(homeRows.includes('Hero'), 'the layer tree should list the Home page: ' + JSON.stringify(homeRows));
  assert(!homeRows.includes('Pay'), 'the layer tree still lists the Checkout page');
  log('the layer tree follows the page');

  await openPage('Checkout');
  await page.waitForTimeout(600);
  await tap(page.locator('[aria-label="Rectangle"]'));
  await page.waitForTimeout(250);
  const box = await page.locator('.art-canvas-mount canvas').boundingBox();
  assert(box !== null, 'canvas box missing');
  const startX = box.x + box.width * 0.62;
  const startY = box.y + box.height * 0.62;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 90, startY + 70, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  await save();
  await tap(page.locator('[id$="-source"]'));
  await page.waitForTimeout(600);
  const saved = await page.locator('textarea').inputValue();
  assert(saved.includes('// page: Home'), 'the canvas save dropped the Home marker');
  assert(saved.includes('// page: Checkout'), 'the canvas save dropped the Checkout marker');
  assert(saved.indexOf('// page: Home') < saved.indexOf('// page: Checkout'), 'the page order changed');
  log('a canvas save kept both pages');

  await tap(page.getByRole('button', { name: 'Show more' }));
  await page.waitForTimeout(500);
  await tap(page.getByText('Move to trash', { exact: true }).last());
  await page.waitForTimeout(500);
  await tap(page.getByText('Move to trash', { exact: true }).last());
  await page.waitForTimeout(900);
  log('deleted the mockup');
  assert(errors.length === 0, 'page errors: ' + JSON.stringify(errors));
  log('PASS');
} finally {
  await browser.close();
}

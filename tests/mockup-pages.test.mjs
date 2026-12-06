import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArtifactService } from '../dist/host/lib/service.js';
import { ArtifactStore } from '../dist/host/lib/store.js';
import { DesignRenderer } from '../dist/host/lib/design-render.js';
import { createHandler } from '../dist/host/lib/rpc.js';
import { joinDesignPages, splitDesignPages } from '../src/design-pages.ts';

const WORKSPACE_BASE = 'artifacts/workspaces';
const agent = { origin: 'agent', action: 'create' };
const editor = { origin: 'agent', action: 'update' };
const TWO = `// page: Home
<Frame name="Hero" w={300} h={200} bg="#ffffff"><Text size={20} color="#111111">Hello</Text></Frame>

// page: Checkout
<Frame name="Pay" w={300} h={200} bg="#000000"><Text size={20} color="#ffffff">Pay</Text></Frame>`;

let base;
let registry;

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-pages-'));
  const record = { id: 'ws-a', path: path.join(base, 'project-a'), sessionIds: ['ses-a'] };
  registry = { get: (id) => (id === 'ws-a' ? record : undefined), list: () => [record] };
});

after(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

/** A fresh home per test. */
async function fixture() {
  const home = await fs.mkdtemp(path.join(base, 'home-'));
  const service = new ArtifactService(
    { workspaceBase: WORKSPACE_BASE, libraryDir: 'artifacts/v1', home },
    registry,
    new ArtifactStore(),
    () => new Date(),
    new DesignRenderer(),
  );
  return { service, target: { workspaceId: 'ws-a' } };
}

test('FEAT-018 AC-001: the source splits at page markers and joins back', () => {
  assert.deepEqual(splitDesignPages(TWO).map((section) => section.name), ['Home', 'Checkout']);
  assert.deepEqual(splitDesignPages('<Frame w={10} h={10} />'), [{ name: null, source: '<Frame w={10} h={10} />' }]);
  const round = joinDesignPages(splitDesignPages(TWO));
  assert.deepEqual(splitDesignPages(round).map((section) => section.name), ['Home', 'Checkout']);
  assert.ok(round.includes('// page: Checkout'));
  assert.throws(() => splitDesignPages('<Frame />\n// page: Home\n<Frame />'), /after a "\/\/ page: Name" line/);
  assert.throws(() => splitDesignPages('// page: \n<Frame />'), /needs a name/);
  assert.throws(() => splitDesignPages('// page: A\n<Frame />\n// page: A\n<Frame />'), /Two pages are named "A"/);
  assert.throws(() => splitDesignPages('// page: A\n\n// page: B\n<Frame />'), /Page "A" has no layers/);
});

test('FEAT-018 AC-002: a multi-page design reports its page names and every page node', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Flow', content: TWO, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.deepEqual([payload.designInfo.pages, payload.designInfo.pageNames], [2, ['Home', 'Checkout']]);
  assert.equal(payload.designInfo.types.FRAME, 2);
  assert.equal(payload.designInfo.types.TEXT, 2);
});

test('FEAT-018 AC-003: a preview renders the named page, and the first page by default', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Flow', content: TWO, source: agent });
  const home = await service.preview(target, manifest.id);
  const checkout = await service.preview(target, manifest.id, undefined, undefined, 'Checkout');
  assert.notEqual(home.data, checkout.data);
  const again = await service.preview(target, manifest.id);
  assert.equal(again.data, home.data, 'the default preview still comes from the first page');
  await assert.rejects(service.preview(target, manifest.id, undefined, undefined, 'Missing'), (error) => error.code === 'artifact/design-invalid' && /Pages: Home, Checkout/.test(error.message));
});

test('FEAT-018 AC-004: token export reads only the page it names', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Flow', content: TWO, source: agent });
  const homeFile = await service.export(target, manifest.id, 'tokens');
  const checkoutFile = await service.export(target, manifest.id, 'tokens', undefined, undefined, undefined, 'Checkout');
  assert.ok(path.basename(checkoutFile.path).includes('-checkout-'), checkoutFile.path);
  const home = JSON.parse(await fs.readFile(homeFile.path, 'utf8'));
  const checkout = JSON.parse(await fs.readFile(checkoutFile.path, 'utf8'));
  assert.ok(Object.hasOwn(home.color, 'text-111111'));
  assert.ok(!Object.hasOwn(home.color, 'surface-000000'));
  assert.ok(Object.hasOwn(checkout.color, 'surface-000000'));
  assert.ok(!Object.hasOwn(checkout.color, 'text-111111'));
});

test('FEAT-018 AC-005: a patch on one page writes every page back with its marker', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Flow', content: TWO, source: agent });
  await service.patchDesign(target, manifest.id, {
    baseVersion: manifest.version,
    targetPath: '0.0',
    page: 'Checkout',
    changes: { text: 'Pay now' },
    source: editor,
  });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.content.includes('// page: Home'));
  assert.ok(payload.content.includes('// page: Checkout'));
  assert.ok(payload.content.includes('Pay now'));
  assert.equal(payload.designInfo.pages, 2);
  assert.ok(payload.content.indexOf('// page: Home') < payload.content.indexOf('// page: Checkout'));
});

test('FEAT-018 AC-006: an unmarked source keeps one page and its unchanged source', async () => {
  const { service, target } = await fixture();
  const source = '<Frame name="Card" w={120} h={60} bg="#ffffff" />';
  const manifest = await service.create(target, { type: 'design', title: 'Card', content: source, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.deepEqual([payload.designInfo.pages, payload.designInfo.pageNames], [1, ['Page 1']]);
  assert.equal(payload.content, source);
});

test('FEAT-018 AC-007: a marked source is refused when it cannot name its pages', async () => {
  const { service, target } = await fixture();
  for (const [content, pattern] of [
    ['<Frame />\n// page: Home\n<Frame />', /after a "\/\/ page: Name" line/],
    ['// page: Home\n<Frame />\n// page: Home\n<Frame />', /Two pages are named "Home"/],
  ]) {
    await assert.rejects(service.create(target, { type: 'design', title: 'Bad', content, source: agent }), (error) => error.code === 'artifact/design-invalid' && pattern.test(error.message));
  }
});

test('FEAT-018 AC-008: a two-page design exports as .fig and imports back as pages', async () => {
  const renderer = new DesignRenderer();
  const fig = await renderer.exportContent(TWO, 'fig');
  const imported = await renderer.importFig(fig.bytes);
  assert.deepEqual(imported.info.pageNames, ['Home', 'Checkout']);
  assert.deepEqual(splitDesignPages(imported.source).map((section) => section.name), ['Home', 'Checkout']);
  assert.ok(imported.info.warnings.every((warning) => !/more page/.test(warning)));
});

test('FEAT-018 AC-009: the preview route renders the page it is given', async () => {
  const { service, target } = await fixture();
  const handler = createHandler(service);
  const manifest = await service.create(target, { type: 'design', title: 'Flow', content: TWO, source: agent });
  const home = await handler('preview', { workspaceId: target.workspaceId, id: manifest.id });
  const checkout = await handler('preview', { workspaceId: target.workspaceId, id: manifest.id, page: 'Checkout' });
  assert.equal(home.ok, true);
  assert.equal(checkout.ok, true);
  assert.notEqual(checkout.value.data, home.value.data, 'the route ignored the page it was given');
  assert.deepEqual(checkout.value.info.pageNames, ['Home', 'Checkout']);
  const missing = await handler('preview', { workspaceId: target.workspaceId, id: manifest.id, page: 'Nope' });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'artifact/design-invalid');
});

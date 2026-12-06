import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArtifactService } from '../dist/host/lib/service.js';
import { ArtifactStore } from '../dist/host/lib/store.js';
import { DesignRenderer } from '../dist/host/lib/design-render.js';
import { ArtifactError } from '../dist/host/lib/errors.js';
import { createHandler } from '../dist/host/lib/rpc.js';
import { createPreviewTool, createTools } from '../dist/host/lib/tools.js';
import { readDesignTokens } from '@open-pencil/core/io/formats/design-tokens';

const WORKSPACE_BASE = 'artifacts/workspaces';
const DESIGN = '<Frame name="Card" w={320} p={24} bg="#ffffff" rounded={16} flex="col" gap={8}><Text size={24} weight={700} color="#111111">Quarterly</Text><Text size={14} color="#666666">Revenue is up.</Text></Frame>';
const NESTED = '<Frame name="Board" w={400} p={20} bg="#ffffff" flex="col"><Frame name="Card" w={360} flex="col" gap={8}><Text name="Title" size={24} color="#111111">Quarterly</Text><Rectangle name="Rule" w={360} h={1} bg="#dddddd" /></Frame></Frame>';
const ICON = '<Frame name="Icon" w={320} h={120}><Icon name="lucide:heart" size={24} /></Frame>';
const FONT = '<Frame w={320} h={120}><Text font="Georgia" size={16}>Hello</Text></Frame>';
const HOSTILE = '<Frame w={120} h={80}>{(() => { process.exit(7); return null; })()}</Frame>';
const agent = { origin: 'agent', action: 'create' };
const editor = { origin: 'agent', action: 'update' };

let base;
let registry;

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-design-'));
  const record = { id: 'ws-a', path: path.join(base, 'project-a'), sessionIds: ['ses-a'] };
  registry = {
    get: (id) => (id === 'ws-a' ? record : undefined),
    list: () => [record],
  };
});

after(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

/** A fresh home per test, so ids and cache directories never overlap. */
async function fixture(designs = new DesignRenderer(), now = () => new Date()) {
  const home = await fs.mkdtemp(path.join(base, 'home-'));
  const service = new ArtifactService(
    { workspaceBase: WORKSPACE_BASE, libraryDir: 'artifacts/v1', home },
    registry,
    new ArtifactStore(),
    now,
    designs,
  );
  return { home, service, target: { workspaceId: 'ws-a' } };
}

/** Counts worker calls, so a cache hit can be told from a render. */
class CountingRenderer extends DesignRenderer {
  previewCalls = 0;

  inspectCalls = 0;

  async preview(source, maxSide, layerPath) {
    this.previewCalls += 1;
    return super.preview(source, maxSide, layerPath);
  }

  async inspect(source) {
    this.inspectCalls += 1;
    return super.inspect(source);
  }
}

/** Renders nothing, to test the read path with a broken renderer. */
class BrokenRenderer extends DesignRenderer {
  async preview() {
    throw new ArtifactError('artifact/design-render-failed', 'forced failure');
  }
}

/** The artifact directory of a workspace artifact. */
function dirOf(home, id) {
  return path.join(home, WORKSPACE_BASE, 'ws-a', id);
}

test('FEAT-007 AC-028: a low-contrast design returns lint warnings', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Dim', content: '<Frame name="Card" w={120} h={60} bg="#000000"><Text color="#000000" size={14}>Hidden</Text></Frame>', source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.designInfo !== undefined);
  assert.ok(payload.designInfo.warnings.some((warning) => /contrast/i.test(warning)), JSON.stringify(payload.designInfo.warnings));
});

test('FEAT-007 AC-134: a wide auto-width text is reported as drawn wider than its box', async () => {
  const { service, target } = await fixture();
  const paragraph =
    'Yes, a little more organisation would help, but I would keep the current test runner and top-level structure. The main problem is that some individual suites cover too many responsibilities, and they get slower every week.';
  const narrow = `<Frame name="Card" w={420} p={20} bg="#FFFFFF" flex="col"><Text size={12} color="#0F1115" font="Inter" lineHeight={18}>${paragraph}</Text></Frame>`;
  const manifest = await service.create(target, { type: 'design', title: 'Overflow', content: narrow, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(
    payload.designInfo.warnings.some((warning) => /drawn as one line wider than its box/.test(warning)),
    JSON.stringify(payload.designInfo.warnings),
  );

  const fixed = narrow.replace('<Text ', '<Text w="fill" ');
  const fixedManifest = await service.create(target, { type: 'design', title: 'Wrapped', content: fixed, source: agent });
  const fixedPayload = await service.read(target, fixedManifest.id);
  assert.ok(
    !fixedPayload.designInfo.warnings.some((warning) => /wider than its box/.test(warning)),
    JSON.stringify(fixedPayload.designInfo.warnings),
  );
});

test('FEAT-007 AC-029: a well-formed design carries no lint warnings', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.designInfo !== undefined);
  assert.equal(payload.designInfo.warnings.filter((warning) => warning.startsWith('Design issue')).length, 0, JSON.stringify(payload.designInfo.warnings));
});

test('FEAT-007 AC-032: small text alone raises no lint warnings', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Small', content: '<Frame name="Card" w={120} h={60} bg="#ffffff"><Text color="#111111" size={10}>Tiny</Text></Frame>', source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.designInfo !== undefined);
  assert.equal(payload.designInfo.warnings.filter((warning) => warning.startsWith('Design issue')).length, 0, JSON.stringify(payload.designInfo.warnings));
});

test('FEAT-007 AC-070: an ignored authoring prop reaches the design summary as a warning', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Margin', content: '<Frame name="Card" w={120} h={60} margin={8} bg="#ffffff"><Text color="#111111" size={14}>Hi</Text></Frame>', source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.designInfo !== undefined);
  assert.ok(payload.designInfo.warnings.some((warning) => warning.includes('Unsupported prop "margin"')), JSON.stringify(payload.designInfo.warnings));
  const clean = await service.create(target, { type: 'design', title: 'No margin', content: DESIGN, source: agent });
  const cleanPayload = await service.read(target, clean.id);
  assert.equal(cleanPayload.designInfo.warnings.some((warning) => warning.includes('Unsupported prop')), false, JSON.stringify(cleanPayload.designInfo.warnings));
});

test('FEAT-007 AC-030: a .fig file imports as an editable design', async () => {
  const { home, service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const fig = await service.export(target, created.id, 'fig');
  assert.equal(fig.mediaType, 'application/octet-stream');
  const figPath = path.join(home, 'card.fig');
  await fs.writeFile(figPath, Buffer.from(fig.data, 'base64'));
  const manifest = await service.importDesign(target, { path: figPath, source: agent });
  assert.equal(manifest.type, 'design');
  assert.equal(manifest.title, 'card');
  const payload = await service.read(target, manifest.id);
  assert.match(payload.content, /<Frame/);
  assert.ok((payload.designInfo?.nodes ?? 0) > 0);
});

test('FEAT-007 AC-031: a missing .fig path is refused', async () => {
  const { service, target } = await fixture();
  await assert.rejects(
    service.importDesign(target, { path: path.join(base, 'absent.fig'), source: agent }),
    (error) => error.code === 'artifact/bad-request',
  );
});

test('FEAT-007 AC-030b: the import tool turns a .fig path into an artifact', async () => {
  const { home, service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const fig = await service.export(target, created.id, 'fig');
  const figPath = path.join(home, 'card.fig');
  await fs.writeFile(figPath, Buffer.from(fig.data, 'base64'));
  const tools = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } });
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const value = await byName.artifact_import.execute({ path: figPath }, exec);
  assert.equal(value.type, 'design');
  assert.equal(value.title, 'card');
  assert.equal(value.scope, 'workspace');
  assert.ok(Array.isArray(value.warnings), 'the import tool returns its warnings array');
  const payload = await service.read(target, String(value.id));
  assert.match(payload.content, /<Frame/);
});

test('FEAT-007 AC-001: create stores Design JSX and returns its summary', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  assert.equal(manifest.version, 1);
  assert.equal(manifest.type, 'design');
  assert.equal(manifest.contentFile, 'design.jsx');
  assert.equal(manifest.contentBytes, Buffer.byteLength(DESIGN));
  const payload = await service.read(target, manifest.id);
  assert.equal(payload.content, DESIGN);
  assert.ok(payload.designInfo !== undefined);
  assert.ok(payload.designInfo.nodes >= 3, JSON.stringify(payload.designInfo));
  assert.deepEqual(payload.designInfo.warnings, []);
});

test('FEAT-007 AC-002: invalid source writes nothing', async () => {
  const { home, service, target } = await fixture();
  await assert.rejects(
    service.create(target, { type: 'design', title: 'Bad', content: '<Frame w={10}>', source: agent }),
    (error) => error.code === 'artifact/design-invalid',
  );
  const root = path.join(home, WORKSPACE_BASE, 'ws-a');
  const names = await fs.readdir(root).catch(() => []);
  assert.deepEqual(names.filter((name) => name.startsWith('art_')), []);
});

test('FEAT-007 AC-003: read returns the source and its design info', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.equal(payload.manifest.id, manifest.id);
  assert.equal(payload.content, DESIGN);
  assert.deepEqual(Object.keys(payload.designInfo.types).sort(), ['FRAME', 'TEXT']);
});

test('FEAT-007 AC-004: update validates and versions', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const next = DESIGN.replace('Quarterly', 'Annual');
  const updated = await service.update(target, created.id, { baseVersion: 1, content: next, source: editor });
  assert.equal(updated.version, 2);
  assert.equal((await service.read(target, created.id)).content, next);
  await assert.rejects(
    service.update(target, created.id, { baseVersion: 1, content: DESIGN, source: editor }),
    (error) => error.code === 'artifact/stale-version',
  );
});

test('FEAT-007 AC-005: preview returns a PNG and caches it by content hash', async () => {
  const renderer = new CountingRenderer();
  const { home, service, target } = await fixture(renderer);
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const first = await service.preview(target, created.id);
  assert.equal(first.mediaType, 'image/png');
  assert.equal(first.width, 320);
  assert.ok(first.height > 0);
  assert.equal(renderer.previewCalls, 1);
  const second = await service.preview(target, created.id);
  assert.equal(second.data, first.data);
  assert.equal(renderer.previewCalls, 1, 'the second preview rendered again');
  const names = await fs.readdir(path.join(dirOf(home, created.id), 'preview'));
  const images = names.filter((name) => name.endsWith('.png'));
  const metas = names.filter((name) => name.endsWith('.json'));
  assert.equal(images.length, 1, names.join(','));
  assert.equal(metas.length, 1, names.join(','));
  assert.equal(images[0]?.replace(/\.png$/, ''), metas[0]?.replace(/\.json$/, ''), 'the image and its summary share one key');
});

test('FEAT-007 AC-005b: the route dispatches preview', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const handler = createHandler(service);
  const result = await handler('preview', { workspaceId: 'ws-a', id: created.id });
  assert.equal(result.ok, true);
  if (result.ok) {
    const value = result.value;
    assert.equal(value.mediaType, 'image/png');
    assert.ok(value.data.length > 0);
  }
  const page = await service.create(target, { type: 'page', title: 'Page', content: '<p>x</p>', source: agent });
  const refused = await handler('preview', { workspaceId: 'ws-a', id: page.id });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.error.code, 'artifact/unsupported-type');
});

test('FEAT-007 AC-006: a new version invalidates the preview', async () => {
  const renderer = new CountingRenderer();
  const { service, target } = await fixture(renderer);
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  await service.preview(target, created.id);
  assert.equal(renderer.previewCalls, 1);
  const next = DESIGN.replace('Quarterly', 'Annual');
  await service.update(target, created.id, { baseVersion: 1, content: next, source: editor });
  const rendered = await service.preview(target, created.id);
  assert.equal(renderer.previewCalls, 2);
  assert.equal(rendered.width, 320);
});

test('FEAT-007 AC-007: a render failure keeps the source readable', async () => {
  const { service, target } = await fixture(new BrokenRenderer());
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const payload = await service.read(target, created.id);
  assert.equal(payload.content, DESIGN);
  await assert.rejects(
    service.preview(target, created.id),
    (error) => error.code === 'artifact/design-render-failed',
  );
});

test('FEAT-007 AC-008: edits are validated after they are applied', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  await assert.rejects(
    service.update(target, created.id, { baseVersion: 1, edits: [{ oldText: 'Quarterly', newText: 'Quarterly<' }], source: editor }),
    (error) => error.code === 'artifact/design-invalid',
  );
  const payload = await service.read(target, created.id);
  assert.equal(payload.version, 1);
  assert.equal(payload.content, DESIGN);
});

test('FEAT-007 AC-009: every export format writes a real file', async () => {
  const { home, service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const png = await service.export(target, created.id, 'png');
  const pngBytes = Buffer.from(png.data, 'base64');
  assert.equal(png.mediaType, 'image/png');
  assert.equal(pngBytes.subarray(1, 4).toString('utf8'), 'PNG');
  const svg = await service.export(target, created.id, 'svg');
  assert.equal(svg.mediaType, 'image/svg+xml');
  assert.match(Buffer.from(svg.data, 'base64').toString('utf8'), /<svg/);
  const fig = await service.export(target, created.id, 'fig');
  const figBytes = Buffer.from(fig.data, 'base64');
  assert.equal(fig.mediaType, 'application/octet-stream');
  assert.equal(figBytes[0], 0x50);
  assert.equal(figBytes[1], 0x4b);
  assert.ok(figBytes.length > 1000);
  const written = await fs.readdir(path.join(home, WORKSPACE_BASE, 'ws-a', 'exports'));
  assert.deepEqual(written.filter((name) => name.endsWith('.png')).length, 1);
  assert.deepEqual(written.filter((name) => name.endsWith('.svg')).length, 1);
  assert.deepEqual(written.filter((name) => name.endsWith('.fig')).length, 1);
  for (const file of [png, svg, fig]) assert.ok((await fs.stat(file.path)).size > 0);
});

test('FEAT-007 AC-088: a translucent paint keeps the alpha the canvas paints', async () => {
  const source = '<Frame name="Stage" w={240} h={96} p={20} bg="#161617" flex="row" items="center" gap={8}><Frame name="Pill" px={10} h={24} rounded={12} bg="#ffffff1f" flex="row" items="center"><Text size={12} color="#ffffffcc">In Process</Text></Frame></Frame>';
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Status', content: source, source: agent });
  const svg = Buffer.from((await service.export(target, created.id, 'svg')).data, 'base64').toString('utf8');
  assert.match(svg, /stop-opacity="0.12"/, 'the pill keeps its 12% fill');
  assert.match(svg, /stop-opacity="0.8"/, 'the label keeps its 80% colour');
  const html = Buffer.from((await service.export(target, created.id, 'html-svg')).data, 'base64').toString('utf8');
  assert.match(html, /stop-opacity="0.12"/);
  assert.match(html, /rgba\(255,255,255,0\.800\)/, 'the HTML text keeps its painted alpha');
});

test('FEAT-007 AC-010: unsupported formats are refused', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  await assert.rejects(
    service.export(target, created.id, 'docx'),
    (error) => error.code === 'artifact/unsupported-format',
  );
});

test('FEAT-007 AC-011: an icon set outside the bundle is refused with guidance', async () => {
  const { service, target } = await fixture();
  await assert.rejects(
    service.create(target, { type: 'design', title: 'Icon', content: ICON, source: agent }),
    (error) => error.code === 'artifact/design-icon-not-found' && /lucide/.test(error.message),
  );
});

test('FEAT-007 AC-012: unbundled fonts warn', async () => {
  const { service, target } = await fixture();
  const manifest = await service.create(target, { type: 'design', title: 'Font', content: FONT, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok(payload.designInfo.warnings.some((warning) => warning.includes('Georgia')), JSON.stringify(payload.designInfo));
});

test('FEAT-007 AC-012b: the starter and mockup brief teach flex layout, not dir', async () => {
  const { starterContent } = await import('../src/client/templates.ts');
  const { service, target } = await fixture();
  const { brief } = await service.brief(target, 'design');
  const starter = starterContent('design', 'Untitled design');
  assert.match(starter, /flex="col"/);
  assert.doesNotMatch(starter, /dir="/);
  assert.match(brief, /`flex` turns on auto layout/);
  assert.match(brief, /`lineHeight` is a line height in pixels/);
  assert.match(brief, /wraps only at a width it is given/);
  const example = brief.split('- Example: `')[1].split('`')[0];
  assert.ok((await new DesignRenderer().inspect(example)).nodes >= 3, 'brief example compiles');
  const renderer = new DesignRenderer();
  const info = await renderer.inspect(starter);
  assert.ok(info.nodes >= 4);
});

test('FEAT-007 AC-085: mockup brief examples render aligned components, switches, metrics, and dashboard cards', async () => {
  const { service, target } = await fixture();
  const { brief } = await service.brief(target, 'design');
  const examples = [...brief.matchAll(/```jsx\n([\s\S]+?)\n```/g)].map(([, source]) => source);
  assert.equal(examples.length, 4);
  const icons = JSON.parse(await fs.readFile(new URL('../assets/icons.json', import.meta.url), 'utf8'));
  const namesLine = brief.split('\n').find((line) => line.includes('Canonical names include:'));
  assert.ok(namesLine);
  const iconNames = [...namesLine.split('Canonical names include:')[1].matchAll(/`([^`]+)`/g)];
  for (const [, name] of iconNames) assert.ok(Object.hasOwn(icons.icons, name), name);
  const renderer = new DesignRenderer();
  const [pair, settings, metric, dashboard] = await Promise.all(examples.map((source) => renderer.pageModel(source)));
  const crop = await renderer.preview(examples[0], 1600, '0.1');
  assert.deepEqual([crop.name, crop.width, crop.scale], ['Linked example', 152, 1]);
  assert.equal(crop.info.types.INSTANCE, 1);
  const captions = pair.texts.filter(({ text }) => ['Main component', 'Linked instance'].includes(text));
  assert.equal(captions.length, 2);
  assert.equal(captions[0].matrix.f, captions[1].matrix.f);
  const names = pair.texts.filter(({ text }) => text === 'MV Nordstrand');
  assert.equal(names.length, 2);
  assert.equal(names[0].matrix.f, names[1].matrix.f);
  assert.equal((settings.svg.match(/translate\(224, 0\)"[\s\S]*?<rect width="36" height="20"/g) ?? []).length, 2);
  const value = metric.texts.find(({ text }) => text === '14 of 18');
  assert.ok(value, 'the number and qualifier render in one text node');
  assert.deepEqual(value.runs.map(({ text, size }) => [text, size]), [['14', 28], [' of 18', 14]]);
  const heading = dashboard.texts.find(({ text }) => text === 'Daily departures');
  const note = dashboard.texts.find(({ text }) => text === 'Dock notes');
  const footer = dashboard.texts.find(({ text }) => text === 'Last 3 days');
  assert.ok(heading && note && footer);
  assert.equal(heading.matrix.f, note.matrix.f, 'card headings align at the top');
  assert.equal(footer.matrix.f + footer.height + 12, 156, 'footer sits at the bottom inset of the fixed card');
  const chart = await renderer.preview(examples[3], 1600, '0.0');
  const notes = await renderer.preview(examples[3], 1600, '0.1');
  assert.deepEqual([chart.height, notes.height < chart.height, chart.info.warnings], [144, true, []]);
});

test('FEAT-007 AC-013: list filters designs', async () => {
  const { service, target } = await fixture();
  await service.create(target, { type: 'page', title: 'Page', content: '<p>x</p>', source: agent });
  await service.create(target, { type: 'doc', title: 'Doc', content: '# x', source: agent });
  await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const page = await service.list(target, { type: 'design' });
  assert.equal(page.total, 1);
  assert.equal(page.items[0].title, 'Card');
});

test('FEAT-007 AC-016: the host survives a hostile source', async () => {
  const renderer = new DesignRenderer();
  await assert.rejects(
    renderer.inspect(HOSTILE),
    (error) => error.code === 'artifact/design-render-failed' || error.code === 'artifact/design-timeout',
  );
  const info = await renderer.inspect(DESIGN);
  assert.ok(info.nodes >= 3);
});

test('FEAT-007 CASE-001: an empty source is refused', async () => {
  const { service, target } = await fixture();
  await assert.rejects(
    service.create(target, { type: 'design', title: 'Empty', content: '', source: agent }),
    (error) => error.code === 'artifact/design-invalid',
  );
});

test('FEAT-007 CASE-003: two previews at once both succeed', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const [first, second] = await Promise.all([service.preview(target, created.id), service.preview(target, created.id)]);
  assert.equal(first.data, second.data);
});

test('FEAT-007 CASE-007: a library design works', async () => {
  const { service } = await fixture();
  const created = await service.create({ scope: 'library' }, { type: 'design', title: 'Lib', content: DESIGN, source: agent });
  assert.equal(created.scope, 'library');
  const payload = await service.read({ scope: 'library' }, created.id);
  assert.equal(payload.manifest.scope, 'library');
  assert.ok(payload.designInfo.nodes >= 3);
});

test('FEAT-007 AC-001b: the create tool reports design info and warnings', async () => {
  const { service, target } = await fixture();
  const tools = createTools({
    service,
    registry,
    workingDirectory: { ensure: async () => path.join(base, 'project-a') },
  });
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const value = await byName.artifact_create.execute({ type: 'design', title: 'Font', content: FONT }, exec);
  assert.equal(value.type, 'design');
  assert.ok(value.warnings.some((warning) => warning.includes('Georgia')));
  const read = await byName.artifact_read.execute({ id: value.id }, exec);
  assert.equal(read.content, FONT);
  assert.ok(read.designInfo.nodes >= 1);
  const exported = await byName.artifact_export.execute({ id: value.id, format: 'png' }, exec);
  assert.ok(exported.bytes > 0);
  const listed = await byName.artifact_list.execute({ type: 'design' }, exec);
  assert.equal(listed.total, 1);
  assert.equal(target.workspaceId, 'ws-a');
});


test('FEAT-007 AC-073: a patch replaces one layer without resending the source', async () => {
  const { service, target } = await fixture();
  const tools = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } });
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const created = await byName.artifact_create.execute({ type: 'design', title: 'Card', content: DESIGN }, exec);
  const read = await byName.artifact_read.execute({ id: created.id, outline: true }, exec);
  const outline = read.designInfo.outline;
  assert.ok(Array.isArray(outline) && outline.length === 1, JSON.stringify(outline));
  assert.equal(outline[0].type, 'FRAME');
  assert.equal(outline[0].path, '0');
  const title = outline[0].children[0];
  const patched = await byName.artifact_patch.execute({
    id: created.id,
    baseVersion: 1,
    targetPath: title.path,
    patch: '<Text name="Title" size={40} color="#ff0000">Annual</Text>',
  }, exec);
  assert.equal(patched.version, 2);
  assert.ok(Array.isArray(patched.outline), 'the patch returns a fresh outline');
  const payload = await service.read(target, created.id);
  assert.match(payload.content, /Annual/);
  assert.match(payload.content, /Revenue is up\./, 'the sibling layer stays');
  const frameRow = patched.outline.find((row) => row.name === 'Card');
  const second = await byName.artifact_patch.execute({
    id: created.id,
    baseVersion: 2,
    targetPath: frameRow.path,
    patch: '<Frame name="Card" w={480} p={24} bg="#00ff00" flex="col" gap={8}><Text name="Title" size={40} color="#ff0000">Annual</Text><Text name="Body" size={14} color="#666666">Revenue is up.</Text></Frame>',
  }, exec);
  assert.equal(second.version, 3);
  const after = await service.read(target, created.id);
  assert.match(after.content, /00ff00/i);
});

test('FEAT-007 AC-074: a patch refuses a design that holds component instances', async () => {
  const { service, target } = await fixture();
  const source = '<Component name="Badge" w={60} h={24} bg="#22C55E" rounded={12}><Text size={10} color="#ffffff">New</Text></Component><Instance of="Badge" x={80} />';
  const created = await service.create(target, { type: 'design', title: 'Badged', content: source, source: agent });
  const payload = await service.read(target, created.id, 1);
  const outline = payload.designInfo.outline;
  assert.ok(Array.isArray(outline) && outline.length > 0, JSON.stringify(payload.designInfo));
  await assert.rejects(
    service.patchDesign(target, created.id, { baseVersion: 1, patch: '<Frame name="Badge" w={60} h={24} />', targetPath: outline[0].path, source: editor }),
    (error) => error.code === 'artifact/design-instances' && /artifact_update/.test(error.message),
  );
});

test('FEAT-007 AC-075: a patch refuses a missing target and a stale base version', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  await assert.rejects(
    service.patchDesign(target, created.id, { baseVersion: 1, patch: '<Frame name="X" w={10} h={10} />', targetPath: 'gone', source: editor }),
    (error) => error.code === 'artifact/bad-request' && /does not exist/.test(error.message),
  );
  const outline = (await service.read(target, created.id)).designInfo.outline;
  await assert.rejects(
    service.patchDesign(target, created.id, { baseVersion: 99, patch: '<Frame name="Card" w={320} />', targetPath: outline[0].path, source: editor }),
    (error) => error.code === 'artifact/stale-version',
  );
});

test('FEAT-007 AC-076: a variable reference without a stored variable is refused with guidance', async () => {
  const { service, target } = await fixture();
  await assert.rejects(
    service.create(target, { type: 'design', title: 'Var', content: '<Frame w={100} h={50} bg={designVar("primary")} />', source: agent }),
    (error) => error.code === 'artifact/design-variable' && /cannot create variables/.test(error.message),
  );
});

test('FEAT-007 AC-077: the preview tool returns the render beside the result and refuses routes without image input', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const host = { service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } };
  const saved = [];
  const imageLlm = { resolveModelInfo: async () => ({ inputModalities: ['image'] }) };
  const attachments = {
    saveImages: async (inputs) => {
      saved.push(...inputs);
      return inputs.map(() => ({ attachmentId: 'att-1', mediaType: 'image/png', bytes: 42, width: 160, height: 90 }));
    },
  };
  const exec = { agent: { id: 'ses-a', session: { requestHeader: () => ({ config: { provider: 'p', model: 'glm' } }) } }, signal: new AbortController().signal };
  const tool = createPreviewTool(host, { attachments, llm: imageLlm });
  const value = await tool.execute({ id: created.id }, exec);
  assert.equal(value.image.attachmentId, 'att-1');
  assert.ok(value.width > 0 && value.height > 0);
  assert.equal(saved.length, 1, 'the render was stored once');
  const rendered = tool.output.render({}, value);
  assert.equal(rendered[0].type, 'text');
  assert.equal(rendered[1].type, 'image');
  assert.equal(rendered[1].attachment.mediaType, 'image/png');
  const textOnly = createPreviewTool(host, { attachments, llm: { resolveModelInfo: async () => ({ inputModalities: ['text'] }) } });
  await assert.rejects(
    textOnly.execute({ id: created.id }, exec),
    (error) => error.code === 'artifact/preview-invisible' && /cannot see a preview/.test(error.message),
  );
});

test('FEAT-007 AC-078: layout problems are warned, never refused', async () => {
  const { service, target } = await fixture();
  const card = (inner) => '<Frame name="Card" w={280} p={16} flex="col" gap={8} bg="#ffffff">' + inner + '</Frame>';
  const tight = await service.create(target, {
    type: 'design',
    title: 'Line height',
    content: card('<Text size={18} color="#111111" lineHeight={1.4}>A paragraph that wraps inside the card.</Text>'),
    source: agent,
  });
  const tightInfo = (await service.read(target, tight.id)).designInfo;
  assert.ok(tightInfo.warnings.some((warning) => /lineHeight 1\.4/.test(warning)), JSON.stringify(tightInfo.warnings));

  const stacked = await service.create(target, {
    type: 'design',
    title: 'Stacked',
    content: '<Frame name="Row" w={240} gap={8} bg="#ffffff"><Text size={16} color="#111111">Alpha</Text><Text size={16} color="#111111">Beta</Text></Frame>',
    source: agent,
  });
  const stackedInfo = (await service.read(target, stacked.id)).designInfo;
  assert.ok(stackedInfo.warnings.some((warning) => /overlaps/.test(warning)), JSON.stringify(stackedInfo.warnings));

  const narrow = await service.create(target, {
    type: 'design',
    title: 'Narrow',
    content: '<Frame name="Narrow" w={160} p={16} flex="col" bg="#ffffff"><Text size={16} color="#111111" w={400}>Self-contained HTML that renders in a sandbox, exported as HTML.</Text></Frame>',
    source: agent,
  });
  const narrowInfo = (await service.read(target, narrow.id)).designInfo;
  assert.ok(narrowInfo.warnings.some((warning) => /leaves its frame/.test(warning)), JSON.stringify(narrowInfo.warnings));
});

test('FEAT-007 AC-083: an instance that overlaps its wrapper caption warns without blocking save', async () => {
  const { service, target } = await fixture();
  const source = `<Frame w={200} flex="col" gap={12} bg="#ffffff">
    <Component name="Berth row" w={100} p={8} flex="col" bg="#f6f3ec">
      <Text size={12} color="#111111">MV Nordstrand</Text>
    </Component>
    <Frame name="Reuse example" w={198} flex="col" gap={4}>
      <Frame name="Instance wrapper" w="fill" p={5} bg="#f6f3ec">
        <Instance of="Berth row" x={0} y={0} w="fill" />
      </Frame>
      <Text size={10} color="#111111">Linked instance</Text>
    </Frame>
  </Frame>`;
  const created = await service.create(target, { type: 'design', title: 'Reuse', content: source, source: agent });
  const warning = /Instance "Berth row".*"Instance wrapper".*"Linked instance"/;
  const saved = await service.read(target, created.id);
  assert.ok(saved.designInfo.warnings.some((item) => warning.test(item)), JSON.stringify(saved.designInfo.warnings));

  const fixed = source.replace('name="Instance wrapper"', 'name="Instance wrapper" h={42}')
    .replace('x={0} y={0} w="fill"', 'x={5} y={5} w={188}');
  const clipped = source.replace('name="Instance wrapper"', 'name="Instance wrapper" overflow="hidden"');
  const clippedColumn = source.replace('name="Reuse example"', 'name="Reuse example" h={14} overflow="hidden"');
  const clippedAncestor = source.replace('<Frame name="Reuse example"', '<Frame w={198} h={14} overflow="hidden"><Frame name="Reuse example"')
    .replace('</Text>\n    </Frame>\n  </Frame>', '</Text>\n    </Frame></Frame>\n  </Frame>');
  for (const content of [fixed, clipped, clippedColumn, clippedAncestor]) {
    const preview = await service.previewSource(content);
    assert.ok(!preview.info.warnings.some((item) => warning.test(item)), JSON.stringify(preview.info.warnings));
  }
});

test('FEAT-007 AC-081: text that fits is measured, not estimated, so it reports no overflow', async () => {
  const { service, target } = await fixture();
  const source = '<Frame name="Card" w={330} p={24} bg="#ffffff" flex="col" gap={10}><Text size={14} color="#61666b">Excel formulas, exported as CSV or XLSX.</Text></Frame>';
  const created = await service.create(target, { type: 'design', title: 'Fits', content: source, source: agent });
  const info = (await service.read(target, created.id)).designInfo;
  assert.equal(
    info.warnings.some((warning) => /leaves its frame/.test(warning)),
    false,
    JSON.stringify(info.warnings),
  );
});

test('FEAT-007 AC-079: a family the package does not ship draws in Inter', async () => {
  const { service, target } = await fixture();
  const card = (family) => '<Frame w={320} h={80} bg="#ffffff"><Text font="' + family + '" size={32} color="#111111">Quarterly</Text></Frame>';
  const georgia = await service.create(target, { type: 'design', title: 'Georgia', content: card('Georgia'), source: agent });
  const inter = await service.create(target, { type: 'design', title: 'Inter', content: card('Inter'), source: agent });
  const georgiaPreview = await service.preview(target, georgia.id);
  const interPreview = await service.preview(target, inter.id);
  assert.ok(
    Buffer.from(georgiaPreview.data, 'base64').equals(Buffer.from(interPreview.data, 'base64')),
    'the unbundled family did not draw in Inter',
  );
  assert.ok(
    georgiaPreview.info.warnings.some((warning) => /Georgia/.test(warning) && /Inter/.test(warning)),
    JSON.stringify(georgiaPreview.info.warnings),
  );
});

test('FEAT-007 AC-080: the preview tool renders unsaved content without writing', async () => {
  const { home, service } = await fixture();
  const saved = [];
  const attachments = {
    saveImages: async (inputs) => {
      saved.push(...inputs);
      return inputs.map(() => ({ attachmentId: 'att-draft', mediaType: 'image/png', bytes: 10, width: 120, height: 40 }));
    },
  };
  const host = { service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } };
  const exec = { agent: { id: 'ses-a', session: { requestHeader: () => ({ config: { provider: 'p', model: 'glm' } }) } }, signal: new AbortController().signal };
  const tool = createPreviewTool(host, { attachments, llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) } });
  const content = '<Frame w={120} h={40} bg="#ffffff"><Text size={14} color="#111111">Draft</Text></Frame>';
  for (const args of [{ content }, { content, id: 'art_missing' }]) {
    const value = await tool.execute(args, exec);
    assert.equal(value.id, undefined, 'a draft preview names no artifact');
    assert.equal(value.version, undefined);
    assert.deepEqual([value.width, value.height], [120, 40]);
    assert.equal(tool.output.render(args, value)[1].attachment.attachmentId, 'att-draft');
  }
  assert.equal(saved.length, 2, 'each draft call stored one image');
  const workspace = path.join(home, WORKSPACE_BASE, 'ws-a');
  const names = await fs.readdir(workspace).catch(() => []);
  assert.deepEqual(names.filter((name) => name.startsWith('art_')), [], 'a draft preview wrote an artifact');
  await assert.rejects(tool.execute({}, exec), (error) => error.code === 'artifact/bad-request');
});

test('FEAT-007 AC-037: bundled icons compile to vectors and render', async () => {
  const { service, target } = await fixture();
  const source = '<Frame name="Icon" w={120} h={120} bg="#ffffff"><Icon name="mdi:heart" size={48} color="#e11d48" /></Frame>';
  const manifest = await service.create(target, { type: 'design', title: 'Icon card', content: source, source: agent });
  const payload = await service.read(target, manifest.id);
  assert.ok((payload.designInfo.types.VECTOR ?? 0) >= 1, JSON.stringify(payload.designInfo.types));
  const preview = await service.preview(target, manifest.id);
  assert.equal(preview.mediaType, 'image/png');
  assert.ok(preview.data.length > 500);
});

test('FEAT-007 AC-039: an icon name outside the bundled set is refused', async () => {
  const { home, service, target } = await fixture();
  const source = '<Frame w={40} h={40}><Icon name="mdi:not-a-real-icon" size={24} /></Frame>';
  await assert.rejects(
    service.create(target, { type: 'design', title: 'Missing icon', content: source, source: agent }),
    (error) => error.code === 'artifact/design-icon-not-found' && /not-a-real-icon/.test(error.message),
  );
  const root = path.join(home, WORKSPACE_BASE, 'ws-a');
  const names = await fs.readdir(root).catch(() => []);
  assert.deepEqual(names.filter((name) => name.startsWith('art_')), []);
});

test('FEAT-007 AC-041: Roboto renders without a warning and differs from Inter', async () => {
  const { service, target } = await fixture();
  const wrap = (family) => '<Frame w={320} h={80} bg="#ffffff"><Text font="' + family + '" size={32} color="#111111">Quarterly</Text></Frame>';
  const roboto = await service.create(target, { type: 'design', title: 'Roboto', content: wrap('Roboto'), source: agent });
  const inter = await service.create(target, { type: 'design', title: 'Inter', content: wrap('Inter'), source: agent });
  const info = await service.read(target, roboto.id);
  assert.deepEqual(info.designInfo.warnings, []);
  const robotoPng = await service.preview(target, roboto.id);
  const interPng = await service.preview(target, inter.id);
  assert.ok(!Buffer.from(robotoPng.data, 'base64').equals(Buffer.from(interPng.data, 'base64')), 'Roboto and Inter rendered the same pixels');
});

test('AC-VIEW-001: a design exports as one self-contained view-only page', async () => {
  const { home, service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const file = await service.export(target, created.id, 'html');
  assert.equal(file.mediaType, 'text/html');
  assert.match(file.fileName, /[.]html$/);
  const bytes = Buffer.from(file.data, 'base64');
  assert.equal(file.bytes, bytes.byteLength);
  const html = bytes.toString('utf8');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.match(html, /<div id="dsh-mockup"><\/div>/);
  assert.match(html, /id="dsh-mockup-data"/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /connect-src blob:/);
  assert.ok(!html.includes('<script src'), 'the page must not load a script from a file');
  assert.ok(!html.includes('http://') && !html.includes('https://'), 'the page must not name a network address');
  assert.equal((await fs.stat(file.path)).size, bytes.byteLength);
  const written = await fs.readdir(path.join(home, WORKSPACE_BASE, 'ws-a', 'exports'));
  assert.equal(written.filter((name) => name.endsWith('.html')).length, 1);
});

test('AC-VIEW-003: the page shows the requested version, and a missing version fails', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const next = '<Frame name="Card" w={200} p={10} bg="#ffffff"><Text size={12} color="#111111">Next</Text></Frame>';
  await service.update(target, created.id, { baseVersion: 1, content: next, source: editor });
  const first = Buffer.from((await service.export(target, created.id, 'html', 1)).data, 'base64').toString('utf8');
  const second = Buffer.from((await service.export(target, created.id, 'html', 2)).data, 'base64').toString('utf8');
  assert.notEqual(first, second, 'both versions produced the same page');
  await assert.rejects(
    service.export(target, created.id, 'html', 99),
    (error) => error.code === 'artifact/version-not-found',
  );
});


test('AC-SVG-006: the SVG HTML page shows the requested version, and a missing version fails', async () => {
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const next = '<Frame name="Card" w={200} p={10} bg="#ffffff"><Text size={12} color="#111111">Next</Text></Frame>';
  await service.update(target, created.id, { baseVersion: 1, content: next, source: editor });
  const first = await service.export(target, created.id, 'html-svg', 1);
  const second = await service.export(target, created.id, 'html-svg', 2);
  assert.equal(first.mediaType, 'text/html');
  assert.match(first.fileName, /[.]html$/);
  const one = Buffer.from(first.data, 'base64').toString('utf8');
  const two = Buffer.from(second.data, 'base64').toString('utf8');
  assert.notEqual(one, two, 'both versions produced the same page');
  assert.match(one, /class="t"/);
  assert.ok(!/<text/.test(one), 'the page must carry no SVG text');
  await assert.rejects(
    service.export(target, created.id, 'html-svg', 99),
    (error) => error.code === 'artifact/version-not-found',
  );
});

test('FEAT-007 AC-082: one layer previews and exports at its own size', async () => {
  const renderer = new CountingRenderer();
  const { service, target } = await fixture(renderer);
  const layered = '<Frame name="Wide" w={200} h={80} bg="#ff0000"><Rectangle name="Chip" w={40} h={20} bg="#00ff00" /></Frame>'
    + '<Frame name="Tall" w={120} h={300} bg="#0000ff" />';
  const created = await service.create(target, { type: 'design', title: 'Layered', content: layered, source: agent });
  const outline = (await service.read(target, created.id)).designInfo.outline;
  assert.deepEqual(outline.map((row) => row.name), ['Wide', 'Tall']);

  const tall = await service.preview(target, created.id, undefined, '1');
  assert.equal(tall.name, 'Tall');
  assert.equal(tall.width, 120);
  assert.equal(tall.height, 300);
  const chip = await service.preview(target, created.id, undefined, '0.0');
  assert.equal(chip.name, 'Chip');
  assert.equal(chip.width, 40);
  assert.equal(chip.height, 20);
  const draft = await service.previewSource(layered, '0');
  assert.equal(draft.name, 'Wide');
  assert.equal(draft.width, 200);
  assert.equal(draft.height, 80);

  const wideSvg = await service.export(target, created.id, 'svg', undefined, undefined, '0');
  const svg = Buffer.from(wideSvg.data, 'base64').toString('utf8');
  assert.match(svg, /width="200"/);
  assert.match(svg, /height="80"/);
  assert.match(svg, /#ff0000/i);
  assert.doesNotMatch(svg, /#0000ff/i);
  assert.match(wideSvg.fileName, /-wide-0-/);

  const tallPng = await service.export(target, created.id, 'png', undefined, undefined, '1');
  const png = Buffer.from(tallPng.data, 'base64');
  assert.equal(png.readUInt32BE(16), 120);
  assert.equal(png.readUInt32BE(20), 300);
  assert.match(tallPng.fileName, /-tall-1-/);
  assert.notEqual(tallPng.path, wideSvg.path, 'two layer exports shared a file name');
  const fixed = await fixture(new DesignRenderer(), () => new Date('2026-11-28T10:00:00Z'));
  const twins = await fixed.service.create(fixed.target, {
    type: 'design',
    title: 'Twins',
    content: '<Frame name="Card" w={100} h={50} bg="#111111" /><Frame name="Card" w={80} h={40} bg="#222222" />',
    source: agent,
  });
  const first = await fixed.service.export(fixed.target, twins.id, 'png', undefined, undefined, '0');
  const second = await fixed.service.export(fixed.target, twins.id, 'png', undefined, undefined, '1');
  assert.notEqual(first.path, second.path, 'same-named layers exported in one second shared a file name');
  assert.match(first.fileName, /-0-/);
  assert.match(second.fileName, /-1-/);

  await assert.rejects(
    service.preview(target, created.id, undefined, '9'),
    (error) => error.code === 'artifact/bad-request' && /does not exist/.test(error.message),
  );
  await assert.rejects(
    service.export(target, created.id, 'fig', undefined, undefined, '0'),
    (error) => error.code === 'artifact/bad-request' && /png and svg/.test(error.message),
  );
  const page = await service.create(target, { type: 'page', title: 'Page', content: '<!doctype html><p>Hi</p>', source: agent });
  await assert.rejects(
    service.export(target, page.id, 'html', undefined, undefined, '0'),
    (error) => error.code === 'artifact/bad-request' && /Only a design/.test(error.message),
  );

  const host = { service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } };
  const exec = { agent: { id: 'ses-a', session: { requestHeader: () => ({ config: { provider: 'p', model: 'glm' } }) } }, signal: new AbortController().signal };
  const attachments = {
    saveImages: async (inputs) => inputs.map(() => ({ attachmentId: 'att-layer', mediaType: 'image/png', bytes: 20, width: 200, height: 80 })),
  };
  const previewTool = createPreviewTool(host, { attachments, llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) } });
  const saved = await previewTool.execute({ id: created.id, path: '0' }, exec);
  assert.equal(saved.name, 'Wide');
  assert.equal(saved.width, 200);
  assert.ok(!Object.hasOwn(saved, 'frames'));
  assert.match(previewTool.output.render({}, saved)[0].text, /layer "Wide"/);
  const previewDraft = await previewTool.execute({ content: layered, path: '1' }, exec);
  assert.equal(previewDraft.name, 'Tall');
  assert.doesNotMatch(previewTool.output.render({}, saved)[0].text, /downscaled/);
  const overview = await service.create(target, {
    type: 'design', title: 'Overview', content: '<Frame w={2400} h={100} bg="#ffffff" />', source: agent,
  });
  const overviewArgs = { id: overview.id };
  const previewCalls = renderer.previewCalls;
  for (const args of [overviewArgs, overviewArgs]) {
    const result = await previewTool.execute(args, exec);
    assert.ok(!Object.hasOwn(result, 'frames'));
    assert.match(previewTool.output.render(args, result)[0].text, /downscaled.*artifact_read.*path/);
  }
  assert.equal(renderer.previewCalls, previewCalls + 1, 'the overview cache was not used');
  const draftArgs = { content: '<Frame name="Large screen" w={2400} h={100} bg="#ffffff" />' };
  const oversizedDraft = await previewTool.execute(draftArgs, exec);
  assert.match(previewTool.output.render(draftArgs, oversizedDraft)[0].text, /downscaled overview.*complete draft/);
  const layerArgs = { ...draftArgs, path: '0' };
  const oversizedLayer = await previewTool.execute(layerArgs, exec);
  assert.match(previewTool.output.render(layerArgs, oversizedLayer)[0].text, /downscaled.*smaller draft frame/);
  const fullSize = await previewTool.execute({ content: '<Frame w={1600} h={100} bg="#ffffff" />' }, exec);
  assert.doesNotMatch(previewTool.output.render({}, fullSize)[0].text, /downscaled/);
  const exportTool = createTools(host).find((tool) => tool.name === 'artifact_export');
  const exported = await exportTool.execute({ id: created.id, format: 'png', path: '0' }, exec);
  assert.ok(exported.bytes > 0);
  await assert.rejects(
    exportTool.execute({ id: created.id, format: 'fig', path: '0' }, exec),
    (error) => error.code === 'artifact/bad-request',
  );
});

test('FEAT-007 AC-087: a draft overview exposes named frame paths for full-source crops', async () => {
  const { service, target } = await fixture();
  const host = { service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } };
  const exec = { agent: { id: 'ses-a', session: { requestHeader: () => ({ config: { provider: 'p', model: 'glm' } }) } }, signal: new AbortController().signal };
  const attachments = { saveImages: async (inputs) => inputs.map(({ data }) => ({
    attachmentId: 'att-draft', mediaType: 'image/png', bytes: data.length,
    width: data.readUInt32BE(16), height: data.readUInt32BE(20),
  })) };
  const tool = createPreviewTool(host, { attachments, llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) } });
  const content = '<Frame name="Board" w={1800} h={150} bg="#ffffff" flex="row">'
    + '<Frame w={200} h={150}><Component name="Control" w={64} h={40} bg="#eeeeee" flex="row"><Icon name="mdi:magnify" size={16} color="#111111" /></Component></Frame>'
    + '<Frame w={320} h={150}><Frame name="Search screen" w={320} h={150} bg="#ffffff" flex="row"><Instance of="Control" w={64} h={40} /></Frame>'
    + '<Frame name="Detail" w={2} h={2} />'.repeat(125) + '</Frame></Frame>';
  const overview = await tool.execute({ content }, exec);
  assert.equal(overview.width, 1600);
  assert.deepEqual(overview.frames.slice(0, 2), [{ path: '0', name: 'Board' }, { path: '0.1.0', name: 'Search screen' }]);
  assert.ok(overview.frames.length <= 120);
  assert.ok(overview.frames.every((row) => row.name !== 'Frame' && row.name !== 'Control'));
  assert.match(tool.output.render({ content }, overview)[0].text, /0\.1\.0 "Search screen"/);
  const crop = await tool.execute({ content, path: overview.frames[1].path }, exec);
  assert.deepEqual([crop.name, crop.width, crop.height, crop.scale], ['Search screen', 320, 150, 1]);
  assert.ok(!Object.hasOwn(crop, 'frames'));
  assert.equal((await service.list(target, {})).total, 0);
});

test('FEAT-007 AC-084: a wide first section does not hide other screens in the outline', async () => {
  const { service, target } = await fixture();
  const content = '<Frame name="Board" w={420} flex="col">'
    + '<Frame name="First row" w={420} h={100}><Frame name="Console" w={420} h={100}>'
    + '<Rectangle w={2} h={2} />'.repeat(125) + '</Frame></Frame>'
    + '<Frame name="Second row" w={420} h={100}><Frame name="Vessel detail" w={420} h={100} bg="#123456" /></Frame></Frame>';
  const created = await service.create(target, { type: 'design', title: 'Board', content, source: agent });
  const tool = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } })
    .find((entry) => entry.name === 'artifact_read');
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const args = { id: created.id, outline: true };
  const result = await tool.execute(args, exec);
  const board = result.designInfo.outline[0];
  assert.equal(board.children[1].children?.[0].path, '0.1.0');
  assert.match(tool.output.render(args, result)[0].text, /0\.1\.0 FRAME "Vessel detail"/);
  const preview = await service.preview(target, created.id, 1, board.children[1].children[0].path);
  assert.equal(preview.name, 'Vessel detail');
  assert.deepEqual([preview.width, preview.height], [420, 100]);
  const queue = [...result.designInfo.outline];
  for (const row of queue) queue.push(...(row.children ?? []));
  assert.equal(queue.length, 120);
});

test('FEAT-007 AC-137: a path read returns one layer with its bounds and JSX', async () => {
  const { service, target } = await fixture();
  const tool = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } })
    .find((entry) => entry.name === 'artifact_read');
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const created = await service.create(target, { type: 'design', title: 'Nested', content: NESTED, source: agent });
  const args = { id: created.id, path: '0.0.0' };
  const value = await tool.execute(args, exec);
  assert.equal(value.content, undefined, 'a layer read carries no content');
  assert.equal(value.node.name, 'Title');
  assert.equal(value.node.type, 'TEXT');
  assert.equal(value.node.parentPath, '0.0');
  assert.equal(value.node.parentName, 'Card');
  assert.deepEqual([value.node.bounds.x, value.node.bounds.y], [20, 20], 'bounds are absolute');
  assert.deepEqual([value.node.local.x, value.node.local.y], [0, 0], 'local geometry is relative to the parent');
  assert.ok(value.node.bounds.width > 0 && value.node.bounds.height > 0);
  assert.equal(value.node.text.characters, 'Quarterly');
  assert.match(value.node.jsx, /<Text name="Title"/);
  assert.match(value.node.jsx, /Quarterly/);
  const rendered = tool.output.render(args, value)[0].text;
  assert.match(rendered, /Layer 0\.0\.0 TEXT "Title" parent=0\.0 "Card"/);
  assert.match(rendered, /absolute/);
  assert.match(rendered, /JSX:/);

  await assert.rejects(
    tool.execute({ id: created.id, path: '9.9' }, exec),
    (error) => error.code === 'artifact/bad-request' && /does not exist in the current design/.test(error.message),
  );
  await assert.rejects(
    tool.execute({ id: created.id, path: '0', query: 'Card' }, exec),
    (error) => error.code === 'artifact/bad-request' && /Send path or query, not both/.test(error.message),
  );

  const page = await service.create(target, { type: 'page', title: 'Page', content: '<p>x</p>', source: agent });
  await assert.rejects(
    tool.execute({ id: page.id, path: '0' }, exec),
    (error) => error.code === 'artifact/unsupported-type' && /Only a design has layers to read/.test(error.message),
  );

  await service.update(target, created.id, { baseVersion: 1, content: NESTED.replace('name="Title"', 'name="Heading"'), source: editor });
  const older = await tool.execute({ ...args, version: 1 }, exec);
  assert.equal(older.readVersion, 1);
  assert.equal(older.node.name, 'Title');
  const current = await tool.execute(args, exec);
  assert.equal(current.readVersion, 2);
  assert.equal(current.node.name, 'Heading');
  const spin = await service.create(target, { type: 'design', title: 'Spin', content: '<Frame name="Board" w={400} h={400}><Rectangle name="Spin" x={100} y={100} w={100} h={40} rotate={90} bg="#111111" /></Frame>', source: agent });
  const rotated = await tool.execute({ id: spin.id, path: '0.0' }, exec);
  assert.deepEqual([rotated.node.bounds.x, rotated.node.bounds.y, rotated.node.bounds.width, rotated.node.bounds.height], [130, 70, 40, 100], 'bounds are the axis-aligned box of the rotated layer');
});

test('FEAT-007 AC-138: a design query finds layers by name, type, and text', async () => {
  const { service, target } = await fixture();
  const tool = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } })
    .find((entry) => entry.name === 'artifact_read');
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const created = await service.create(target, { type: 'design', title: 'Nested', content: NESTED, source: agent });

  const byName = await tool.execute({ id: created.id, query: 'card' }, exec);
  assert.equal(byName.content, undefined, 'a query read carries no content');
  assert.deepEqual(byName.matches, [{ path: '0.0', name: 'Card', type: 'FRAME' }]);
  assert.equal(byName.truncated, false);
  assert.match(tool.output.render({ id: created.id, query: 'card' }, byName)[0].text, /- 0\.0 FRAME "Card"/);
  assert.match(tool.output.render({ id: created.id, query: 'card' }, byName)[0].text, /artifact_read path/);

  const byType = await tool.execute({ id: created.id, query: 'FRAME' }, exec);
  assert.deepEqual(byType.matches.map((match) => match.path), ['0', '0.0']);
  const byText = await tool.execute({ id: created.id, query: 'quarter' }, exec);
  assert.deepEqual(byText.matches.map((match) => match.path), ['0.0.0']);

  await assert.rejects(
    tool.execute({ id: created.id, query: '' }, exec),
    (error) => error.code === 'artifact/bad-request',
  );

  const many = '<Frame name="Board" w={600} flex="col">'
    + Array.from({ length: 60 }, (_, index) => '<Rectangle name="Cell ' + String(index + 1) + '" w={10} h={10} />').join('')
    + '<Rectangle name="Hidden note" w={10} h={10} visible={false} /></Frame>';
  const big = await service.create(target, { type: 'design', title: 'Many', content: many, source: agent });
  const capped = await tool.execute({ id: big.id, query: 'cell' }, exec);
  assert.equal(capped.matches.length, 50);
  assert.equal(capped.truncated, true);
  assert.deepEqual(capped.matches.slice(0, 3).map((match) => match.name), ['Cell 1', 'Cell 2', 'Cell 3'], 'matches are in page order');
  assert.equal(capped.matches[49].name, 'Cell 50');
  const hidden = await tool.execute({ id: big.id, query: 'hidden' }, exec);
  assert.deepEqual(hidden.matches.map((match) => match.path), ['0.60'], 'hidden layers are found');
});

test('FEAT-007 AC-139: a patch changes one layer without resending its JSX', async () => {
  const { service, target } = await fixture();
  const tools = Object.fromEntries(createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } }).map((tool) => [tool.name, tool]));
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const patch = (version, targetPath, changes) => tools.artifact_patch.execute({ id: created.id, baseVersion: version, targetPath, changes }, exec);
  const read = (path) => tools.artifact_read.execute({ id: created.id, path }, exec);
  assert.equal((await patch(1, '0', { fill: '#aabbcc', opacity: 0.5 })).version, 2);
  let card = (await read('0')).node;
  assert.equal(card.fills[0].color.toLowerCase(), '#aabbcc');
  assert.equal(card.local.opacity, 0.5);
  assert.equal((await read('0.1')).node.text.characters, 'Revenue is up.');
  assert.equal((await patch(2, '0.0', { text: 'Annual' })).version, 3);
  assert.equal((await read('0.0')).node.text.characters, 'Annual');
  assert.equal((await read('0.1')).node.text.characters, 'Revenue is up.');
  assert.equal((await patch(3, '0', { x: 23, y: 31, width: 400 })).version, 4);
  card = (await read('0')).node;
  assert.deepEqual([card.local.x, card.local.y, card.local.width], [23, 31, 400]);
});

test('FEAT-007 AC-140: a patch refuses changes the layer or the layout cannot take', async () => {
  const { service, target } = await fixture();
  const tool = createTools({ service, registry, workingDirectory: { ensure: async () => path.join(base, 'project-a') } }).find((entry) => entry.name === 'artifact_patch');
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const created = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const baseArgs = { id: created.id, baseVersion: 1, targetPath: '0' };
  for (const extra of [{}, { patch: '<Frame />', changes: { visible: true } }, { changes: { text: 'Bad' } }, { changes: { height: 50 } }, { changes: { x: NaN } }, { changes: { unknown: 1 } }, { changes: {} }]) {
    await assert.rejects(tool.execute({ ...baseArgs, ...extra }, exec), (error) => error.code === 'artifact/bad-request');
  }
  await assert.rejects(tool.execute({ ...baseArgs, targetPath: '0.0', changes: { x: 2 } }, exec), (error) => error.code === 'artifact/bad-request' && /parent layout/.test(error.message));
  await assert.rejects(
    service.patchDesign(target, created.id, { baseVersion: 1, targetPath: '0', changes: { opacity: 0.5, visible: 'yes' }, source: editor }),
    (error) => error.code === 'artifact/bad-request' && /visible/.test(error.message),
  );
  assert.equal((await service.read(target, created.id)).manifest.version, 1);
  assert.equal((await service.readNode(target, created.id, { path: '0' })).node.local.opacity, 1, 'a refused change writes nothing');
  const nested = await service.create(target, { type: 'design', title: 'Nested', content: NESTED, source: agent });
  await assert.rejects(tool.execute({ id: nested.id, baseVersion: 1, targetPath: '0.0', changes: { fill: '#123456' } }, exec), (error) => error.code === 'artifact/bad-request');
  const styled = await service.create(target, { type: 'design', title: 'Styled', content: '<Frame><Text name="Styled">Hello <Span weight={700}>world</Span></Text></Frame>', source: agent });
  await assert.rejects(tool.execute({ id: styled.id, baseVersion: 1, targetPath: '0.0', changes: { text: 'Other' } }, exec), (error) => error.code === 'artifact/bad-request' && /styled/.test(error.message));
  const linked = await service.create(target, { type: 'design', title: 'Linked', content: '<Component name="Badge" w={60} h={24} /><Instance of="Badge" x={80} />', source: agent });
  await assert.rejects(tool.execute({ id: linked.id, baseVersion: 1, targetPath: '0', changes: { visible: false } }, exec), (error) => error.code === 'artifact/design-instances');
  for (const item of [nested, styled, linked]) assert.equal((await service.read(target, item.id)).manifest.version, 1);
});


const ASSET_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

async function assetFixture() {
  const f = await fixture();
  const workspace = path.join(base, 'project-a');
  await fs.mkdir(workspace, { recursive: true });
  const file = path.join(workspace, 'asset.png');
  await fs.writeFile(file, ASSET_PNG);
  const host = { service: f.service, registry, workingDirectory: { ensure: async () => workspace } };
  const tool = createTools(host).find((item) => item.name === 'artifact_asset');
  const exec = { agent: { id: 'ses-a' }, signal: new AbortController().signal };
  const design = await f.service.create(f.target, { type: 'design', title: 'Assets', content: DESIGN, source: agent });
  return { ...f, workspace, file, tool, exec, design };
}

test('FEAT-016 AC-003: asset tool stores image without changing version and clears cache', async () => {
  const { home, service, target, tool, exec, design } = await assetFixture();
  await service.preview(target, design.id);
  const dir = dirOf(home, design.id);
  assert.ok((await fs.readdir(path.join(dir, 'preview'))).length > 0);
  const result = await tool.execute({ id: design.id, path: 'asset.png' }, exec);
  const hash = createHash('sha1').update(ASSET_PNG).digest('hex');
  assert.deepEqual(result, { hash, mediaType: 'image/png', bytes: ASSET_PNG.length, width: 1, height: 1, fill: { type: 'IMAGE', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, imageHash: hash, imageScaleMode: 'FILL' } });
  assert.deepEqual(await fs.readFile(path.join(dir, 'assets', hash)), ASSET_PNG);
  assert.equal((await service.store.manifest(await service.root(target, design.id), design.id)).version, 1);
  await assert.rejects(fs.stat(path.join(dir, 'preview')), { code: 'ENOENT' });
  assert.match(tool.output.render({}, result)[0].text, /fills prop of a leaf Rectangle or Ellipse/);
  assert.equal(tool.output.presentationMeta, undefined);
});

test('FEAT-016 AC-004: asset tool refuses invalid targets, paths, formats and caps', async () => {
  const { home, service, target, workspace, tool, exec, design } = await assetFixture();
  const page = await service.create(target, { type: 'page', title: 'Page', content: '<p>Hi</p>', source: agent });
  await assert.rejects(tool.execute({ id: design.id, path: path.join(base, 'outside.png') }, exec), (e) => e.code === 'artifact/forbidden-path');
  await assert.rejects(tool.execute({ id: page.id, path: 'asset.png' }, exec), (e) => e.code === 'artifact/unsupported-type');
  await fs.writeFile(path.join(workspace, 'bad.svg'), '<svg/>');
  await assert.rejects(tool.execute({ id: design.id, path: 'bad.svg' }, exec), (e) => e.code === 'artifact/bad-request');
  await fs.writeFile(path.join(workspace, 'large.png'), Buffer.alloc(5 * 1024 * 1024 + 1));
  await assert.rejects(tool.execute({ id: design.id, path: 'large.png' }, exec), (e) => e.code === 'artifact/bad-request' && /5 MiB/.test(e.message));
  const assets = path.join(dirOf(home, design.id), 'assets');
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, 'a'.repeat(40)), Buffer.alloc(20 * 1024 * 1024));
  await assert.rejects(tool.execute({ id: design.id, path: 'asset.png' }, exec), (e) => e.code === 'artifact/bad-request' && /20 MiB/.test(e.message));
});

test('FEAT-016 AC-005: service and RPC read asset and refuse bad or missing hashes', async () => {
  const { service, target, tool, exec, design } = await assetFixture();
  const result = await tool.execute({ id: design.id, path: 'asset.png' }, exec);
  const expected = { bytes: ASSET_PNG.toString('base64'), mediaType: 'image/png', width: 1, height: 1 };
  assert.deepEqual(await service.readAsset(target, design.id, result.hash), expected);
  const handler = createHandler(service);
  assert.deepEqual(await handler('asset', { ...target, id: design.id, hash: result.hash }), { ok: true, value: expected });
  assert.equal((await handler('asset', { ...target, id: design.id, hash: '../bad' })).error.code, 'artifact/bad-request');
  assert.equal((await handler('asset', { ...target, id: design.id, hash: '0'.repeat(40) })).error.code, 'artifact/not-found');
});

function imageSource(hash) {
  return '<Frame name="Board" w={64} h={64}><Rectangle name="Photo" w={64} h={64} fills={[{type:"IMAGE",color:{r:0,g:0,b:0,a:1},opacity:1,visible:true,imageHash:"' + hash + '",imageScaleMode:"FILL"}]} /></Frame>';
}

test('FEAT-016 AC-006: stored image renders in preview, SVG and fig', async () => {
  const { home, service, target, tool, exec, design } = await assetFixture();
  const asset = await tool.execute({ id: design.id, path: 'asset.png' }, exec);
  assert.equal((await service.read(target, design.id)).version, 1);
  await service.update(target, design.id, { baseVersion: 1, content: imageSource(asset.hash), source: editor });
  const preview = await service.preview(target, design.id);
  assert.equal(Buffer.from(preview.data, 'base64').readUInt32BE(16), 64);
  assert.ok(!preview.info.warnings.some((warning) => warning.includes('Image asset')));
  const svg = await service.export(target, design.id, 'svg');
  assert.ok(Buffer.from(svg.data, 'base64').toString().includes('data:image/png'));
  const node = await service.readNode(target, design.id, { path: '0.0' });
  assert.equal(node.node.fills[0].type, 'IMAGE');
  const fig = await service.export(target, design.id, 'fig');
  const imported = await service.importDesign(target, { path: fig.path, source: agent });
  assert.deepEqual(await fs.readFile(path.join(dirOf(home, imported.id), 'assets', asset.hash)), ASSET_PNG);
  assert.ok(!(await service.read(target, imported.id)).designInfo.warnings.some((warning) => warning.includes('Image asset')));
});

test('FEAT-016 AC-007: missing image warns and adding it clears cached warning', async () => {
  const { service, target, tool, exec, design } = await assetFixture();
  const hash = createHash('sha1').update(ASSET_PNG).digest('hex');
  await service.update(target, design.id, { baseVersion: 1, content: imageSource(hash), source: editor });
  const warning = 'Image asset ' + hash + ' is not stored; add it with artifact_asset';
  assert.ok((await service.read(target, design.id)).designInfo.warnings.includes(warning));
  await tool.execute({ id: design.id, path: 'asset.png' }, exec);
  assert.ok(!(await service.read(target, design.id)).designInfo.warnings.includes(warning));
});

test('FEAT-016 AC-008: fig import stores image assets', async () => {
  const { home, service, target, tool, exec, design } = await assetFixture();
  const asset = await tool.execute({ id: design.id, path: 'asset.png' }, exec);
  await service.update(target, design.id, { baseVersion: 1, content: imageSource(asset.hash), source: editor });
  const fig = await service.export(target, design.id, 'fig');
  const imported = await service.importDesign(target, { path: fig.path, source: agent });
  assert.deepEqual(await fs.readFile(path.join(dirOf(home, imported.id), 'assets', asset.hash)), ASSET_PNG);
  assert.ok(!(await service.read(target, imported.id)).designInfo.warnings.some((warning) => warning.includes('Image asset')));
});

test('FEAT-017 AC-003: a mockup exports the colors, type, and spacing its visible layers paint', async () => {
  const source = '<Frame name="Card" w={320} p={24} bg="#ffffff" flex="col" gap={8}><Text size={24} weight={700} color="#111111">Quarterly</Text><Text size={14} color="#666666">Revenue is up.</Text><Frame name="Hidden" visible={false} w={40} h={40} bg="#ff0000" /></Frame>';
  const { service, target } = await fixture();
  const created = await service.create(target, { type: 'design', title: 'Card', content: source, source: agent });
  const file = await service.export(target, created.id, 'tokens');
  assert.equal(file.mediaType, 'application/json');
  assert.match(file.fileName, /^card-v1-.*\.json$/);
  const text = Buffer.from(file.data, 'base64').toString('utf8');
  const document = JSON.parse(text);
  assert.ok(document.color['surface-ffffff'], 'the card fill is exported');
  assert.ok(document.color['text-111111'] && document.color['text-666666'], 'both text colors are exported');
  assert.equal(document.color['surface-ff0000'], undefined, 'a hidden layer contributes no color');
  assert.deepEqual(Object.keys(document.type).filter((key) => key !== '$type'), ['inter-14-400', 'inter-24-700']);
  assert.equal(document.space['gap-8'].$value.unit, 'px');
  assert.equal(document.space['padding-24'].$value.value, 24);
  const bundle = readDesignTokens([{ path: 'tokens.json', text }]);
  assert.deepEqual(bundle.issues, []);
  assert.equal(bundle.composites.length, 2, 'the two text styles read back as typography tokens');
});

test('FEAT-017 AC-004: tokens export only a whole mockup, never a document or one layer', async () => {
  const { service, target } = await fixture();
  const design = await service.create(target, { type: 'design', title: 'Card', content: DESIGN, source: agent });
  const doc = await service.create(target, { type: 'doc', title: 'Doc', content: '# x', source: agent });
  await assert.rejects(service.export(target, doc.id, 'tokens'), (error) => error.code === 'artifact/unsupported-format');
  await assert.rejects(service.export(target, design.id, 'tokens', undefined, undefined, '0'), (error) => error.code === 'artifact/bad-request');
});

test('FEAT-016 AC-009: fig import skips an oversized image and warns it is missing', async () => {
  const { SceneGraph } = await import('@open-pencil/scene-graph');
  const { designJSXRenderer } = await import('@open-pencil/core/design-jsx');
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig');
  const graph = new SceneGraph();
  const oversized = Buffer.alloc(6 * 1024 * 1024, 1);
  const hash = createHash('sha1').update(oversized).digest('hex');
  graph.images.set(hash, oversized);
  await designJSXRenderer(async () => null).renderJSX(graph, imageSource(hash));
  const file = path.join(base, 'oversized.fig');
  await fs.writeFile(file, await exportFigFile(graph));
  const { service, target } = await fixture();
  const imported = await service.importDesign(target, { path: file, source: agent });
  const result = await service.read(target, imported.id);
  assert.ok(result.content.includes(hash));
  assert.ok(result.designInfo.warnings.includes('Skipped 1 image(s) over the 5 MiB per-image or 20 MiB total limit.'));
  assert.ok(result.designInfo.warnings.includes('Image asset ' + hash + ' is not stored; add it with artifact_asset'));
});

test('FEAT-016 AC-010: named image assets render when their name differs from SHA-1', async () => {
  const { service, target, design } = await assetFixture();
  const name = 'c'.repeat(40);
  const root = await service.root(target, design.id);
  await service.store.addAsset(root, design.id, ASSET_PNG, name);
  await service.update(target, design.id, { baseVersion: 1, content: imageSource(name), source: editor });
  const read = await service.read(target, design.id);
  assert.ok(!read.designInfo.warnings.some((warning) => warning.includes('Image asset')));
  assert.equal((await service.readAsset(target, design.id, name)).bytes, ASSET_PNG.toString('base64'));
  const svg = await service.export(target, design.id, 'svg');
  assert.ok(Buffer.from(svg.data, 'base64').toString().includes('data:image/png'));
});

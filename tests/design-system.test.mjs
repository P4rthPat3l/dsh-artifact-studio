import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { COLOR_ROLES, DEFAULT_TOKENS, tokensToCss, tokenVariables } from '../dist/contract.js';
import { mergeTokens } from '../dist/host/lib/design-system.js';
import { resolveSystem, saveSystem, listSystems } from '../dist/host/lib/design-catalog.js';

const originalRoles = ['primary', 'accent', 'surface', 'text', 'muted'];
const addedRoles = COLOR_ROLES.filter((role) => !originalRoles.includes(role));
const cssName = (role) => '--artifact-color-' + role.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());

async function withScopes(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-tokens-'));
  const library = { scope: 'library', root: path.join(root, 'library') };
  const workspace = { scope: 'workspace', root: path.join(root, 'workspace'), workspaceId: 'test' };
  await fs.mkdir(library.root);
  await fs.mkdir(workspace.root);
  try { await run({ library, workspace }); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('DS-AC-001: semantic colors survive both CSS emitters and scoped save/read', async () => {
  assert.equal(COLOR_ROLES.length, 15);
  const css = tokensToCss(DEFAULT_TOKENS);
  assert.doesNotMatch(css, /undefined/);
  for (const dark of [false, true]) {
    const colors = dark ? DEFAULT_TOKENS.colorsDark : DEFAULT_TOKENS.colors;
    const vars = tokenVariables(DEFAULT_TOKENS, dark);
    for (const role of COLOR_ROLES) {
      assert.equal(vars[cssName(role)], colors[role]);
      assert.ok(css.includes(cssName(role) + ': ' + colors[role] + ';'));
    }
  }
  await withScopes(async ({ library, workspace }) => {
    const colors = Object.fromEntries(addedRoles.map((role) => [role, '#123456']));
    const colorsDark = Object.fromEntries(addedRoles.map((role) => [role, '#abcdef']));
    await saveSystem(workspace, DEFAULT_TOKENS, { colors, colorsDark }, { createNew: true, expectedRevision: 0, makeDefault: true });
    const read = await resolveSystem(workspace, library);
    assert.equal(read.source, 'workspace');
    for (const role of addedRoles) {
      assert.equal(read.tokens.colors[role], '#123456');
      assert.equal(read.tokens.colorsDark[role], '#abcdef');
    }
  });
});

test('DS-AC-002: old singleton files do not take part in catalog selection', async () => {
  await withScopes(async ({ library, workspace }) => {
    const file = path.join(library.root, 'design-system.json');
    const bytes = JSON.stringify({ name: 'Old brand' });
    await fs.writeFile(file, bytes);
    assert.equal((await resolveSystem(workspace, library)).source, 'default');
    assert.equal(await fs.readFile(file, 'utf8'), bytes);
  });
});

test('DS-AC-003: new roles reject unsafe CSS atomically and partial updates preserve explicit roles', async () => {
  const base = mergeTokens(DEFAULT_TOKENS, { colors: { action: '#112233', background: '#ffffff' } });
  assert.equal(mergeTokens(base, { colors: { primary: '#223344' } }).colors.action, '#112233');
  await withScopes(async ({ workspace }) => {
    const saved = await saveSystem(workspace, DEFAULT_TOKENS, base, { createNew: true, expectedRevision: 0 });
    const file = path.join(workspace.root, 'design-systems', saved.system.id, '1.json');
    const bytes = await fs.readFile(file, 'utf8');
    for (const set of ['colors', 'colorsDark']) {
      for (const role of addedRoles) {
        await assert.rejects(saveSystem(workspace, DEFAULT_TOKENS, { [set]: { [role]: 'red;}</style>' } }, { systemId: saved.system.id, expectedRevision: 1 }),
          (error) => error.code === 'artifact/invalid-tokens');
        assert.equal(await fs.readFile(file, 'utf8'), bytes);
        assert.equal((await listSystems(workspace)).revision, 1);
      }
    }
  });
});

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
    .map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('DS-AC-004: built-in text, action, status, focus and control pairs meet contrast thresholds', () => {
  for (const set of ['colors', 'colorsDark']) {
    const colors = DEFAULT_TOKENS[set];
    for (const ground of ['background', 'surface', 'raised']) {
      for (const ink of ['text', 'muted', 'primary', 'success', 'warning', 'danger']) {
        const ratio = contrast(colors[ink], colors[ground]);
        assert.ok(ratio >= 4.5, set + ' ' + ink + '/' + ground + ': ' + ratio);
      }
      for (const ink of ['focus', 'control']) {
        const ratio = contrast(colors[ink], colors[ground]);
        assert.ok(ratio >= 3, set + ' ' + ink + '/' + ground + ': ' + ratio);
      }
    }
    assert.ok(contrast(colors.actionText, colors.action) >= 4.5, set + ' action text');
  }
});

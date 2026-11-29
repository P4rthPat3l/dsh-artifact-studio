import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_ROLES, DEFAULT_TOKENS, tokensToCss, tokenVariables } from '../dist/contract.js';

const cssName = (role) => '--artifact-color-' + role.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());

test('DS-AC-001: semantic colors survive both CSS emitters', () => {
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

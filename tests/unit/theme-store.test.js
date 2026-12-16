import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ThemeStore } from '../../src/themes/theme-store.js';
import { presets, resolveAppearance } from '../../src/themes/theme-options.js';

test('saving a variation of a custom theme flattens its recipe and preserves the original', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nusmv-themes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ThemeStore(path.join(dir, '.themes.json'));
  assert.equal(store.read().selected, 'Mojave Amber');
  assert.equal(store.read().nonchalance, false);
  assert.throws(() => store.change('nonchalance', 'true'), /Invalid nonchalance/);
  store.change('nonchalance', true);
  store.change('override', { key: 'background', setting: 'dots' });
  store.change('save', 'First');
  store.change('override', { key: 'glow', setting: false });
  store.change('save', 'Second');
  assert.equal(resolveAppearance(store.change('select', 'First')).glow, true);
  const second = resolveAppearance(store.change('select', 'Second'));
  assert.equal(second.background, 'dots');
  assert.equal(second.glow, false);
  assert.equal(store.read().nonchalance, true);
  const before = readFileSync(store.file, 'utf8');
  assert.throws(() => store.change('save', 'first'), /exists/);
  assert.throws(() => store.change('override', { key: 'background', setting: ['dots'] }), /Invalid/);
  assert.equal(readFileSync(store.file, 'utf8'), before);
  writeFileSync(store.file, 'unfinished');
  assert.throws(() => store.change('select', 'Classic'), /Could not read/);
  assert.equal(readFileSync(store.file, 'utf8'), 'unfinished');
});

test('existing Classic selections and custom themes still resolve after the display rename', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nusmv-themes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ThemeStore(path.join(dir, '.themes.json'));
  writeFileSync(store.file, JSON.stringify({
    version: 1, selected: 'Classic', mode: 'dark', overrides: {},
    custom: [{ name: 'Notebook', base: 'Classic', overrides: { background: 'grid' } }],
  }));
  assert.equal(store.read().nonchalance, false);
  assert.equal(resolveAppearance(store.read()).label, 'Vibecoded-core');
  const custom = resolveAppearance(store.change('select', 'Notebook'));
  assert.equal(custom.label, 'Vibecoded-core');
  assert.equal(custom.background, 'grid');
  assert.throws(() => store.change('save', 'vibecoded-core'), /already exists/);
});

test('existing capitalization preferences survive the switch to nonchalance', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nusmv-themes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ThemeStore(path.join(dir, '.themes.json'));
  for (const uncMode of [true, false]) {
    writeFileSync(store.file, JSON.stringify({
      version: 1, selected: 'Classic', mode: 'dark', overrides: {}, custom: [], uncMode,
    }));
    assert.equal(store.read().nonchalance, !uncMode);
    store.change('mode', 'light');
    const saved = JSON.parse(readFileSync(store.file, 'utf8'));
    assert.equal(saved.nonchalance, !uncMode);
    assert.equal(Object.hasOwn(saved, 'uncMode'), false);
  }
});

test('each theme mode has sixteen distinct slots and legible token colors on both editor backgrounds', () => {
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const value = parseInt(pair, 16) / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  const palettes = new Set();
  for (const preset of presets) {
    for (const mode of ['light', 'dark']) {
      const colors = preset[mode].base16;
      const slots = Array.from({ length: 16 }, (_, i) => 'base' + i.toString(16).padStart(2, '0').toUpperCase());
      assert.deepEqual(Object.keys(colors), slots);
      assert.equal(new Set(Object.values(colors)).size, 16);
      const accents = slots.slice(8);
      const signature = accents.map(slot => colors[slot]).join(',');
      assert.ok(!palettes.has(signature), preset.name + ' repeats another syntax palette');
      palettes.add(signature);
      for (const slot of ['base03', 'base04', 'base05', ...accents]) {
        for (const background of [colors.base00, colors.base01]) {
          const a = luminance(colors[slot]), b = luminance(background);
          const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
          assert.ok(contrast >= 4.5, preset.name + ' ' + mode + ' ' + slot + ' contrast ' + contrast);
        }
      }
    }
  }
});

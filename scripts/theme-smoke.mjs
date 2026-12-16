import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchStudio } from './launch-test.mjs';
import { buttonStyles, presets } from '../theme-options.mjs';

const home = await mkdtemp(path.join(tmpdir(), 'nusmv-appearance-'));
const binary = process.argv[2];
const model = path.join(home, 'SignalSwitch.smv');
const dotfile = path.join(home, '.nusmv-studio-themes.json');
let app, page;
const errors = [];

async function launch() {
  app = await launchStudio({ home, binary, files: [model] });
  page = await app.firstWindow();
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (msg.text().startsWith('Could not update the application icon.')) errors.push(msg.text());
  });
  await page.locator('.graph-dot').first().waitFor();
  await page.getByRole('button', { name: /^settings$/i }).click();
}
async function select(id, value, attr) {
  if (id === 'preset') await page.locator('#theme-preset').selectOption(value);
  else if (id === 'glow') await page.locator('#theme-glow').setChecked(value === 'true');
  else await page.locator('#theme-' + id + ' label').filter({has: page.locator('input[value="' + value + '"]')}).click();
  await page.waitForFunction(([key, val]) => document.documentElement.dataset[key] === val, [attr, value]);
}
// Monaco can merge adjacent tokens into one DOM span. Read the rendered
// glyph's color by column after each settings change and after a restart.
async function verifyEditorPalette(preset, mode) {
  const c = preset[mode].base16;
  const samples = [
    ['MODULE', c.base0E], ['Beacon', c.base0C, 'bold'], ['enable', c.base08, 'italic'],
    ['beam', c.base0D], ['shining', c.base0A, 'bold'], ['dull', c.base0B],
    ['reachable', c.base0F, 'bold'], ['FALSE', c.base09], ['17', c.base09],
    ['-- sample', c.base03, 'italic'],
    ['enable', c.base08, 'italic', 'DEFINE shining'], ['beam', c.base0D, '', 'DEFINE shining'],
    ['lit', c.base0B, '', 'DEFINE shining'], ['unit', c.base0D, '', 'CTLSPEC'],
    ['shining', c.base0A, '', 'CTLSPEC'],
  ].map(([word, hex, style, prefix = '']) => ({
    word, prefix, color: 'rgb(' + hex.slice(1).match(/../g).map(byte => parseInt(byte, 16)).join(', ') + ')', style,
  }));
  try {
    await page.waitForFunction(samples => {
      const lines = [...document.querySelectorAll('#editor .view-line')];
      return samples.every(({ word, prefix, color, style }) => {
        const line = lines.find(row => {
          const text = row.textContent.replaceAll('\u00a0', ' ');
          return text.startsWith(prefix) && text.includes(word);
        });
        if (!line) return false;
        let column = line.textContent.replaceAll('\u00a0', ' ').indexOf(word);
        for (const span of line.querySelectorAll('span[class*="mtk"]')) {
          if (column < span.textContent.length) {
            const rendered = getComputedStyle(span);
            return rendered.color === color && (style !== 'bold' || Number(rendered.fontWeight) >= 600) &&
              (style !== 'italic' || rendered.fontStyle === 'italic');
          }
          column -= span.textContent.length;
        }
        return false;
      });
    }, samples, { timeout: 5000 });
  } catch (cause) {
    throw new Error('Incorrect editor colors or styles in ' + preset.name + ' (' + mode + ')', { cause });
  }
}
try {
  await writeFile(model, [
    'MODULE Beacon(enable)',
    'VAR beam : {dull, lit};',
    'DEFINE shining := enable & beam = lit;',
    'MODULE main',
    'VAR flag : boolean; unit : Beacon(flag);',
    'ASSIGN init(flag) := FALSE; next(flag) := !flag;',
    'CTLSPEC NAME reachable := EF unit.shining',
    'DEFINE limit := 17; -- sample',
  ].join('\n'));
  await launch();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const [width, height] of [[850, 600], [1440, 920]]) {
    await app.evaluate(({BrowserWindow}, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await page.waitForFunction(w => innerWidth === w, width);
    const geometry = await page.locator('#settings-dialog').evaluate(dialog => {
      const rect = selector => dialog.querySelector(selector).getBoundingClientRect();
      const name = dialog.querySelector('#theme-name');
      const style = getComputedStyle(name);
      const ink = document.createElement('canvas').getContext('2d');
      ink.font = getComputedStyle(name, '::placeholder').font;
      const available = name.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return {
        placeholderFits: ink.measureText(name.placeholder).width <= available,
        dialogWidth: dialog.clientWidth, overflow: dialog.scrollWidth > dialog.clientWidth,
        glowWidth: rect('.glow-setting').width, nameWidth: rect('#theme-name').width,
        accentGap: rect('#theme-accent').left - rect('.accent-setting label').right,
        accentAligned: Math.abs(rect('#theme-accent-reset').right - rect('#theme-reset').right) < 1,
        engineWidth: rect('#engine-card').width,
        secondColumn: rect('#app-heading').left > rect('#engine-heading').right,
        lowerRows: Math.abs(rect('#app-heading').top - rect('#editing-heading').top) < 2 ? 1 : 2,
        height: dialog.scrollHeight, viewport: dialog.clientHeight,
      };
    });
    assert.ok(!geometry.overflow && geometry.glowWidth < 140 && geometry.nameWidth < 240);
    assert.ok(geometry.placeholderFits, 'The full custom name placeholder fits at width ' + width);
    assert.ok(geometry.accentAligned && geometry.accentGap < 20);
    assert.ok(geometry.secondColumn && geometry.engineWidth < geometry.dialogWidth / 2);
    if (width === 1440) assert.ok(geometry.lowerRows === 1 && geometry.height === geometry.viewport);
    console.log('Settings at ' + width + ' × ' + height, geometry);
  }
  assert.deepEqual((await page.locator('#theme-preset optgroup').first().locator('option').allTextContents()).slice(0, 5),
    ['Mojave Amber', 'Vault Green', 'Quantum Cyan', 'Sierra Mist', 'Vibecoded-core']);
  assert.equal(await page.locator('#theme-preset').inputValue(), 'Mojave Amber');
  for (const [group, name] of [['Color mode', 'System'], ['Graph background', 'Scan lines'], ['Button style', 'Outlined']]) {
    const choices = page.getByRole('group', {name: group, exact: true});
    assert.equal(await choices.getByRole('radio', {checked: true}).count(), 1);
    assert.ok(await choices.getByRole('radio', {name, exact: true}).isChecked());
  }
  assert.equal(await page.locator('#engine-card .icon').count(), 0);
  assert.equal(await page.locator('#theme-background .pattern[data-background="contours"]').evaluate(el => getComputedStyle(el,'::before').maskImage.includes('contours')), true);
  assert.equal(await page.locator('html').getAttribute('data-background'), 'scanlines');
  // Observe the image delivered to Electron, including the macOS optical inset.
  await app.evaluate(({ app, BrowserWindow }) => {
    const target = process.platform === 'darwin' ? app.dock : BrowserWindow.getAllWindows()[0];
    const setIcon = target.setIcon.bind(target);
    target.setIcon = image => {
      const bitmap = image.toBitmap();
      const y = 256;
      let x = 0;
      while (x < 512 && bitmap[(y * 512 + x) * 4 + 3] === 0) x++;
      globalThis.lastThemeIcon = { inset: x, png: image.toPNG().toString('base64') };
      setIcon(image);
    };
  });
  const nativeIcons = new Set();
  async function checkIconChange(change) {
    await app.evaluate(() => { globalThis.lastThemeIcon = null; });
    await change();
    const deadline = Date.now() + 5000;
    let icon;
    while (!icon && Date.now() < deadline) {
      icon = await app.evaluate(() => globalThis.lastThemeIcon);
      if (!icon) await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.ok(icon, 'Electron received the themed icon');
    assert.equal(icon.inset, process.platform === 'darwin' ? 50 : 0);
    assert.ok(!nativeIcons.has(icon.png), 'The setting changed the icon pixels');
    nativeIcons.add(icon.png);
  }
  for (const background of ['plain', 'dots', 'grid', 'drafting', 'contours', 'ruled', 'scanlines'])
    await checkIconChange(() => select('background', background, 'background'));
  await checkIconChange(() => select('glow', 'false', 'glow'));
  await select('glow', 'true', 'glow');
  const reset = page.locator('#theme-reset');
  const appearanceBounds = () => reset.evaluate(button => {
    const group = button.closest('section');
    return [button.offsetTop, group.offsetHeight, group.nextElementSibling.offsetTop];
  });
  assert.ok(await reset.isVisible() && await reset.isDisabled());
  const presetBounds = await appearanceBounds();
  await select('background', 'plain', 'background');
  assert.ok(await reset.isEnabled());
  assert.deepEqual(await appearanceBounds(), presetBounds);
  await reset.click();
  await page.waitForFunction(() => document.querySelector('#theme-reset .icon')?.getAnimations({subtree:true}).length > 0);
  await page.waitForFunction(() => document.querySelector('#theme-reset').disabled);
  assert.deepEqual(await appearanceBounds(), presetBounds);
  await select('preset', 'Mojave Amber', 'theme');
  assert.equal(await page.locator('.node-bloom').first().evaluate(el => getComputedStyle(el).display), 'block');
  assert.equal(await page.locator('html').getAttribute('data-background'), 'scanlines');
  const fonts = () => page.evaluate(() => [getComputedStyle(document.body).fontFamily, getComputedStyle(document.querySelector('.view-lines')).fontFamily]);
  const originalFonts = await fonts();
  const glyphColors = [];
  for (const mode of ['dark', 'light']) {
    await select('mode', mode, 'mode');
    for (const preset of presets) {
      const { name } = preset;
      await select('preset', name, 'theme');
      assert.equal(await page.locator('html').getAttribute('data-mode'), mode);
      assert.deepEqual(await fonts(), originalFonts);
      if (name === 'Mojave Amber') {
        const glyph = page.locator('.workspace-art');
        assert.equal(await glyph.locator('rect, image').count(), 0);
        assert.equal(await glyph.locator('circle').count(), 3);
        glyphColors.push(await glyph.locator('path').evaluate(path => getComputedStyle(path).stroke));
      }
      await verifyEditorPalette(preset, mode);
      const colors = await page.evaluate(() => [
        getComputedStyle(document.querySelector('#editor .monaco-editor-background')).backgroundColor,
        getComputedStyle(document.body).backgroundColor,
      ]);
      assert.equal(colors[0], colors[1], name + ' editor canvas');
    }
  }
  assert.equal(new Set(glyphColors).size, 2, 'the workspace glyph changes ink with the color mode');
  await select('preset', 'Quantum Cyan', 'theme');
  await select('background', 'contours', 'background');
  assert.ok(await page.locator('#graph-stage').evaluate(el => getComputedStyle(el, '::before').maskImage.includes('contours')));
  for (const style of Object.keys(buttonStyles)) {
    await select('buttons', style, 'buttons');
    const surfaces = await page.locator('#settings-dialog').evaluate(dialog =>
      [...dialog.querySelectorAll('button, .theme-choice, #theme-preset, #theme-accent')].map(el => ({
        radius: getComputedStyle(el).borderTopLeftRadius,
        joined: !!el.closest('#theme-mode') && !!el.previousElementSibling,
        shadow: getComputedStyle(el).boxShadow,
      })));
    if (style !== 'classic') {
      const radius = await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--button-radius').trim());
      assert.ok(surfaces.every(surface => surface.radius === (surface.joined ? '0px' : radius)), style);
    }
    const shadowed = ['raised', 'inset', 'outline', 'print'].includes(style);
    assert.ok(surfaces.every(surface => (surface.shadow !== 'none') === shadowed), style);
    if (style === 'print') {
      for (const control of ['#toggle-explorer', '#refresh-projects', '#engine-chip']) {
        const shadow = await page.locator(control).evaluate(el => getComputedStyle(el).boxShadow);
        assert.match(shadow, /0px 0px 0px 1px inset/, control + ' has a full perimeter');
        assert.match(shadow, /2px 2px 0px 0px/, control + ' keeps its offset shadow');
      }
    }
  }
  await select('buttons', 'raised', 'buttons');
  await select('glow', 'false', 'glow');
  await page.locator('#theme-accent').fill('#d66287');
  await page.locator('#theme-name').fill('Evening shift');
  await page.getByRole('button', { name: 'Save as theme' }).click();
  await page.waitForFunction(() => document.querySelector('#theme-preset').value === 'Evening shift');
  assert.equal(JSON.parse(await readFile(dotfile)).custom[0].overrides.accent, '#d66287');
  await select('preset', 'Classic', 'theme');
  assert.equal(await page.locator('html').getAttribute('data-background'), 'dots');
  await page.locator('#theme-preset').selectOption('Evening shift');
  await page.waitForFunction(() => document.documentElement.dataset.background === 'contours');
  const nonchalance = () => page.getByRole('switch', { name: /^nonchalance$/i });
  assert.equal(await nonchalance().evaluate(el => el.labels[0].textContent), 'Nonchalance');
  assert.equal(await nonchalance().isChecked(), false);
  await nonchalance().check();
  await page.locator('html[data-lowercase]').waitFor();
  async function checkLowercase() {
    assert.equal(await nonchalance().evaluate(el => el.labels[0].textContent), 'nonchalance');
    assert.equal(await page.locator('#settings-title').textContent(), 'settings');
    assert.equal(await page.locator('#theme-name').getAttribute('placeholder'), 'custom name');
    assert.equal(await page.locator('#theme-preset option:checked').textContent(), 'Evening shift');
    assert.equal(await page.locator('#theme-preset option').first().textContent(), 'mojave amber');
    assert.equal(await page.locator('#tab-properties').evaluate(el => el.innerText.trim()), 'properties');
    assert.equal(await page.locator('#zoom-fit').getAttribute('title'), 'fit to view');
    assert.equal(await page.locator('.tab-filename').textContent(), 'SignalSwitch.smv');
    assert.equal(await page.locator('.close-document').getAttribute('aria-label'), 'close SignalSwitch.smv');
    assert.equal(await page.locator('#engine-path').textContent(), await page.locator('#engine-path').getAttribute('title'));
    assert.ok(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.some(item => item.label === 'file')));
    assert.ok(await page.locator('#editor .view-line').first().textContent().then(line => line.includes('MODULE')));
  }
  await checkLowercase();
  assert.equal(JSON.parse(await readFile(dotfile)).nonchalance, true);
  await app.close();
  app = null;
  await launch();
  await checkLowercase();
  assert.equal(await nonchalance().isChecked(), true);
  await nonchalance().uncheck();
  await page.locator('html:not([data-lowercase])').waitFor();
  assert.equal(await page.locator('#settings-title').textContent(), 'Settings');
  assert.equal(await page.locator('#theme-preset option').first().textContent(), 'Mojave Amber');
  assert.equal(await page.locator('#theme-preset').inputValue(), 'Evening shift');
  assert.equal(await page.locator('html').getAttribute('data-buttons'), 'raised');
  const parent = presets.find(preset => preset.name === 'Quantum Cyan');
  await verifyEditorPalette(parent, 'light');
  await select('background', 'plain', 'background');
  await page.locator('#theme-reset').click();
  await page.waitForFunction(() => document.documentElement.dataset.background === 'contours');
  await page.getByRole('radio', { name: 'System', exact: true }).check({force:true});
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
  await verifyEditorPalette(parent, 'dark');
  const glyphInk = () => page.locator('.workspace-art path').evaluate(path => getComputedStyle(path).stroke);
  const darkInk = await glyphInk();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'light');
  assert.notEqual(await glyphInk(), darkInk, 'System mode updates the bare glyph when the OS appearance changes');
  assert.deepEqual(errors, []);
  console.log('Verified 15 presets in both modes, fonts, graph and button overrides, dotfile saving and restart.');
} finally {
  if (app) await app.close();
  await rm(home, { recursive: true, force: true });
}

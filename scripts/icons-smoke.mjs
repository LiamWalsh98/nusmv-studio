import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { iconNames, iconSet } from './icon-motion.mjs';
import { launchStudio } from './launch-test.mjs';
import { verifyRenderer } from './verify-renderer.mjs';

const binary = process.argv[2];
const home = await mkdtemp(path.join(tmpdir(), 'studio-icons-'));
let app;
try {
  app = await launchStudio({ home, binary, offline: true });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('html:not([data-starting]) .document-tab').first().waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  const root = await app.evaluate(({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible() || win.isFocused() || app.dock?.isVisible()) {
      throw Error('The test app must stay in the background.');
    }
    return app.getAppPath();
  });
  await verifyRenderer(path.join(root, 'dist/ui'), iconSet);
  if (binary) {
    for (const folder of ['ui/jiggicons', 'ui/assets/icons', 'node_modules/jiggicons']) {
      assert(!existsSync(path.join(root, folder)), 'Unbundled icons in ' + folder);
    }
  }

  // Exercise every control name, including those that only appear for rare
  // diagnostics. Decode the resting artwork and observe actual click motion.
  await page.evaluate(async ({ names, licensed }) => {
    const button = document.createElement('button');
    document.body.append(button);
    for (const name of names) {
      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.dataset.icon = name;
      button.replaceChildren(icon);
      const mask = getComputedStyle(icon).maskImage;
      if (!mask.startsWith('url("data:image/svg+xml,')) throw Error('Missing offline mask for ' + name);
      const image = new Image();
      image.src = mask.slice(5, -2);
      await image.decode();
      button.click();
      if (!icon.getAnimations({ subtree: true }).length) throw Error('No animation for ' + name);
      if (licensed && icon.querySelector('svg')?.dataset.jiggicon !== name) {
        throw Error('Wrong animated icon for ' + name);
      }
    }
    button.remove();
  }, { names: iconNames, licensed: iconSet === 'jiggicons' });

  const toggle = page.locator('#toggle-explorer');
  const glyph = toggle.locator('.icon');
  const resting = await glyph.evaluate(el => getComputedStyle(el).maskImage);
  await toggle.click();
  await page.waitForFunction(() => {
    const icon = document.querySelector('#toggle-explorer .icon');
    return !icon.querySelector('svg') && !icon.getAnimations({ subtree: true }).length;
  });
  assert.equal(await glyph.evaluate(el => getComputedStyle(el).maskImage), resting);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  assert.equal(await glyph.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.equal(await glyph.evaluate(el => getComputedStyle(el).maskImage), resting);
  assert.deepEqual(errors, []);
  console.log('Verified ' + iconNames.length + ' offline ' + iconSet + ' icons, motion and reduced motion.');
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true, maxRetries: 4 });
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchStudio } from './launch-test.mjs';

// Exercise the packaged macOS updater with a local feed, including a failed
// checksum. Leave native installation to signed release testing.
const binary = process.argv[2];
if (!binary || process.platform !== 'darwin') throw Error('Pass a packaged macOS Studio executable.');
const home = await mkdtemp(path.join(tmpdir(), 'nusmv-updates-'));
const payload = Buffer.alloc(16000, 'a');
const digest = createHash('sha512').update(payload).digest('base64');
let published = false, corrupt = true, hits = 0;
const server = createServer((req, res) => {
  if (req.url.startsWith('/latest-mac.yml')) {
    const manifest = 'version: 99.0.0\npath: studio-arm64.zip\nsha512: ' + digest +
      '\nfiles:\n  - url: studio-arm64.zip\n    sha512: ' + digest + '\n    size: ' + payload.length;
    setTimeout(() => {
      if (!published) res.writeHead(404);
      res.end(published ? manifest : '');
    }, 650);
  } else if (req.url.startsWith('/studio-arm64.zip')) {
    hits++;
    res.end(corrupt ? Buffer.alloc(payload.length, 'b') : payload);
  } else { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let app;
try {
  app = await launchStudio({ home, binary });
  const page = await app.firstWindow();
  await page.locator('.document-tab').first().waitFor();
  await app.evaluate(({app}, url) => {
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.mjs');
    const updater = load('electron-updater').autoUpdater;
    updater.setFeedURL({provider:'generic', url});
  }, 'http://127.0.0.1:' + server.address().port + '/');
  await page.getByRole('button', {name:'Settings',exact:true}).click();
  await page.locator('#settings-dialog').evaluate(async dialog => {
    await Promise.all(dialog.getAnimations().map(animation => animation.finished));
  });
  const positions = () => page.evaluate(() => ['settings-dialog', 'theme-preset', 'engine-check', 'app-check', 'app-note', 'vim-enabled'].map(id => {
    const {x, y, width, height} = document.getElementById(id).getBoundingClientRect();
    return [x, y, width, height];
  }));
  const initialPositions = await positions();
  await page.locator('#app-check').click();
  await page.waitForFunction(() => document.getElementById('app-check').disabled);
  assert.deepEqual(await positions(), initialPositions, 'first update check shifted controls');
  await page.waitForFunction(() => document.getElementById('app-note').textContent.includes('No public update'));
  assert.deepEqual(await positions(), initialPositions, 'update result shifted controls');
  published = true;
  await page.locator('#app-check').click();
  await page.waitForFunction(() => document.querySelector('#app-check .icon')?.getAnimations({subtree:true}).length > 0);
  await page.locator('#app-download').waitFor();
  assert.deepEqual(await positions(), initialPositions, 'download action shifted controls');
  assert.equal(hits, 0);
  await page.locator('#app-download').click();
  await page.waitForFunction(() => document.querySelector('#app-note').classList.contains('is-error'));
  assert.match(await page.locator('#app-note').textContent(), /sha512 checksum mismatch/i);
  assert.equal(hits, 1, 'The corrupt update must reach the downloader');
  assert.equal(await page.locator('#app-install').isVisible(), false);
  assert.deepEqual(await positions(), initialPositions, 'update error shifted controls');
  corrupt = false;
  await page.locator('#update-download').check();
  await page.locator('#app-install').waitFor();
  assert.equal(hits, 2);
  await page.locator('#update-install').check();
  await page.waitForFunction(async () => (await window.studio.updateStatus()).autoInstall);
  const prefs = JSON.parse(await readFile(path.join(home,'.nusmv-studio-themes.json')));
  assert.deepEqual(prefs.updates, {autoDownload:true, autoInstall:true});
  await page.locator('#update-install').uncheck();
  await page.getByRole('button', {name:'Close settings'}).click();
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.insertText('-- modified');
  await page.locator('.document-tab.is-dirty').waitFor();
  await page.getByRole('button', {name:'Settings',exact:true}).click();
  await page.locator('#app-install').click();
  await page.waitForFunction(() => document.querySelector('#app-note').textContent.includes('Save or close'));
  console.log('Verified the native download path, checksum rejection, automatic download, preference persistence, refresh animation and unsaved-tab protection.');
} finally {
  if (app) await app.evaluate(({app}) => app.exit(0)).catch(() => {});
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(home, {recursive:true, force:true, maxRetries:4});
}

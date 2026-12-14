import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

delete process.env.ELECTRON_RUN_AS_NODE;
const dir = await mkdtemp(path.join(tmpdir(), 'nusmv-studio-smoke-'));
const source =
  'MODULE main\nVAR lamp : {dark, lit};\nASSIGN init(lamp) := dark; next(lamp) := case lamp = dark : lit; TRUE : dark; esac;\nSPEC AG lamp = lit\n';
const input = path.join(dir, 'lamp.smv');
const output = path.join(dir, 'saved.smv');
await writeFile(input, source);
const executablePath = process.argv[2] || electron;
const args = ['--user-data-dir=' + dir, ...(process.argv[2] ? [] : ['.'])];
let app;
try {
  app = await _electron.launch({ executablePath, args, timeout: 30000, env: {...process.env, HOME: dir, USERPROFILE: dir} });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.monaco-editor');
  async function checkStatusPosition() {
    const source = await page.locator('#source-panel').boundingBox();
    const bar = await page.getByRole('group', {name: 'Editor status'}).boundingBox();
    assert(Math.abs(source.x - bar.x) <= 1 && Math.abs(source.width - bar.width) <= 1);
    const results = await page.locator('#results-panel').boundingBox();
    const above = results ?? source;
    assert(Math.abs(above.y + above.height - bar.y) <= 1, 'status touches the panel above');
    assert(Math.abs(bar.y + bar.height - await page.evaluate(() => innerHeight)) <= 1, 'status touches window bottom');
  }
  await checkStatusPosition();
  const resultsDivider = page.getByRole('separator', {name: 'Resize results'});
  await resultsDivider.press('ArrowUp');
  await checkStatusPosition();
  await resultsDivider.press('ArrowDown');
  await page.locator('#tab-output').click();
  await checkStatusPosition();
  await page.locator('#toggle-results').click();
  await page.locator('#results-panel').waitFor({state: 'hidden'});
  await checkStatusPosition();
  await page.locator('#toggle-results').click();
  await page.locator('#tab-properties').click();
  const explorerDivider = page.getByRole('separator', {name: 'Resize project explorer'});
  await explorerDivider.press('ArrowRight');
  await checkStatusPosition();
  await explorerDivider.press('ArrowLeft');
  await page.locator('#toggle-explorer').click();
  await checkStatusPosition();
  await page.locator('#toggle-explorer').click();
  await app.evaluate(
    ({ dialog }, { input, output }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [input],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: output,
      });
    },
    { input, output },
  );
  await page.getByRole('button', { name: 'Open model', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.graph-nodes')?.textContent.includes('lamp = lit'),
  );
  assert.equal(await page.locator('.graph-node').count(), 2);
  assert.equal(await page.locator('.graph-edge').count(), 2);
  const name = page.locator('.graph-variable[data-declaration="lamp"][role=link]');
  async function checkDeclaration(activate, line = 2, column = 9) {
    await page.locator('#editor .view-line').first().click();
    await activate();
    await page.waitForFunction(wanted => document.querySelector('#status-cursor').textContent === wanted,
      'Ln ' + line + ', Col ' + column);
    assert(await page.locator('#editor .monaco-editor.focused').count());
  }
  const firstName = name.first();
  await checkDeclaration(() => firstName.click());
  const lit = page.getByRole('link', {name: 'Go to declaration of lit for lamp', exact: true});
  await checkDeclaration(() => lit.click(), 2, 22);
  await checkDeclaration(async () => {
    await page.locator('.graph-node').first().focus();
    await page.keyboard.press('Tab');
    assert(await firstName.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
  });
  await app.evaluate(({ Menu }) => {
    const popup = Menu.prototype.popup;
    Menu.prototype.popup = function (options) {
      Menu.prototype.popup = popup;
      const declaration = this.items.find(item => item.label === 'Go to Declaration');
      if (!declaration) throw Error('Missing graph label declaration action');
      declaration.click();
      options.callback?.();
    };
  });
  await checkDeclaration(() => lit.click({button: 'right'}), 2, 22);
  assert.equal(await page.locator('.graph-canvas').getAttribute('data-mode'), 'overview');
  await page.locator('.graph-node').filter({has: lit}).locator('.graph-dot').click();
  await page.locator('.graph-canvas[data-mode=neighborhood]:not([data-moving])').waitFor();
  await checkDeclaration(() => page.locator('.graph-node[aria-pressed=true] .graph-variable[role=link]').click());
  await checkDeclaration(async () => {
    await page.locator('.graph-node[aria-pressed=true]').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert(await lit.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
  }, 2, 22);
  await checkDeclaration(() => lit.click(), 2, 22);
  assert.equal(await page.locator('.graph-canvas').getAttribute('data-mode'), 'neighborhood');
  await page.locator('#graph-overview').click();
  await page.locator('#tab-output').click();
  await page.locator('#toggle-results').click();
  assert(await page.locator('#results-panel').isHidden());
  await page.locator('#run').click();
  assert(await page.locator('#view-properties').isVisible());
  assert(await resultsDivider.isVisible());
  assert.equal(await page.locator('#toggle-results').getAttribute('aria-expanded'), 'true');
  await page.waitForFunction(() =>
    document.querySelector('#output').textContent.includes('is false'),
  );
  assert.match(await page.locator('#output').textContent(), /Counterexample/);
  const edited = source.replace('case lamp = dark : lit; TRUE : dark; esac;', 'lamp;');
  await page.locator('.view-line').first().click();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+a' : 'Control+a',
  );
  await page.keyboard.insertText(edited);
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.graph-node').length === 1 &&
      document
        .querySelector('.graph-node')
        .textContent.includes('lamp = dark'),
  );
  await page.getByRole('button', { name: 'Save as', exact: true }).click();
  let saved;
  for (let attempt = 0; attempt < 50 && !saved; attempt++) {
    saved = await readFile(output, 'utf8').catch(() => null);
    if (!saved) await new Promise((resolve) => setTimeout(resolve, 60));
  }
  assert.equal(saved.replaceAll('\r\n', '\n'), edited);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#settings-dialog').waitFor();
  const version = await page.evaluate(
    async () => (await window.studio.engine()).version,
  );
  assert.match(version, /\d+\.\d+/);
  console.log(
    'Packaged editor opened a model, drew both transitions, checked the property and saved the source. Engine ' +
      version,
  );
  assert.deepEqual(errors, []);
} finally {
  if (app) {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close();
  }
  await rm(dir, { recursive: true, force: true });
}

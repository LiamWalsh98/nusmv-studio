import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchStudio, waitForStudio, nativeTimeout } from './launch-test.mjs';
import { Workspace } from '../workspace.mjs';

const binary = process.argv[2];
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nusmv-explorer-')));
const profile = path.join(root, 'profile');
const first = path.join(root, 'First');
const second = path.join(root, 'Second');
const trash = path.join(root, 'TestTrash');
const models = path.join(first, 'models');
const counter = path.join(models, 'counter.smv');
const reserved = path.join(models, 'reserved.smv');
const archive = path.join(second, 'archive');
const original = 'MODULE main\nVAR count : 0..3;\n';
const edited = '-- unsaved edit\n' + original;
const trashCommand = process.platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash';
const errors = [];
let app, page;

async function launch() {
  app = await launchStudio({ home: root, binary });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await waitForStudio(page.locator('#document-tabs [aria-selected=true]'));
  await app.evaluate(({ Menu, dialog, shell }, { trash, first, second }) => {
    const fs = process.getBuiltinModule('fs/promises');
    const path = process.getBuiltinModule('path');
    Menu.prototype.popup = function(options) {
      const { label, menu } = globalThis.choice;
      menu.resolve(this.items.map(item => item.label));
      this.items.find(item => item.label === label && item.enabled)?.click();
      options.callback();
    };
    dialog.showOpenDialog = async (_win, options) => {
      const { folder, dialog } = globalThis.choice;
      dialog.resolve(options);
      return folder ? { canceled: false, filePaths: [folder] } : { canceled: true, filePaths: [] };
    };
    dialog.showMessageBox = async (_win, options) => {
      const { response, dialog } = globalThis.choice;
      dialog.resolve(options);
      return { response };
    };
    // Keep Trash operations inside the temporary test directory.
    globalThis.trashCalls = [];
    shell.trashItem = async file => {
      if (![first, second].some(root => file.startsWith(root + path.sep))) throw Error('Unexpected path');
      globalThis.trashCalls.push(file);
      if (globalThis.choice.fail) throw Error('Test Trash is unavailable');
      await fs.rename(file, path.join(trash, path.basename(file)));
    };
  }, { trash, first, second });
}

const entry = file => page.locator('#project-tree').getByTitle(file, { exact: true });
const input = () => page.locator('#project-tree').getByRole('textbox');
const saved = () => new Workspace(profile, root).state;
const trashCalls = () => app.evaluate(() => globalThis.trashCalls);

// Record callbacks before clicking. Start the response deadline only after
// Playwright finishes locating the entry and dispatching the click.
function responseFor(key) {
  return app.evaluate(async (_, {key, timeout}) => {
    const choice = globalThis.choice;
    const timer = setTimeout(() => choice[key].reject(Error('No ' + key + ' for ' + choice.label)), timeout);
    try { return await choice[key].promise; }
    finally { clearTimeout(timer); }
  }, {key, timeout: nativeTimeout});
}

async function choose(file, label, options = {}) {
  await app.evaluate((_, params) => {
    globalThis.choice = { ...params, menu: Promise.withResolvers(), dialog: Promise.withResolvers() };
  }, { label, ...options });
  await entry(file).click({ button: 'right' });
  const labels = await responseFor('menu');
  assert.ok(labels.includes(label), 'Missing menu item ' + label + ' in ' + labels.join(', '));
  return labels;
}

async function submit(name) {
  await input().fill(name);
  await input().press('Enter');
}

async function move(source, folder) {
  await choose(source, 'Move…', { folder });
  const dialog = await responseFor('dialog');
  assert.ok(dialog?.properties.includes('openDirectory'));
}

async function remove(source, response, fail = false) {
  await choose(source, trashCommand, { response, fail });
  const dialog = await responseFor('dialog');
  assert.deepEqual(dialog?.buttons, ['Cancel', trashCommand]);
}

try {
  const workspace = new Workspace(profile, root);
  await mkdir(models, { recursive: true });
  await mkdir(second);
  await mkdir(trash);
  await writeFile(counter, original);
  await writeFile(reserved, 'MODULE main\n');
  await workspace.setFolder(root);
  await workspace.add(first);
  await workspace.add(second);
  workspace.setOpenDocuments([counter, reserved], counter);
  await launch();

  const rootMenu = await choose(second, 'New Folder…');
  for (const label of ['Move…', 'Rename…', 'Duplicate', trashCommand]) assert.ok(!rootMenu.includes(label));
  assert.equal(await input().getAttribute('aria-label'), 'New folder name');
  await input().press('Escape');
  await input().waitFor({ state: 'hidden' });
  await entry(second).click();
  await choose(second, 'New Folder…');
  await submit('archive');
  await entry(archive).waitFor();
  assert.equal(await realpath(archive), archive);

  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.keyboard.insertText(edited);
  await page.locator('.document-tab.is-current.is-dirty').waitFor();
  const menu = await choose(counter, 'Rename…');
  for (const label of ['Move…', 'Duplicate', trashCommand]) assert.ok(menu.includes(label));
  assert.equal(await input().getAttribute('aria-label'), 'Rename counter.smv');
  assert.equal(await input().evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'counter');
  assert.ok(await input().evaluate(el => {
    const box = el.getBoundingClientRect();
    const panel = el.closest('#explorer').getBoundingClientRect();
    return document.activeElement === el && box.width > 0 && box.left >= panel.left && box.right <= panel.right;
  }));
  await submit('reserved.smv');
  await page.locator('#project-tree input[aria-invalid=true]').waitFor();
  assert.equal(await readFile(reserved, 'utf8'), 'MODULE main\n');
  await submit('timer.smv');
  await entry(path.join(models, 'timer.smv')).waitFor();
  await page.locator('.document-tab.is-current.is-dirty').getByText('timer.smv').waitFor();

  await choose(models, trashCommand, { response: 1 });
  await page.locator('.toast').filter({ hasText: /unsaved|save|edits/i }).waitFor();
  assert.deepEqual(await trashCalls(), []);
  await entry(models).press('F2');
  await submit('Source');
  const source = path.join(first, 'Source');
  await entry(source).waitFor();
  await move(source, null);
  assert.equal(await realpath(source), source);
  await move(source, archive);
  const destination = path.join(archive, 'Source');
  const timer = path.join(destination, 'timer.smv');
  await entry(timer).waitFor();
  assert.equal(saved().activeFile, timer);
  assert.deepEqual(saved().openFiles, [timer, path.join(destination, 'reserved.smv')]);
  await page.locator('[data-command=save]').first().click();
  await page.locator('.document-tab.is-current:not(.is-dirty)').waitFor();
  assert.equal((await readFile(timer, 'utf8')).replaceAll('\r\n', '\n'), edited);
  await assert.rejects(realpath(counter), { code: 'ENOENT' });

  const copy = path.join(destination, 'timer-copy.smv');
  await choose(timer, 'Duplicate');
  await entry(copy).waitFor();
  await choose(timer, 'Duplicate');
  await entry(path.join(destination, 'timer-copy-2.smv')).waitFor();
  await move(copy, first);
  const moved = path.join(first, 'timer-copy.smv');
  await entry(moved).waitFor();
  await remove(moved, 0);
  assert.deepEqual(await trashCalls(), []);
  await remove(moved, 1, true);
  await page.getByText('Test Trash is unavailable').waitFor();
  assert.equal((await readFile(moved, 'utf8')).replaceAll('\r\n', '\n'), edited);
  await remove(moved, 1);
  await entry(moved).waitFor({ state: 'detached' });
  assert.equal((await readFile(path.join(trash, 'timer-copy.smv'), 'utf8')).replaceAll('\r\n', '\n'), edited);

  await choose(destination, 'Duplicate');
  const folderCopy = path.join(archive, 'Source-copy');
  await entry(folderCopy).waitFor();
  assert.equal((await readFile(path.join(folderCopy, 'timer.smv'), 'utf8')).replaceAll('\r\n', '\n'), edited);
  await app.close();
  app = null;
  await launch();
  await entry(timer).waitFor();
  await page.locator('.document-tab.is-current').getByText('timer.smv').waitFor();
  await remove(destination, 1);
  await entry(destination).waitFor({ state: 'detached' });
  assert.deepEqual(await trashCalls(), [destination]);
  assert.deepEqual(saved().openFiles, []);
  assert.equal(saved().activeFile, null);
  await page.locator('.document-tab.is-current').getByText('Untitled').waitFor();
  assert.equal((await readFile(path.join(trash, 'Source', 'timer.smv'), 'utf8')).replaceAll('\r\n', '\n'), edited);
  assert.deepEqual(errors, []);
  console.log('Verified explorer menus, inline name editing, moves, duplicates, protected Trash, edits and restored tabs.');
} finally {
  if (app) {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
  }
  await rm(root, { recursive: true, force: true });
}

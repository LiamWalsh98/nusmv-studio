import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

delete process.env.ELECTRON_RUN_AS_NODE;
const [binary, ...largeModels] = process.argv.slice(2);
const tmp = await realpath(
  await mkdtemp(path.join(os.tmpdir(), 'nusmv-reopen-')),
);
const profile = path.join(tmp, 'profile');
const first = path.join(tmp, 'First');
const second = path.join(tmp, 'Second');
const workspaceFolder = path.join(tmp, 'Workspace');
const models = path.join(first, 'models');
const model = path.join(models, 'counter.smv');
const fileText = 'MODULE main\nVAR count : 0..3;\n';
let app;
async function start() {
  app = await _electron.launch({
    executablePath: binary || electron,
    env: {...process.env, HOME: tmp, USERPROFILE: tmp},
    args: ['--user-data-dir=' + profile, ...(binary ? [] : ['.'])],
  });
  const page = await app.firstWindow();
  await page.locator('.view-line').first().waitFor();
  return page;
}
async function pick(file) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, file);
}
try {
  await mkdir(models, { recursive: true });
  await mkdir(second);
  await writeFile(model, fileText);
  let page = await start();
  const setup = page.locator('#workspace-setup');
  await setup.waitFor();
  const workspaceTools = page.getByRole('group', { name: 'Workspace', exact: true });
  const toggle = workspaceTools.getByRole('button', { name: 'Toggle project explorer' });
  const sidebar = page.locator('#explorer');
  const toolbarBounds = await workspaceTools.boundingBox();
  const sidebarBounds = await sidebar.boundingBox();
  assert.ok(Math.abs(toolbarBounds.x + toolbarBounds.width - sidebarBounds.x - sidebarBounds.width) < 1);
  await toggle.click();
  assert.equal(await sidebar.isVisible(), false);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.press('Enter');
  await sidebar.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const divider = page.getByRole('separator', {name:'Resize project explorer'});
  // Choose a preference wider than the sidebar can be in the 850px window below.
  const preferred = 320;
  const initialWidth = Math.round((await sidebar.boundingBox()).width);
  const dragDistance = preferred + 24 - initialWidth;
  const grip = await divider.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 50);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + dragDistance, grip.y + 50, {steps: 5});
  await page.mouse.up();
  assert.equal(Math.round((await sidebar.boundingBox()).width), preferred + 24);
  await divider.press('ArrowLeft');
  assert.equal(Math.round((await sidebar.boundingBox()).width), preferred);
  assert.equal(Math.round((await workspaceTools.boundingBox()).width), preferred);
  await toggle.click();
  assert.equal(await divider.isVisible(), false);
  await toggle.click();
  assert.equal(Math.round((await sidebar.boundingBox()).width), preferred);

  async function welcomeTop() {
    const panel = await setup.boundingBox();
    const welcome = await setup.locator('.workspace-welcome').boundingBox();
    return Math.round(welcome.y - panel.y);
  }
  const top = await welcomeTop();
  assert.ok(top >= 12 && top <= 32);
  const originalSize = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].getSize());
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(850,600));
  await page.waitForFunction(width => document.getElementById('explorer').offsetWidth < width, preferred);
  assert.ok(await page.locator('#editor').evaluate(el => el.offsetWidth >= 320));
  assert.equal(await welcomeTop(), top);
  await app.evaluate(({BrowserWindow}, size) => BrowserWindow.getAllWindows()[0].setSize(...size), originalSize);
  await page.waitForFunction(width => document.getElementById('explorer').offsetWidth === width, preferred);

  assert.equal(await setup.getByRole('button').count(), 2);
  assert.ok(await setup.locator('.workspace-art').isVisible());
  const createWorkspace = setup.getByRole('button', {name:'Create a new workspace'});
  const openWorkspace = setup.getByRole('button', {name:'Open existing workspace'});
  await app.evaluate(({dialog}) => {
    dialog.showSaveDialog = async (_win, options) => {
      globalThis.newWorkspaceDefault = options.defaultPath;
      return {canceled:true};
    };
    dialog.showOpenDialog = async () => ({canceled:true, filePaths:[]});
  });
  await createWorkspace.click();
  assert.ok((await app.evaluate(() => globalThis.newWorkspaceDefault)).endsWith(path.join('Projects','NuSMV')));
  await openWorkspace.click();
  assert.equal(await setup.isVisible(), true);
  await app.evaluate(({dialog}, folder) => { dialog.showSaveDialog = async () => ({canceled:false, filePath: folder}); }, workspaceFolder);
  await createWorkspace.click();
  const createProject = setup.getByRole('button', {name:'Create a project', exact:true});
  const addFolder = setup.getByRole('button', {name:'Add existing folder', exact:true});
  await createProject.waitFor();
  assert.ok(await addFolder.isVisible());
  assert.equal(await welcomeTop(), top);
  assert.equal(await realpath(workspaceFolder), workspaceFolder);
  async function viewShortcut(accelerator) {
    await app.evaluate(({Menu}, accelerator) => {
      const view = Menu.getApplicationMenu().items.find(item => item.label === 'View');
      view.submenu.items.find(item => item.accelerator === accelerator).click();
    }, accelerator);
  }
  await viewShortcut('CmdOrCtrl+B');
  await sidebar.waitFor({state:'hidden'});
  await viewShortcut('CmdOrCtrl+B');
  await sidebar.waitFor();
  await viewShortcut('CmdOrCtrl+Shift+J');
  await page.locator('#results-panel').waitFor({state:'hidden'});
  assert.equal(await page.locator('#split-results').isVisible(), false);
  await page.locator('#toggle-results').click();
  await page.locator('#results-panel').waitFor();

  // Inspect the actual Electron menu template and exercise its action through
  // the right-click handlers without operating a host OS menu in the test.
  await app.evaluate(({Menu}) => {
    Menu.prototype.popup = function(options) {
      globalThis.popupLabels = this.items.map(item => item.label);
      this.items.find(item => item.label === globalThis.choosePopup)?.click();
      options.callback();
    };
  });
  async function menuOn(target, choice, label) {
    await app.evaluate((_, choice) => { globalThis.choosePopup = choice; globalThis.popupLabels = []; }, choice);
    await target.click({button:'right'});
    const end = Date.now() + 3000;
    while (!(await app.evaluate((_, label) => globalThis.popupLabels.includes(label), label))) {
      assert.ok(Date.now() < end, 'Missing native menu item ' + label);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  await menuOn(page.locator('#explorer'), null, 'New Project…');
  assert.ok(await app.evaluate(() => globalThis.popupLabels.includes('Add Existing Folder…')));
  await menuOn(page.locator('#editor .view-line').first(), null, 'Change All Occurrences');
  assert.ok(await app.evaluate(() => ['Cut','Copy','Paste'].every(label => globalThis.popupLabels.includes(label))));
  const savePicker = async result => {
    await app.evaluate(({ dialog }, result) => {
      dialog.showSaveDialog = async (_parent, options) => {
        globalThis.projectPickerOptions = options;
        return result;
      };
    }, result);
  };
  await savePicker({ canceled: true });
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.projectPickerOptions?.buttonLabel), 'Create project');
  assert.equal(await page.locator('.tree-root').count(), 0);
  const pickedName = 'Outside project with a descriptive name for verification';
  const projectName = pickedName.replaceAll(' ', '-');
  await savePicker({ canceled: false, filePath: path.join(tmp, pickedName) });
  await createProject.click();
  const created = page.getByRole('button', { name: projectName, exact: true });
  await created.waitFor();
  assert.equal(await setup.isVisible(), false);
  assert.equal(path.dirname(await app.evaluate(() => globalThis.projectPickerOptions.defaultPath)), workspaceFolder);
  assert.equal(await realpath(path.join(tmp, projectName)), path.join(tmp, projectName));
  const row = page.locator('.tree-root').filter({has: created});
  const actions = row.locator('.tree-actions');
  await toggle.hover();
  await toggle.focus();
  assert.equal(await actions.isVisible(), false);
  const resting = await row.boundingBox();
  assert.equal((await created.boundingBox()).width, resting.width);
  await created.hover();
  const [newModel, remove] = await actions.getByRole('button').all();
  const left = await newModel.boundingBox(), right = await remove.boundingBox();
  assert.equal(right.x - (left.x + left.width), 8);
  assert(await created.locator('.entry-label').evaluate(el =>
    el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'));
  assert.equal((await row.boundingBox()).height, resting.height);
  await toggle.hover();
  assert.equal(await actions.isVisible(), false);
  await created.focus();
  await page.keyboard.press('Tab');
  assert(await newModel.evaluate(el => el === document.activeElement));
  await toggle.focus();
  await created.hover();
  await remove.click();
  await created.waitFor({ state: 'detached' });
  await addFolder.waitFor();
  for (const dir of [first, second]) {
    await pick(dir);
    const action = dir === first ? addFolder : workspaceTools.getByRole('button', {name:'Add existing folder'});
    await action.click();
    await page
      .locator('.tree-root')
      .getByRole('button', { name: path.basename(dir), exact: true })
      .waitFor();
  }
  const modelFolder = page.getByRole('button', { name: 'models', exact: true });
  await menuOn(modelFolder, null, 'New Model Here');
  await modelFolder.click();
  await menuOn(page.getByRole('button', { name: 'counter.smv', exact: true }), 'Open', 'Copy Path');
  await page.waitForFunction(
    () => document.querySelector('.document-tab.is-current .tab-filename')?.textContent === 'counter.smv',
  );
  await page.locator('.view-line').first().click();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+a' : 'Control+a',
  );
  const edited = fileText + 'SPEC AG count < 4\n';
  await page.keyboard.insertText(edited);
  await page.locator('[data-command="save"]').click();
  await page.waitForFunction(
    () => document.querySelector('.document-tab.is-current:not(.is-dirty)'),
  );
  assert.equal((await readFile(model, 'utf8')).replaceAll('\r\n', '\n'), edited);
  await app.close();
  app = null;
  page = await start();
  assert.equal(Math.round((await page.locator('#explorer').boundingBox()).width), preferred);
  await page
    .locator('.tree-row.is-active')
    .getByRole('button', { name: 'counter.smv', exact: true })
    .waitFor();
  assert.equal(await page.locator('.tree-root').count(), 2);
  assert.equal(await page.locator('#workspace-setup').isVisible(), false);
  assert.equal(await page.evaluate(async () => (await window.studio.workspace()).folder), workspaceFolder);
  assert.equal(await page.locator('.document-tab.is-current .tab-filename').textContent(), 'counter.smv');
  assert.match(await page.locator('.view-lines').innerText(), /SPEC/);
  const secondRoot = page.getByRole('button', { name: 'Second', exact: true });
  await secondRoot.focus();
  await page.getByRole('button', { name: 'Remove Second from workspace' }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('.tree-root').length === 1,
  );
  const replacement = path.join(tmp, 'NextWorkspace');
  await mkdir(replacement);
  await pick(replacement);
  await app.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu().items.find(item => item.label === 'File');
    file.submenu.items.find(item => item.label === 'Choose Workspace Folder…').click();
  });
  await page.waitForFunction(async folder => (await window.studio.workspace()).folder === folder, replacement);
  assert.equal(await page.locator('.tree-root').count(), 1);
  for (const file of largeModels) {
    await pick(file);
    await page.getByRole('button', { name: 'Open model', exact: true }).click();
    await page.waitForFunction(
      (name) => document.querySelector('.document-tab.is-current .tab-filename')?.textContent === name &&
        document.querySelector('#graph-spinner').hidden &&
        Boolean(document.querySelector('.graph-node') || document.querySelector('#graph-message:not([hidden])')),
      path.basename(file),
      { timeout: 30000 },
    );
  }
  await app.close();
  app = null;
  await rm(profile, {recursive:true});
  page = await start();
  await pick(first);
  await page.getByRole('button', {name:'Open existing workspace'}).click();
  await page.locator('.tree-root').getByRole('button', {name:'First', exact:true}).waitFor();
  assert.equal(await page.evaluate(async () => (await window.studio.workspace()).folder), first);
  console.log(
    'Verified first-use workspace choice, native project location, session restore and project removal.',
  );
} finally {
  if (app) {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close();
  }
  await rm(tmp, { recursive: true, force: true });
}

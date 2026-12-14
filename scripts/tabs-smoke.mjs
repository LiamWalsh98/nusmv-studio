import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

delete process.env.ELECTRON_RUN_AS_NODE;
const binary = process.argv[2];
const dir = await mkdtemp(path.join(tmpdir(), 'nusmv-tabs-'));
const profile = path.join(dir, 'profile');
const alpha = path.join(dir, 'alpha.smv');
const beta = path.join(dir, 'beta.smv');
const draft = path.join(dir, 'draft.smv');
const alphaText = 'MODULE main\nVAR alpha : boolean;\nASSIGN init(alpha) := FALSE; next(alpha) := !alpha;\nINVARSPEC alpha\n';
const betaText = 'MODULE main\nVAR beta : boolean;\nASSIGN init(beta) := TRUE; next(beta) := beta;\nINVARSPEC beta\n';
const editedAlpha = '-- keep this edit\n' + alphaText;
const draftText = 'MODULE main\nVAR draft : boolean;\n';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
let app, page;
const errors = [];

async function launch(files = []) {
  app = await _electron.launch({
    executablePath: binary || electron,
    env: { ...process.env, HOME: dir, USERPROFILE: dir },
    args: ['--user-data-dir=' + profile, ...(binary ? [] : ['.']), ...files],
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#document-tabs [role=tab][aria-selected=true]').waitFor();
}

const command = name => page.locator('[data-command="' + name + '"]').first().click();
const tabs = () => page.locator('#document-tabs [role=tab]');
const tab = name => tabs().filter({ hasText: name });

async function active(name) {
  await page.waitForFunction(
    name => document.querySelector('#document-tabs [aria-selected=true] .tab-filename')?.textContent === name,
    name,
  );
}

async function open(file) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, file);
  await command('open');
  await active(path.basename(file));
}

async function savePicker(file) {
  await app.evaluate(({ dialog }, file) => {
    globalThis.savePickerCalled = new Promise(resolve => {
      dialog.showSaveDialog = async () => {
        resolve();
        return { canceled: file === null, filePath: file };
      };
    });
  }, file);
}

async function replaceText(text) {
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(mod + '+a');
  await page.keyboard.insertText(text);
  await page.waitForFunction(() => document.querySelector('.document-tab.is-current.is-dirty'));
}

async function expectText(fragment) {
  await page.waitForFunction(
    fragment => document.querySelector('#editor .view-lines')?.textContent.replaceAll('\u00a0', ' ').includes(fragment),
    fragment,
  );
}

async function expectGraph(field) {
  await page.waitForFunction(field => {
    const nodes = [...document.querySelectorAll('.graph-node')];
    return nodes.length && nodes.every(n => n.getAttribute('aria-label').includes(field + ' = '));
  }, field);
}

async function expectCheck(fragment) {
  await page.waitForFunction(
    fragment => document.getElementById('output').textContent.replace(/\s+/g, ' ').includes(fragment),
    fragment,
  );
}

async function closeWith(name, choice) {
  const close = page.getByRole('button', { name: 'Close ' + name, exact: true });
  await tab(name).hover();
  await close.click();
  const dialog = page.locator('#confirm-dialog');
  await dialog.waitFor();
  assert.ok((await dialog.innerText()).includes(name));
  await dialog.locator('button[value="' + choice + '"]').click();
  await dialog.waitFor({ state: 'hidden' });
}

try {
  await writeFile(alpha, alphaText);
  await writeFile(beta, betaText);
  await launch([alpha]);
  await active('alpha.smv');
  await replaceText(editedAlpha);
  const cursor = await page.locator('#status-cursor').textContent();
  await expectGraph('alpha');
  await page.locator('#run').click();
  await expectCheck('alpha is false');

  const add = page.getByRole('button', { name: 'New tab', exact: true });
  const lastBounds = await tabs().last().boundingBox();
  const addBounds = await add.boundingBox();
  assert.ok(addBounds.x >= lastBounds.x + lastBounds.width);
  await add.click();
  await active('Untitled');
  await add.click();
  await active('Untitled 2');
  await add.click();
  await active('Untitled 3');
  await page.getByRole('button', { name: 'Close Untitled 2', exact: true }).click({ force: true });
  await page.getByRole('button', { name: 'Close Untitled 2', exact: true }).waitFor({ state: 'detached' });
  await add.click();
  await active('Untitled 2');
  for (const suffix of [2, 3]) {
    const close = page.getByRole('button', { name: 'Close Untitled ' + suffix, exact: true });
    await close.click({ force: true });
    await close.waitFor({ state: 'detached' });
  }
  await tab('Untitled').click();
  await active('Untitled');
  const draftName = (await page.locator('.document-tab.is-current .tab-filename').textContent()).trim();
  await replaceText(draftText);
  await open(beta);
  assert.equal(await tabs().count(), 3);
  await expectGraph('beta');
  assert.ok(!(await page.locator('#output').textContent()).includes('invariant alpha'));
  await page.locator('#run').click();
  await expectCheck('beta is true');

  // Both inactive buffers are dirty. Declining a window close must keep them.
  const askedToDiscard = await app.evaluate(({ BrowserWindow, dialog }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const original = dialog.showMessageBoxSync;
    let asked = false;
    dialog.showMessageBoxSync = () => { asked = true; return 0; };
    try { win.close(); } finally { dialog.showMessageBoxSync = original; }
    return asked;
  });
  assert.ok(askedToDiscard, 'Inactive edits are protected when closing the window');

  await open(alpha);
  assert.equal(await tabs().count(), 3);
  assert.equal(await page.locator('#status-cursor').textContent(), cursor);
  await expectText('keep this edit');
  await expectCheck('alpha is false');
  await expectGraph('alpha');
  await command('save');
  await page.waitForFunction(() => document.querySelector('.document-tab.is-current:not(.is-dirty)'));
  assert.equal(await readFile(alpha, 'utf8'), editedAlpha);
  assert.equal(await readFile(beta, 'utf8'), betaText);

  await tab(draftName).click();
  await active(draftName);
  await expectText('VAR draft');
  await closeWith(draftName, 'cancel');
  assert.equal(await tabs().count(), 3);
  await savePicker(beta);
  await command('saveAs');
  await page.getByText(/This file is open in another tab/).waitFor();
  await active(draftName);
  assert.equal(await readFile(beta, 'utf8'), betaText);
  await savePicker(null);
  await closeWith(draftName, 'save');
  await app.evaluate(() => globalThis.savePickerCalled);
  await active(draftName);
  await savePicker(draft);
  await closeWith(draftName, 'save');
  await tab(draftName).waitFor({ state: 'detached' });
  assert.equal(await readFile(draft, 'utf8'), draftText);
  assert.equal(await tabs().count(), 2);

  await app.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu().items.find(item => item.label === 'File');
    const newTab = file.submenu.items.find(item => item.label === 'New Tab');
    if (newTab?.accelerator !== 'CmdOrCtrl+T') throw Error('Missing New Tab accelerator');
    newTab.click();
  });
  await active('Untitled');
  const scratchName = (await page.locator('.document-tab.is-current .tab-filename').textContent()).trim();
  await replaceText('MODULE main\n-- discard only this buffer\n');
  await closeWith(scratchName, 'discard');
  await tab(scratchName).waitFor({ state: 'detached' });
  await tab('beta.smv').click();
  await active('beta.smv');
  await expectCheck('beta is true');
  await tab('alpha.smv').click();
  await active('alpha.smv');
  await app.close();
  app = null;

  await launch();
  await active('alpha.smv');
  assert.equal(await tabs().count(), 2);
  await expectText('keep this edit');
  await tab('beta.smv').click();
  await expectGraph('beta');
  await expectText('INVARSPEC beta');
  assert.deepEqual(errors, []);
  console.log('Verified independent edits, cursor, checks, graphs, targeted saves, dirty-close handling, and restored tabs.');
} finally {
  if (app) {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
  }
  await rm(dir, { recursive: true, force: true });
}

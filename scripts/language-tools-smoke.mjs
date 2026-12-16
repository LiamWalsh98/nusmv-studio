import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchStudio, waitForStudio } from './launch-test.mjs';

const home = await mkdtemp(path.join(tmpdir(), 'nusmv-language-tools-'));
const file = path.join(home, 'signals.smv');
const saved = 'MODULE main\nVAR initial : boolean;';
const source = `MODULE sensor
VAR level:boolean;
DEFINE active:=level;
MODULE main
VAR device:sensor; level:boolean;
INIT device.level & level -- level`;
const renamed = source.replace('VAR level', 'VAR voltage').replace(':=level', ':=voltage').replace('.level', '.voltage');
const formatted = `MODULE sensor
VAR
  voltage : boolean;
DEFINE
  active := voltage;

MODULE main
VAR
  device : sensor;
  level : boolean;
INIT device.voltage & level -- level`;
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
let app;
try {
  await writeFile(file, saved);
  const binary = process.argv[2];
  app = await launchStudio({ home, binary, files: [file] });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const lines = page.locator('#editor .view-lines > .view-line');
  async function expectText(expected) {
    await page.waitForFunction(expected => [...document.querySelectorAll('#editor .view-lines > .view-line')]
      .sort((a, b) => a.offsetTop - b.offsetTop)
      .map(line => line.textContent.replaceAll('\u00a0', ' ').trimEnd()).join('\n') === expected, expected);
  }
  await waitForStudio(lines.first());
  await expectText(saved);
  await lines.first().click();
  await page.keyboard.press(modifier + '+a');
  await page.keyboard.insertText(source);
  await expectText(source);

  async function contextMenu(target, label) {
    await app.evaluate(({ Menu }, label) => {
      const popup = Menu.prototype.popup;
      Menu.prototype.popup = function (options) {
        Menu.prototype.popup = popup;
        const item = this.items.find(item => item.label === label && item.enabled);
        if (!item) throw Error('Missing native menu action ' + label);
        item.click();
        options.callback?.();
      };
    }, label);
    await target.click({ button: 'right' });
  }
  const last = lines.filter({ hasText: 'INIT' });
  const use = last.getByText('level', { exact: true }).first();
  const references = page.locator('.reference-zone-widget');
  await use.click();
  await page.waitForFunction(() => document.querySelectorAll('#editor .wordHighlight').length === 3);
  await page.keyboard.press('Shift+F12');
  await references.locator('.monaco-list-row').nth(2).waitFor();
  assert.equal(await references.locator('.monaco-list-row').count(), 3);
  await references.locator('.monaco-list-row').first().dblclick();
  await page.waitForFunction(() => document.getElementById('status-cursor').textContent === 'Ln 2, Col 5');
  await page.keyboard.press('Escape');
  await references.waitFor({ state: 'hidden' });

  const input = page.locator('.rename-input');
  async function rename(newName) {
    await input.waitFor();
    assert.equal(await input.inputValue(), 'level');
    await input.fill(newName);
    await page.keyboard.press('Enter');
    await input.waitFor({ state: 'hidden' });
  }
  await use.click();
  await page.keyboard.press('F2');
  await rename('active');
  await page.locator('#toasts').getByText(/conflict/).waitFor();
  await expectText(source);
  await use.click();
  await page.keyboard.press('F2');
  await rename('voltage');
  await expectText(renamed);
  await page.keyboard.press(modifier + '+z');
  await expectText(source);

  await contextMenu(use, 'Find All References');
  await references.locator('.monaco-list-row').nth(2).waitFor();
  await page.keyboard.press('Escape');
  await references.waitFor({ state: 'hidden' });
  await contextMenu(use, 'Rename Symbol…');
  await rename('voltage');
  await expectText(renamed);
  await page.keyboard.press('Shift+Alt+f');
  await expectText(formatted);
  await page.keyboard.press(modifier + '+z');
  await expectText(renamed);
  await contextMenu(last, 'Format Document');
  await expectText(formatted);
  assert.equal(await readFile(file, 'utf8'), saved);
  await page.keyboard.press(modifier + '+z');
  await expectText(renamed);
  await page.locator('button.tool[data-command=settings]').click();
  const onSave = page.locator('#format-on-save');
  assert.equal(await onSave.isChecked(), false);
  await onSave.click();
  assert.equal(await onSave.isChecked(), true);
  await page.keyboard.press('Escape');
  await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
  await page.locator('[data-command=save]').click();
  try {
    await waitForStudio(page.locator('.document-tab.is-current:not(.is-dirty)'));
  } catch (error) {
    const written = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    console.error('Formatted text on disk:', written === formatted, 'Original text on disk:', written === saved);
    throw error;
  }
  await expectText(formatted);
  assert.equal((await readFile(file, 'utf8')).replaceAll('\r\n', '\n'), formatted);
  assert.deepEqual(errors, []);
  console.log('Verified reference peek, scoped renames, conflict feedback, formatting, undo and unsaved edits.');
} finally {
  if (app) {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
  }
  await rm(home, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { _electron } from 'playwright-core';
import electron from 'electron';
import { DraftStore } from '../documents.mjs';

delete process.env.ELECTRON_RUN_AS_NODE;
const binary = process.argv[2];
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'studio-recovery-')));
const profile = path.join(root, 'profile');
const file = path.join(root, 'clock.smv');
const copy = path.join(root, 'copy.smv');
const store = new DraftStore(profile);
const model = note => 'MODULE main\n-- ' + note + '\nVAR is_on : boolean;\n';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const errors = [];
let app, page;
// Windows does not propagate termination to Electron's subprocesses. Leaving
// them alive locks the profile across the restart and obscures test failures.
async function crashApplication() {
  const child = app.process();
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    if (process.platform === 'win32')
      await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {timeout: 15000});
    else child.kill('SIGKILL');
    await exited;
  }
  app = null;
}
async function launch(...files) {
  app = await _electron.launch({
    executablePath: binary || electron, args: ['--disable-breakpad', '--disable-crash-reporter',
      '--user-data-dir=' + profile, ...(binary ? [] : ['.']), ...files],
    env: {...process.env, HOME: root, USERPROFILE: root},
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('.document-tab.is-current').waitFor();
}
async function expectText(note) {
  await page.waitForFunction(note => document.querySelector('#editor .view-lines')
    ?.textContent.replaceAll('\u00a0', ' ').includes(note), note);
}
async function edit(note) {
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(mod + '+a');
  await page.keyboard.insertText(model(note).trimEnd());
  await page.locator('.document-tab.is-current.is-dirty').waitFor();
  await expectText(note);
}
async function copies(...notes) {
  for (let i = 0; i < 100; i++) {
    const {drafts} = await store.read();
    if (drafts.length === notes.length && notes.every((note, i) => drafts[i].text.includes(note))) return;
    await delay(60);
  }
  assert.fail('Recovery copies do not match ' + JSON.stringify(notes));
}
const saved = () => page.locator('.document-tab.is-current:not(.is-dirty)').waitFor();
const save = () => page.locator('[data-command=save]').click();
const choose = name => page.locator('#conflict-dialog [value=' + name + ']').click();
const warning = () => page.locator('#disk-warning');
const tab = name => page.locator('[role=tab]').filter({hasText: name});
try {
  await writeFile(file, model('original'));
  await launch(file);
  await expectText('original');
  const staging = path.join(root, '.external');
  await writeFile(staging, model('external'));
  await rename(staging, file);
  await expectText('external');
  await saved();
  console.log('External replacement reloaded.');
  await edit('local edits');
  await writeFile(file, model('outside edits'));
  await save();
  const diff = page.locator('#conflict-diff');
  await diff.locator('.original .view-line').filter({hasText: 'outside edits'}).first().waitFor();
  await diff.locator('.modified .view-line').filter({hasText: 'local edits'}).first().waitFor();
  await diff.locator('.char-insert, .line-insert').first().waitFor({state: 'attached'});
  if (process.env.STUDIO_CONFLICT_SHOT) await page.locator('#conflict-dialog').screenshot({path:process.env.STUDIO_CONFLICT_SHOT});
  await choose('cancel');
  await diff.locator('.monaco-diff-editor').waitFor({state: 'detached'});
  await expectText('local edits');
  assert.equal(await readFile(file, 'utf8'), model('outside edits'));
  await warning().click();
  await choose('reload');
  await saved();
  await expectText('outside edits');
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(mod + '+z');
  await expectText('local edits');
  await writeFile(file, model('unreviewed'));
  await warning().click();
  // The native disk read is asynchronous. Start the second write only
  // after Studio presents the first revision to the user.
  await diff.locator('.original .view-line').filter({hasText: 'unreviewed'}).first().waitFor();
  await writeFile(file, model('newer'));
  await choose('overwrite');
  await diff.locator('.original .view-line').filter({hasText: 'newer'}).first().waitFor();
  assert.equal(await readFile(file, 'utf8'), model('newer'));
  await choose('overwrite');
  await saved();
  assert.match(await readFile(file, 'utf8'), /local edits/);
  console.log('Reload, undo, and concurrent overwrite protection passed.');

  await rm(file);
  await warning().waitFor();
  await warning().click();
  assert.equal(await diff.isVisible(), false);
  assert.equal(await page.locator('#reload-file').isVisible(), false);
  await choose('overwrite');
  await saved();
  assert.match(await readFile(file, 'utf8'), /local edits/);
  await edit('recovered from disk');
  await page.locator('.new-tab').click();
  await tab('Untitled').waitFor();
  await edit('unsaved scratch');
  await copies('recovered from disk', 'unsaved scratch');
  console.log('Recreated file and found both recovery copies. Terminating the app.');
  // Kill the main process, bypassing the normal close/discard path.
  await crashApplication();
  await writeFile(file, model('replacement'));
  await launch();
  await page.waitForFunction(() => document.querySelectorAll('.document-tab.is-dirty').length === 2);
  await expectText('unsaved scratch');
  await tab('clock.smv').click();
  await expectText('recovered from disk');
  await warning().waitFor();
  console.log('Both tabs recovered after a process crash. Disk conflict detected.');
  await save();
  await app.evaluate(({dialog}, filePath) => {
    dialog.showSaveDialog = async () => ({canceled: false, filePath});
  }, copy);
  await choose('copy');
  await saved();
  await tab('copy.smv').waitFor();
  assert.match(await readFile(copy, 'utf8'), /recovered from disk/);
  assert.equal(await readFile(file, 'utf8'), model('replacement'));
  await copies('unsaved scratch');
  await tab('Untitled').click();
  await page.locator('.document-tab.is-current .close-document').click({force: true});
  await page.locator('#confirm-dialog [value=discard]').click();
  await copies();
  await saved();

  await edit('discard at window close');
  await copies('discard at window close');
  console.log('Save As and discard passed. Terminating the renderer.');
  // A renderer failure leaves the main process alive. Verify that the same
  // window reopens with its recovery copy and a working editor.
  await app.evaluate(async ({BrowserWindow}) => {
    const view = BrowserWindow.getAllWindows()[0].webContents;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Editor did not restart')), 15000);
      view.once('did-finish-load', () => {clearTimeout(timeout); resolve();});
      view.forcefullyCrashRenderer();
    });
    await view.executeJavaScript(`new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Renderer did not restore the draft')), 12000);
      function check() {
        if (document.querySelector('.document-tab.is-current.is-dirty') &&
            document.querySelector('#editor .view-lines')?.textContent.replaceAll('\\u00a0', ' ').includes('discard at window close')) {
          clearTimeout(timeout);
          resolve(true);
        } else requestAnimationFrame(check);
      }
      check();
    })`);
  });
  await app.evaluate(({dialog}) => { dialog.showMessageBoxSync = () => 1; });
  console.log('Recovered the renderer. Closing the app normally.');
  await app.close();
  app = null;
  await copies();
  assert.deepEqual(errors, []);
  console.log('Verified side-by-side comparison, external writes, reload undo, recreate, main and renderer recovery, Save As, and discard.');
} catch (error) {
  // An unresponsive test window cannot be relied on to close gracefully.
  // Keep the original assertion visible even if cleanup itself fails.
  console.error(error);
  if (app) await crashApplication().catch(console.error);
  throw error;
} finally {
  await rm(root, {recursive:true, force:true, maxRetries:10});
}

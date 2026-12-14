import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
async function launch(...files) {
  app = await _electron.launch({
    executablePath: binary || electron, args: ['--user-data-dir=' + profile, ...(binary ? [] : ['.']), ...files],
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
  await edit('local edits');
  await writeFile(file, model('outside edits'));
  await save();
  await choose('cancel');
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
  await writeFile(file, model('newer'));
  await choose('overwrite');
  await page.locator('#conflict-dialog').waitFor();
  assert.equal(await readFile(file, 'utf8'), model('newer'));
  await choose('overwrite');
  await saved();
  assert.match(await readFile(file, 'utf8'), /local edits/);

  await rm(file);
  await warning().waitFor();
  await warning().click();
  assert.equal(await page.locator('#reload-file').isVisible(), false);
  await choose('overwrite');
  await saved();
  assert.match(await readFile(file, 'utf8'), /local edits/);
  await edit('recovered from disk');
  await page.locator('.new-tab').click();
  await tab('Untitled').waitFor();
  await edit('unsaved scratch');
  await copies('recovered from disk', 'unsaved scratch');
  // Kill the main process, bypassing the normal close/discard path.
  const child = app.process();
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
  app = null;
  await writeFile(file, model('replacement'));
  await launch();
  await page.waitForFunction(() => document.querySelectorAll('.document-tab.is-dirty').length === 2);
  await expectText('unsaved scratch');
  await tab('clock.smv').click();
  await expectText('recovered from disk');
  await warning().waitFor();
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
  await app.evaluate(({dialog}) => { dialog.showMessageBoxSync = () => 1; });
  await app.close();
  app = null;
  await copies();
  assert.deepEqual(errors, []);
  console.log('Verified atomic external replace, save races, reload undo, recreate, crash recovery, Save As, and explicit discard.');
} finally {
  if (app) {
    await app.evaluate(({dialog}) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close().catch(() => {});
  }
  await rm(root, {recursive:true, force:true, maxRetries:5});
}

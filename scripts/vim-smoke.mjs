import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { _electron } from 'playwright-core';

const home = await mkdtemp(path.join(tmpdir(), 'nusmv-vim-'));
const model = path.join(home, 'switch.smv');
const initial = '-- model ' + '0123456789'.repeat(60) + '\nMODULE main\nVAR flag : boolean;\nASSIGN init(flag) := FALSE; next(flag) := !flag;\n';
const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') };
delete env.ELECTRON_RUN_AS_NODE;
const binary = process.argv[2];
let app, page;
const errors = [];
async function launch() {
  app = await _electron.launch({ env, executablePath: binary || electron, args: [
    '--user-data-dir=' + path.join(home, 'profile'), ...(binary ? [] : ['.']), model,
  ] });
  page = await app.firstWindow();
  page.setDefaultTimeout(5500);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  await page.locator('.graph-node').first().waitFor();
}
async function setting(enabled) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#vim-enabled').setChecked(enabled);
  if (enabled) await page.locator('#vim-enabled:not([aria-busy=true])').waitFor();
  await page.getByRole('button', { name: 'Close settings' }).click();
}
async function mode(name) {
  await page.waitForFunction(name => document.querySelector('#vim-status').textContent.includes('--' + name + '--'), name, { timeout: 5000 });
}
async function command(text) {
  await page.keyboard.press('Shift+Semicolon');
  await page.locator('#vim-status input').waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
async function navigate(direction, target) {
  await page.keyboard.press('Control+w');
  await page.keyboard.press(direction);
  await page.waitForFunction(s => document.activeElement.closest(s), target, { timeout: 3000 });
}
try {
  await writeFile(model, initial);
  await writeFile(path.join(home, '.vimrc'), 'inoremap jk <Esc>\nnnoremap Q gg\nvnoremap > >gv\ninoremap <S-tab> <C-d>\nnnoremap <C-l> <C-w>l\n');
  await launch();
  await setting(true);
  await mode('NORMAL');
  await command('set rnu nowrap cul so=3');
  await page.locator('#editor .relative-current-line-number').waitFor();
  await command('setlocal nornu');
  await page.locator('#editor .relative-current-line-number').waitFor({state:'hidden'});
  await command('set rnu');
  await command('set rnu? so?');
  await page.waitForFunction(() => document.querySelector('#vim-status').textContent.includes('scrolloff=3'));
  const saved = JSON.parse(await readFile(path.join(home, '.nusmv-studio-themes.json')));
  assert.deepEqual(saved.vim, {relativenumber:true, wrap:false, cursorline:true, scrolloff:3});
  const line = page.locator('#editor .view-line').first();
  const origin = (await line.boundingBox()).x;
  const editorWidth = (await page.locator('#editor .monaco-scrollable-element.editor-scrollable').boundingBox()).width;
  await page.keyboard.type('gg0zL');
  await page.waitForFunction(x => document.querySelector('#editor .view-line').getBoundingClientRect().x < x - 10, origin);
  const half = origin - (await line.boundingBox()).x;
  assert.ok(Math.abs(half - editorWidth / 2) < 10);
  await page.keyboard.type('2zL');
  await page.waitForFunction(([x, half]) => Math.abs(document.querySelector('#editor .view-line').getBoundingClientRect().x - (x - 3 * half)) < 4, [origin, half]);
  await page.keyboard.type('3zH');
  await page.waitForFunction(x => Math.abs(document.querySelector('#editor .view-line').getBoundingClientRect().x - x) < 2, origin);
  assert.equal(await page.locator('.document-tab.is-dirty').count(), 0);
  await page.keyboard.press('Control+l');
  await page.waitForFunction(() => document.activeElement.closest('.graph-panel'));
  const first = await page.locator(':focus').getAttribute('data-id');
  await page.keyboard.press('j');
  assert.notEqual(await page.locator(':focus').getAttribute('data-id'), first);
  await navigate('h', '.editor-area');
  await navigate('j', '.results-panel');
  await navigate('k', '.editor-area');
  await navigate('h', '#explorer');
  await navigate('l', '.editor-area');
  await page.keyboard.type('Gi');
  await mode('INSERT');
  await page.keyboard.type('jk');
  await mode('NORMAL');
  await page.waitForFunction(() => !document.querySelector('.document-tab.is-dirty'));
  await page.keyboard.type('Q0i-- ok');
  await page.keyboard.press('Escape');
  await mode('NORMAL');
  await command('w');
  await page.waitForFunction(() => !document.querySelector('.document-tab.is-dirty'));
  assert.equal(await readFile(model, 'utf8'), '-- ok' + initial);
  await page.keyboard.type('V>');
  await mode('VISUAL LINE');
  await page.keyboard.press('Escape');
  await command('w');
  await page.waitForFunction(() => !document.querySelector('.document-tab.is-dirty'));
  assert.match(await readFile(model, 'utf8'), /^  -- ok/);
  await page.keyboard.type('0i');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('jk');
  await mode('NORMAL');
  await command('w');
  await page.waitForFunction(() => !document.querySelector('.document-tab.is-dirty'));
  assert.match(await readFile(model, 'utf8'), /^-- ok/);
  await page.keyboard.press('/');
  await page.locator('#vim-status input').waitFor();
  await page.keyboard.type('flag');
  await page.keyboard.press('Enter');
  await page.keyboard.type('i');
  await mode('INSERT');
  await page.getByRole('button', {name:'New tab', exact:true}).click();
  await mode('NORMAL');
  await app.close(); app = null;
  await launch();
  await mode('NORMAL');
  await page.locator('#editor .relative-current-line-number').waitFor();
  await command('set nornu so&');
  await page.locator('#editor .relative-current-line-number').waitFor({state:'hidden'});
  await setting(false);
  await page.locator('#vim-status').waitFor({state:'hidden'});
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.type('xyz');
  await page.waitForFunction(() => document.querySelector('.view-lines').textContent.includes('xyz'));
  assert.deepEqual(errors, []);
  console.log('Verified Vim modes, local mappings, search, write, tab switching, pane navigation and restart.');
} finally {
  if (app) {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
  }
  await rm(home, {recursive:true, force:true});
}

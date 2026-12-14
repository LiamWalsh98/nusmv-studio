import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

const home = await mkdtemp(path.join(tmpdir(), 'nusmv-nav-'));
const source = [
  'MODULE base',                                          // 1
  'VAR mode : {idle, busy};',
  'MODULE sensor(inputA)',
  'ISA base',
  'CONSTANTS threshold;',
  'DEFINE active := inputA;',                             // 6
  'MODULE main',
  'VAR inputA : boolean; bank : array 0..1 of sensor(inputA);',
  'DEFINE seen := self.bank[0].active;',
  'INIT bank[0].mode = busy',
  'INIT inputA',                                          // 11
].join('\n');
const file = path.join(home, 'sensor.smv');
const env = { ...process.env, HOME: home, USERPROFILE: home };
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  await writeFile(file, source);
  const binary = process.argv[2];
  app = await _electron.launch({ executablePath: binary || electron, env,
    args: ['--user-data-dir=' + path.join(home, 'profile'), ...(binary ? [] : ['.']), file] });
  const page = await app.firstWindow();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#editor .view-line').filter({ hasText: 'threshold' }).first().waitFor({timeout: 25000}).catch(async error => {
    console.error('Editor startup', errors, await page.locator('#toasts, #document-tabs').allTextContents());
    throw error;
  });

  // Exercise the shared language worker with multiple documents and revisions.
  const targets = await page.evaluate(async text => {
    const worker = new Worker('completion.worker.js');
    let id = 0;
    async function jump(uri, revision, source, line, word) {
      const character = source.split('\n')[line - 1].lastIndexOf(word) + 1;
      const response = await new Promise((resolve, reject) => {
        worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = e => reject(new Error(e.message));
        worker.postMessage({ id: ++id, operation: 'declaration', uri, revision, text: source,
          position: { line: line - 1, character } });
      });
      if (!response.location) return null;
      const { start, end } = response.location.name;
      return [start.line + 1, start.character + 1, source.split('\n')[start.line].slice(start.character, end.character)];
    }
    try {
      const a = 'inmemory:///a/model.smv', b = 'inmemory:///b/model.smv';
      const uses = [[4,'base'],[6,'inputA'],[8,'sensor'],[8,'inputA'],[9,'bank'],[9,'active'],[10,'mode'],[10,'busy']];
      const data = [];
      for (const [line,word] of uses) data.push(await jump(a, 1, text, line, word));
      data.push(await jump(b, 1, '-- separate buffer\n' + text, 10, 'active'));
      data.push(await jump(a, 1, text, 9, 'active'));
      data.push(await jump(a, 2, text + '\nINIT missing', 12, 'missing'));
      const incomplete = text + '\nINIT bank[0].threshold\nDEFINE unfinished :=';
      data.push(await jump(a, 3, incomplete, 12, 'threshold'));
      return data;
    } finally { worker.terminate(); }
  }, source);
  assert.deepEqual(targets, [[1,8,'base'],[3,15,'inputA'],[3,8,'sensor'],[8,5,'inputA'],
    [8,23,'bank'],[6,8,'active'],[2,5,'mode'],[2,19,'busy'],[7,8,'active'],[6,8,'active'],null,[5,11,'threshold']]);

  // Click a character, even when Monaco merges neighbouring tokens into one span.
  async function clickWord(line, word, options = {}) {
    const token = page.locator('#editor .view-line').nth(line - 1)
      .locator('span:not(:has(span))').filter({hasText: word}).last();
    const position = await token.evaluate((el, word) => {
      const offset = el.textContent.lastIndexOf(word);
      if (offset < 0) throw Error('Missing token ' + word);
      const range = document.createRange();
      range.setStart(el.firstChild, offset);
      range.setEnd(el.firstChild, offset + word.length);
      const rect = range.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      return {x: rect.x + rect.width / 2 - bounds.x, y: rect.y + rect.height / 2 - bounds.y};
    }, word);
    await token.click({...options, position});
  }
  async function expectCursor(line, col) {
    const expected = 'Ln ' + line + ', Col ' + col;
    try {
      await page.waitForFunction(expected => document.getElementById('status-cursor').textContent === expected,
        expected, {timeout: 5000});
    } catch (cause) {
      throw Error('Expected ' + expected + ', got ' + await page.locator('#status-cursor').innerText() +
        '. ' + await page.locator('#toasts').innerText() + ' ' + errors.join(', '), { cause });
    }
  }

  await clickWord(9, 'active');
  await page.keyboard.press('F12');
  await expectCursor(6, 8);
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.down(modifier);
  try { await clickWord(10, 'busy'); } finally { await page.keyboard.up(modifier); }
  await expectCursor(2, 19);

  // Drive the real Electron menu items, without opening a blocking system popup.
  for (const [label, line, word, targetLine, col] of [
    ['Go to Definition', 6, 'inputA', 3, 15], ['Go to Declaration', 10, 'mode', 2, 5],
  ]) {
    await app.evaluate(({Menu}, label) => {
      const popup = Menu.prototype.popup;
      Menu.prototype.popup = function (options) {
        Menu.prototype.popup = popup;
        const item = this.items.find(item => item.label === label && item.enabled);
        if (!item) throw Error('Missing native menu action ' + label);
        item.click(); options.callback?.();
      };
    }, label);
    await clickWord(line, word, {button: 'right'});
    await expectCursor(targetLine, col);
  }
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  await page.locator('#vim-enabled').check({force:true});
  await page.keyboard.press('Escape');
  for (const key of ['d', 'Shift+d']) {
    await clickWord(9, 'active');
    await page.keyboard.press('g');
    await page.keyboard.press(key);
    await expectCursor(6, 8);
  }
  assert.deepEqual(errors, []);
  console.log('Verified scoped same-file targets, revised buffers, F12, modifier-click, both native menu actions, gd and gD.');
} finally {
  if (app) await app.close();
  await rm(home, { recursive: true, force: true });
}

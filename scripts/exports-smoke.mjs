import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

const binary = process.argv[2];
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'studio-export-')));
const env = {...process.env, HOME: root, USERPROFILE: root};
delete env.ELECTRON_RUN_AS_NODE;
const file = path.join(root, 'switch.smv');
const model = [
  'MODULE main', 'IVAR clear : boolean; tick : boolean;', 'VAR light : boolean;',
  'ASSIGN init(light) := FALSE;',
  'next(light) := case clear : FALSE; tick : !light; TRUE : light; esac;',
  'LTLSPEC F light', '',
].join('\n');
let app;
try {
  await writeFile(file, model);
  app = await _electron.launch({executablePath: binary || electron, env,
    args: ['--user-data-dir=' + path.join(root, 'profile'), ...(binary ? [] : ['.']), file]});
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.locator('.graph-edge-label').first().waitFor();
  await page.locator('#run').click();
  await page.locator('.visit-select').first().click();
  await page.locator('#trace-position').waitFor();
  async function save(extension, label, picked) {
    const trace = ['csv', 'json'].includes(extension);
    const name = 'switch-' + (trace ? 'trace-1' : 'graph') + '.' + extension;
    const target = path.join(root, name);
    await app.evaluate(({Menu, dialog}, {target, label, picked}) => {
      const popup = Menu.prototype.popup;
      Menu.prototype.popup = function (options) {
        Menu.prototype.popup = popup;
        const item = this.items.find(item => item.label === label);
        if (!item) throw Error('Missing menu item ' + label);
        item.click();
        options.callback();
      };
      globalThis.requested = new Promise(resolve => {
        dialog.showSaveDialog = async (_window, options) => {
          resolve(options);
          return {canceled: picked === null, filePath: picked ?? target};
        };
      });
    }, {target, label, picked});
    await page.locator(trace ? '.export-trace' : '#export-graph').click();
    const options = await app.evaluate(() => globalThis.requested);
    assert.equal(path.basename(options.defaultPath), name);
    if (picked !== undefined) return;
    await page.getByText('Exported ' + name, {exact: true}).waitFor();
    return readFile(target, extension === 'png' ? null : 'utf8');
  }
  const svg = await save('svg', 'SVG image…');
  assert.match(svg, /!clear &amp; tick/);
  assert.doesNotMatch(svg, /script|foreignObject|inmemory:|blob:/);
  assert.deepEqual(await page.evaluate(text => {
    const s = new DOMParser().parseFromString(text, 'image/svg+xml');
    return [s.querySelectorAll('parsererror').length, s.querySelectorAll('circle[r="18"]').length,
      s.querySelectorAll('g[marker-end] path').length];
  }, svg), [0, 2, 4]);
  const png = await save('png', 'PNG image…');
  assert.equal(png.readUInt32BE(0), 0x89504e47);
  assert.ok(png.readUInt32BE(16) > 200 && png.readUInt32BE(20) > 100);
  if (process.env.NUSMV_GRAPH_SHOTS) await writeFile(path.join(process.env.NUSMV_GRAPH_SHOTS, 'graph-export.png'), png);
  const dot = await save('dot', 'Graphviz DOT…');
  assert.match(dot, /digraph/);
  assert.match(dot, /Guard +!clear & tick/);
  const csv = await save('csv', 'CSV table…');
  const json = JSON.parse(await save('json', 'JSON trace…'));
  assert.match(csv, /state\.light/);
  assert.match(csv, /input\.clear/);
  assert.equal(csv.trim().split('\n').length - 1, json.steps.filter(step => step.kind === 'state').length);
  assert.equal(json.steps[0].values.light, 'FALSE');
  assert.ok(json.steps.some(step => step.loop));
  await save('svg', 'SVG image…', null);
  await save('csv', 'CSV table…', file);
  await page.getByText(/Use a .csv file/).waitFor();
  assert.equal(await readFile(file, 'utf8'), model);
  assert.deepEqual(errors, []);
  console.log('Verified trace CSV and JSON, graph SVG, PNG and DOT in a focused walk, cancellation, and model protection.');
} finally {
  await app?.close();
  await rm(root, {recursive: true, force: true, maxRetries: 5});
}

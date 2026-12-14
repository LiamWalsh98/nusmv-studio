import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';
import { referenceLegend } from '../language/semantic-legend.js';

delete process.env.ELECTRON_RUN_AS_NODE;
const dir = await mkdtemp(path.join(tmpdir(), 'nusmv-complete-'));
const file = path.join(dir, 'signals.smv');
const base =
  'MODULE child(arg)\nVAR inner : boolean; mode : {idle, busy};\nDEFINE active := inner;\nMODULE main\nVAR lamp : child(TRUE); other : boolean;\n';
await writeFile(file, base + 'INIT lamp');
let app;
try {
  const executablePath = process.argv[2] || electron;
  app = await _electron.launch({
    executablePath,
    env: {...process.env, HOME: dir, USERPROFILE: dir},
    args: ['--user-data-dir=' + dir, ...(process.argv[2] ? [] : ['.']), file],
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => console.error(e));
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text());
  });
  await page.waitForFunction(
    () => document.querySelector('.document-tab.is-current .tab-filename')?.textContent === 'signals.smv',
  );
  const declarations =
    'MODULE parent\nVAR inherited : boolean;\nMODULE leaf(arg)\nISA parent\nVAR x : boolean; mode : {idle, busy};\nDEFINE active := x;\nCONSTANTS limit;\nMODULE main\nVAR unit : leaf(TRUE); bank : array 0..1 of leaf(FALSE); flag : boolean;\n';
  const cases = [
    ['', ['MODULE']],
    ['MODULE main\n', ['VAR', 'ASSIGN', 'DEFINE']],
    [
      declarations + 'INIT ',
      ['unit', 'flag', 'TRUE', 'FALSE', 'self'],
      ['active', 'inherited'],
    ],
    [
      declarations + 'INIT unit.',
      ['x', 'arg', 'active', 'limit', 'busy', 'inherited'],
      ['flag', 'main', 'TRUE'],
    ],
    [declarations + 'INIT self.bank[0].', ['x', 'mode', 'inherited'], ['bank']],
    [declarations + 'INIT flag.', [], ['x', 'flag', 'TRUE', 'MODULE']],
    [declarations + 'DEFINE alias := ', ['unit', 'flag', 'TRUE']],
    [declarations + 'VAR p : process ', ['leaf', 'main', 'leaf(…)'], ['flag']],
    [
      declarations + 'INIT unit.mode = ',
      ['idle', 'busy'],
      [],
      ['idle', 'busy'],
    ],
    [
      declarations + 'ASSIGN next(unit.mode) := ',
      ['idle', 'busy'],
      [],
      ['idle', 'busy'],
    ],
  ];
  const results = await page.evaluate(async (cases) => {
    const worker = new Worker('completion.worker.js');
    try {
      const results = [];
      for (const [id, [text]] of cases.entries()) {
        const lines = text.split('\n');
        const items = await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) =>
            data.error ? reject(new Error(data.error)) : resolve(data.items);
          worker.onerror = (e) => reject(new Error(e.message));
          worker.postMessage({
            id,
            operation: 'complete',
            uri: 'inmemory:///signals.smv',
            revision: id,
            text,
            position: {
              line: lines.length - 1,
              character: lines.at(-1).length,
            },
          });
        });
        results.push(items);
      }
      return results;
    } finally {
      worker.terminate();
    }
  }, cases);
  for (const [
    i,
    [text, required, excluded = [], preferred = []],
  ] of cases.entries()) {
    const items = new Map(results[i].map((item) => [item.label, item]));
    for (const label of required)
      assert(items.has(label), 'Missing ' + label + ' after ' + text);
    for (const label of excluded)
      assert(!items.has(label), 'Unexpected ' + label + ' after ' + text);
    for (const label of preferred)
      assert.equal(items.get(label).sortText, '0', label + ' after ' + text);
  }
  const isolated = await page.evaluate(async () => {
    const worker = new Worker('completion.worker.js');
    let sequence = 0;
    function complete(uri, member) {
      const text = 'MODULE child\nVAR ' + member + ' : boolean;\nMODULE main\nVAR u : child;\nINIT u.';
      return new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.items.map(i => i.label));
        worker.onerror = e => reject(new Error(e.message));
        worker.postMessage({ operation: 'complete', id: ++sequence, revision: 1, text, uri,
          position: { line: 4, character: 7 } });
      });
    }
    try {
      const first = 'inmemory:///a/model.smv', second = 'inmemory:///b/model.smv';
      const a = await complete(first, 'firstMember');
      const b = await complete(second, 'secondMember');
      worker.postMessage({ operation: 'close', uri: second });
      return [a, b, await complete(first, 'firstMember')];
    } finally {
      worker.terminate();
    }
  });
  for (const labels of [isolated[0], isolated[2]]) {
    assert(labels.includes('firstMember'));
    assert(!labels.includes('secondMember'));
  }
  assert(isolated[1].includes('secondMember') && !isolated[1].includes('firstMember'));
  // Resolve the same spelling as a parameter, variable, or DEFINE in
  // different scopes. The second document uses the same module names.
  const referenceCases = await page.evaluate(async legend => {
    const worker = new Worker('completion.worker.js');
    const source = [
      'MODULE base', 'VAR mode : {warm, cool};',
      'MODULE sensor(probe)', 'ISA base', 'DEFINE ready := probe;', 'CONSTANTS latch;',
      'MODULE main', 'VAR bank : array 0..1 of sensor(TRUE); probe : boolean;',
      'CTLSPEC EF (bank[0].ready & probe & bank[0].mode = warm)',
      'DEFINE copy := bank[0].latch;',
      'INIT missing',
    ];
    async function colors(uri, revision, lines) {
      const data = await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = e => reject(new Error(e.message));
        worker.postMessage({ operation: 'analyze', id: revision, revision, uri, text: lines.join('\n') });
      });
      const result = lines.map(() => []);
      let line = 0, column = 0;
      for (let i = 0; i < data.tokens.length; i += 5) {
        const [deltaLine, deltaCol, length, kind] = data.tokens.subarray(i, i + 4);
        line += deltaLine;
        column = (deltaLine ? 0 : column) + deltaCol;
        result[line].push(lines[line].slice(column, column + length) + '/' + legend[kind]);
      }
      return result;
    }
    try {
      const a = 'inmemory:///alpha/example.smv', b = 'inmemory:///beta/example.smv';
      const asVariable = source.with(4, 'VAR ready : boolean;');
      return [
        await colors(a, 1, source), await colors(b, 1, asVariable),
        await colors(a, 2, source.with(10, 'INIT (missing')), await colors(a, 3, asVariable),
      ];
    } finally { worker.terminate(); }
  }, referenceLegend.tokenTypes);
  const [first, second, unfinished, edited] = referenceCases;
  assert.deepEqual(first[4], ['probe/parameter']);
  assert.deepEqual(first[8], ['bank/property', 'ready/function', 'probe/property', 'bank/property', 'mode/property', 'warm/enumMember']);
  assert.deepEqual(first[9], ['bank/property', 'latch/enumMember']);
  assert.deepEqual(first[10], []);
  assert.deepEqual(unfinished[8], first[8]);
  assert.equal(second[8][1], 'ready/property');
  assert.deepEqual(edited[8], second[8]);
  const meta = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.locator('.view-line').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('.');
  const popup = page.locator('.suggest-widget.visible');
  await popup.waitFor();
  const labels = await popup
    .locator('.monaco-list-row .label-name')
    .allTextContents();
  for (const label of ['arg', 'inner', 'mode', 'idle', 'busy', 'active'])
    assert(labels.includes(label), JSON.stringify(labels));
  assert(!labels.includes('other'));
  await page.keyboard.type('in');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() =>
    document.querySelector('.view-lines').textContent.includes('lamp.inner'),
  );
  await page.keyboard.press(meta + '+a');
  await page.keyboard.insertText(base + 'INIT ot');
  await page.keyboard.press('Control+Space');
  await popup.getByText('other', { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  await page.waitForFunction(() =>
    document
      .querySelector('.view-line:last-child')
      .textContent.includes('other'),
  );
  await page.keyboard.press(meta + '+a');
  await page.keyboard.insertText('MODULE main\n');
  await page.keyboard.type('ASS');
  await popup.getByText('ASSIGN …', { exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.view-lines').textContent.includes('init(state)'),
  );
  await page.keyboard.type('phase');
  await page.waitForFunction(() =>
    document.querySelector('.view-lines').textContent.includes('next(phase)'),
  );
  // Use the editor's normal entry point with no engine diagnostics, so a
  // squiggle must have come from this tab's grammar analysis.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('graph');
    ipcMain.handle('graph', () => ({ nodes: [], edges: [] }));
  });
  await page.keyboard.press('Escape');
  await page.keyboard.press(meta + '+a');
  await page.keyboard.insertText('MODULE main\nVAR flag : ;');
  const squiggle = page.locator('#editor .squiggly-error').first();
  await squiggle.waitFor();
  await page.keyboard.press(meta + '+a');
  await page.keyboard.insertText('MODULE main\nVAR flag : boolean;');
  await squiggle.waitFor({ state: 'detached' });
  const valid = 'MODULE main\nVAR lamp : boolean;\nASSIGN next(lamp) := TRUE;';
  for (const [value, expected] of [['missing', "Unknown symbol 'missing'."], ['7', 'cannot assign integer to boolean']]) {
    await page.keyboard.press(meta + '+a');
    await page.keyboard.insertText(valid.replace('TRUE', value));
    await squiggle.waitFor();
    // The old squiggle can survive an edit until the new diagnostics arrive.
    const token = page.locator('#editor .view-line').last().getByText(value, {exact:true});
    const box = await token.boundingBox();
    await page.waitForFunction(({x, y}) =>
      [...document.querySelectorAll('#editor .squiggly-error')].some(mark => {
        const rect = mark.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.mouse.move(0, 0);
    await token.hover();
    await page.locator('.monaco-hover').filter({hasText: expected}).first().waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press(meta + '+a');
    await page.keyboard.insertText(valid);
    await squiggle.waitFor({ state: 'detached' });
  }
  // Both tabs declare the same module and instance. Check the actual suggest
  // widget after an unsaved edit and after switching back to that buffer.
  const sourceFor = field => [
    'MODULE sensor', 'VAR ' + field + ' : boolean;',
    'MODULE main', 'VAR unit : sensor;', 'INIT unit',
  ].join('\n');
  const folder = path.join(dir, 'second');
  await mkdir(folder);
  const secondFile = path.join(folder, path.basename(file));
  await writeFile(secondFile, sourceFor('secondField'));
  await page.keyboard.press(meta + '+a');
  await page.keyboard.insertText(sourceFor('firstField'));
  async function expectMembers(field, other) {
    await page.locator('#editor .view-line').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type('.');
    await popup.getByText(field, {exact:true}).waitFor();
    assert.equal(await popup.getByText(other, {exact:true}).count(), 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
  }
  await expectMembers('firstField', 'secondField');
  await app.evaluate(({dialog}, target) => {
    dialog.showOpenDialog = async () => ({canceled:false, filePaths:[target]});
  }, secondFile);
  await page.getByRole('button', {name:'Open model', exact:true}).click();
  const firstTab = page.getByRole('tab').filter({has: page.locator('.tab-filename')});
  await page.locator('[role=tab][aria-selected=true]').filter({hasText:'signals.smv · second'}).waitFor();
  await expectMembers('secondField', 'firstField');
  await firstTab.filter({hasText:'signals.smv · ' + path.basename(dir)}).click();
  await expectMembers('firstField', 'secondField');
  console.log('Verified isolated suggestions in two same-named editor tabs, including unsaved declarations.');
  console.log('Live grammar, name and type diagnostics appeared and cleared without a NuSMV process.');
  console.log(
    'Automatic member list, scoped results, manual completion, keyboard acceptance and linked snippet fields passed.',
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
  await rm(dir, { recursive: true, force: true });
}

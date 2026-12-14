import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

const home = await mkdtemp(path.join(tmpdir(), 'nusmv-transitions-'));
const env = { ...process.env, HOME: home, USERPROFILE: home };
delete env.ELECTRON_RUN_AS_NODE;
const file = path.join(home, 'Switch.smv');
let app;
try {
  await writeFile(file, `MODULE main
IVAR Reset : boolean; Toggle : boolean;
VAR Light : boolean;
ASSIGN
  init(Light) := FALSE;
  next(Light) := case
    Reset : FALSE;
    Toggle : !Light;
    TRUE : Light;
  esac;
LTLSPEC F Light
`);
  const binary = process.argv[2];
  app = await _electron.launch({
    executablePath: binary || electron, env,
    args: ['--user-data-dir=' + path.join(home, 'profile'), ...(binary ? [] : ['.']), file],
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const graph = page.locator('.graph-panel');
  const off = graph.locator('.graph-node[aria-label="Light = FALSE"]');
  const on = graph.locator('.graph-node[aria-label="Light = TRUE"]');
  const outgoing = graph.locator('#state-outgoing');
  async function screenshot(name) {
    if (!process.env.NUSMV_GRAPH_SHOTS) return;
    await graph.evaluate(async panel => {
      await Promise.allSettled(panel.getAnimations({subtree: true})
        .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished));
    });
    const bounds = await graph.boundingBox();
    const png = await app.evaluate(async ({BrowserWindow}, clip) =>
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage(clip)).toPNG().toString('base64'),
      bounds);
    await writeFile(path.join(process.env.NUSMV_GRAPH_SHOTS, 'transitions-' + name + '.png'), Buffer.from(png, 'base64'));
  }
  await off.waitFor();
  const from = await off.getAttribute('data-id'), to = await on.getAttribute('data-id');
  const activate = graph.locator(`.graph-edge[data-from="${from}"][data-to="${to}"]`);
  assert.equal(await graph.locator('.graph-edge').count(), 4);
  assert.equal(await graph.locator('.graph-edge-label').count(), 4);
  assert.ok(await graph.evaluate(panel => {
    const boxes = [...panel.querySelectorAll('.graph-edge-label, .node-caption, .graph-dot, .initial-label')]
      .map(item => item.getBoundingClientRect());
    return boxes.every((a, i) => boxes.slice(i + 1).every(b =>
      a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
  }), 'Guard labels, node captions and states must remain distinct');
  assert.equal(await activate.locator('.graph-edge-label').textContent(), '!Reset & Toggle');
  assert.match(await activate.locator('title').textContent(), /Guard +!Reset & Toggle\nInput +Reset = FALSE, Toggle = TRUE/);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
  await screenshot('overview');
  await activate.locator('.graph-edge-label').hover();
  const tip = graph.locator('.graph-state-tooltip[data-transition]');
  await tip.waitFor();
  assert.match(await tip.innerText(), /!Reset & Toggle/);
  assert.ok(await tip.isVisible());
  await screenshot('tooltip');
  await off.locator('.graph-dot').click();
  await tip.waitFor({ state: 'hidden' });
  assert.match(await outgoing.innerText(), /Guard +!Reset & Toggle/);
  assert.equal(await outgoing.locator('.state-transition').count(), 2);
  const loop = outgoing.locator('.transition-entry').filter({ hasText: 'Self-loop' });
  await loop.locator('summary').click();
  await loop.locator('.transition-fact').filter({ hasText: 'Toggle = TRUE' }).waitFor();
  assert.equal(await off.getAttribute('aria-pressed'), 'true');
  await loop.locator('summary').click();
  await screenshot('walker-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'light');
  await page.waitForFunction(() =>
    !document.getElementById('state-inspector').getAnimations({subtree: true}).some(a => a.playState === 'running'));
  await screenshot('walker-light');
  await outgoing.locator('.state-transition').filter({ hasText: 'Light = TRUE' }).click();
  assert.equal(await on.getAttribute('aria-pressed'), 'true');
  await graph.locator('#graph-overview').click();
  await page.locator('#run').click();
  await page.locator('.step button[data-step="0"]').click();
  await outgoing.locator('.transition-fact').first().waitFor();
  const explanation = await outgoing.innerText();
  assert.match(explanation, /Self-loop/);
  assert.match(explanation, /Input +Reset = (?:TRUE|FALSE), Toggle = (?:TRUE|FALSE)/);
  assert.equal(await outgoing.locator('.transition-fact').count(), 2);
  if (explanation.includes('Reset = TRUE')) assert.match(explanation, /Guard Reset\s/);
  else assert.match(explanation, /Guard !Reset & !Toggle/);
  const activeLoop = graph.locator(`.graph-edge[data-from="${from}"][data-to="${from}"]`);
  const guard = explanation.includes('Reset = TRUE') ? 'Reset' : '!Reset & !Toggle';
  assert.equal(await activeLoop.locator('.graph-edge-label').textContent(), guard);
  assert.doesNotMatch(await activeLoop.locator('title').textContent(), /\nor\n/);
  await screenshot('trace');
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.locator('#theme-nonchalance').check();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-lowercase'));
  assert.match(await outgoing.innerText(), /guard [!]?Reset/);
  assert.match(await outgoing.innerText(), /input Reset = (TRUE|FALSE)/);
  assert.match(await activate.locator('title').textContent(), /guard +!Reset & Toggle/);
  await page.keyboard.press('Escape');
  const partial = path.join(home, 'Constrained.smv');
  await writeFile(partial, `MODULE main
VAR x : boolean; y : boolean;
IVAR Press : boolean;
ASSIGN init(x) := FALSE; init(y) := FALSE;
next(x) := case Press : TRUE; TRUE : x; esac;
TRANS next(y) = x
`);
  await app.evaluate(({dialog}, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, partial);
  await page.getByRole('button', {name: /^open model$/i}).click();
  await graph.locator('.graph-node[aria-label*="x = FALSE"] .graph-dot').click();
  assert.match(await outgoing.innerText(), /matched guard Press/);
  assert.match(await outgoing.innerText(), /other conditions are not shown/);
  await screenshot('partial');
  assert.deepEqual(errors, []);
  console.log('Verified graph guards, input choices, self-loops, trace evidence, and lowercase mode.');
} finally {
  await app?.close();
  await rm(home, {recursive: true, force: true});
}

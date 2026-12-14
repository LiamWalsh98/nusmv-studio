import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

delete process.env.ELECTRON_RUN_AS_NODE;
const [executablePath = electron, example] = process.argv.slice(2);
const temp = await mkdtemp(path.join(tmpdir(), 'nusmv-graph-'));
const file = path.join(temp, 'counter.smv');
await writeFile(
  file,
  'MODULE main\nVAR phase : 0..23;\nASSIGN init(phase) := 0; next(phase) := (phase + 1) mod 24;\n',
);
let app;
try {
  app = await _electron.launch({
    executablePath,
    env: {...process.env, HOME: temp, USERPROFILE: temp},
    args: ['--user-data-dir=' + temp, ...(executablePath === electron ? ['.'] : []), file],
  });
  const page = await app.firstWindow();
  const nodes = page.locator('.graph-node');
  const panel = page.locator('.graph-panel');
  const overview = page.getByRole('button', { name: 'Back to graph overview', exact: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const screenshot = async (name) => {
    if (process.env.NUSMV_GRAPH_SHOTS)
      await panel.screenshot({
        path: path.join(process.env.NUSMV_GRAPH_SHOTS, name + '.png'),
      });
  };
  await page.waitForFunction(() => document.querySelectorAll('.graph-node').length === 24);
  assert.ok(await overview.isVisible() && await overview.isDisabled());
  const header = panel.locator('.panel-head');
  const heading = await header.innerText();
  assert.equal(heading.trim(), 'State graph');
  assert.equal(await panel.locator('select').count(), 0);
  assert.equal(await page.locator('#state-inspector').isVisible(), false);
  assert.equal(await page.locator('#split-inspector').isVisible(), false);
  await screenshot('overview');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Native window resize must track the current graph area directly, without
  // starting a fresh camera animation for each intermediate window size.
  await page.evaluate(() => {
    const canvas = document.querySelector('.graph-canvas');
    window.resizeAnimations = 0;
    window.resizeWatcher = new MutationObserver(records => { window.resizeAnimations += records.length; });
    window.resizeWatcher.observe(canvas, { attributes: true, attributeFilter: ['data-moving'] });
  });
  const originalSize = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].getSize());
  for (const delta of [24, 50, 90, 50, 0]) {
    await app.evaluate(({BrowserWindow}, size) => BrowserWindow.getAllWindows()[0].setSize(...size), originalSize.map(value => value - delta));
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  assert.equal(await page.evaluate(() => {
    window.resizeWatcher.disconnect();
    return window.resizeAnimations;
  }), 0, 'camera animations restarted during window resize');

  const dots = nodes.locator('.graph-dot');
  const spot = await dots.first().boundingBox();
  const pointer = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 };
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  await page.mouse.move(pointer.x + 12, pointer.y + 15, { steps: 4 });
  await page.mouse.up();
  assert.equal(await page.locator('#state-inspector').isVisible(), false);
  // The same elements must survive projection into, through and out of focus.
  await page.evaluate(() => {
    const objects = [...document.querySelectorAll('.graph-node, .graph-edge > path:first-of-type')];
    window.checkScene = () => objects.every((e) => e.isConnected);
  });
  async function checkFocus() {
    const result = await page.evaluate(() => {
      const stage = document.querySelector('.graph-canvas').getBoundingClientRect();
      const nodes = [...document.querySelectorAll('.graph-node')];
      const edges = [...document.querySelectorAll('.graph-edge')];
      const center = nodes.find((n) => n.getAttribute('aria-pressed') === 'true').dataset.id;
      const near = new Set([center]);
      for (const {
        dataset: { from, to },
      } of edges) {
        if (from === center) near.add(to);
        if (to === center) near.add(from);
      }
      const visible = (el) => getComputedStyle(el).visibility === 'visible';
      return {
        nodes: nodes.every((n) => visible(n) === near.has(n.dataset.id)),
        edges: edges.every((e) => visible(e) === (near.has(e.dataset.from) || near.has(e.dataset.to))),
        parked: nodes
          .filter((n) => !near.has(n.dataset.id))
          .every((n) => {
            const { e: x, f: y } = n.getScreenCTM();
            return (
              (x < stage.left || x > stage.right || y < stage.top || y > stage.bottom) &&
              n.getAttribute('aria-hidden') === 'true' &&
              n.tabIndex < 0
            );
          }),
        count: near.size,
      };
    });
    assert.ok(result.nodes && result.edges && result.parked, JSON.stringify(result));
    return result.count;
  }
  async function travel(command, direction) {
    const samples = await page.evaluate(async (command) => {
      const camera = document.querySelector('.graph-nodes').parentNode;
      const observed = document.querySelector('.graph-node[aria-pressed=true]');
      const matrix = () => {
        const { a, e, f } = camera.transform.baseVal.consolidate().matrix;
        return [a, e, f, observed?.getScreenCTM().e ?? 0];
      };
      const samples = [matrix()];
      let target, expanding, neighbor, originalPath;
      let stretch = 1, squash = 1, neighborStretch = 1;
      if (command === 'first') target = document.querySelector('.graph-node');
      else if (command === 'next') {
        const id = document.querySelector('.graph-node[aria-pressed=true]').dataset.id;
        const edge = document.querySelector(`.graph-edge[data-from="${id}"]:not([data-to="${id}"])`);
        target = document.querySelector(`.graph-node[data-id="${edge.dataset.to}"]`);
        expanding = document.querySelector(`.graph-edge[data-from="${edge.dataset.to}"] path`);
        neighbor = document.querySelector(`.graph-node[data-id="${expanding.parentElement.dataset.to}"]`);
        originalPath = expanding.getAttribute('d');
        if (getComputedStyle(neighbor).visibility !== 'hidden')
          throw new Error('Expected a boundary transition');
      } else if (command.startsWith('pinch')) {
        const svg = document.querySelector('.graph-canvas');
        const rect = svg.getBoundingClientRect();
        svg.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            clientX: rect.x + rect.width / 2,
            clientY: rect.y + rect.height / 2,
            deltaY: command === 'pinch-in' ? -20 : 20,
          }),
        );
      } else target = document.getElementById(command);
      target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      if (expanding && expanding.getAttribute('d') !== originalPath)
        throw new Error('Boundary edge jumped on click');
      samples.push(matrix());
      const end = performance.now() + 520;
      do {
        await new Promise(requestAnimationFrame);
        if (!window.checkScene()) throw new Error('Graph objects or geometry changed during ' + command);
        if (expanding) {
          if (getComputedStyle(expanding).visibility !== 'visible') throw new Error('Boundary edge vanished');
          const end = expanding.getPointAtLength(expanding.getTotalLength());
          const m = neighbor.transform.baseVal.consolidate().matrix;
          const deformation = node => node.querySelector('.graph-dot').parentNode.transform.baseVal.consolidate()?.matrix ?? new DOMMatrix();
          const rim = new DOMPoint(end.x - m.e, end.y - m.f).matrixTransform(deformation(neighbor).inverse());
          const alongTravel = deformation(target).a;
          stretch = Math.max(stretch, alongTravel);
          squash = Math.min(squash, alongTravel);
          neighborStretch = Math.max(neighborStretch, deformation(observed).a);
          const box = neighbor.closest('svg').getBoundingClientRect();
          const screen = neighbor.getScreenCTM();
          if (
            screen.e > box.left &&
            screen.e < box.right &&
            screen.f > box.top &&
            screen.f < box.bottom &&
            Math.abs(Math.hypot(rim.x, rim.y) - 20) > 1
          )
            throw new Error('Edge detached from the entering state');
        }
        samples.push(matrix());
      } while (performance.now() < end);
      if (expanding) {
        if (stretch < 1.045 || stretch > 1.081 || squash > 0.99 || squash < 0.959 || neighborStretch < 1.045)
          throw new Error('Walker deformation outside the tuned range: ' + JSON.stringify({stretch, squash, neighborStretch}));
        window.walkerPeaks = {stretch, squash, neighborStretch};
      }
      return samples;
    }, command);
    assert.deepEqual(samples[0], samples[1], command + ' starts at the current camera');
    const axis = direction ? 0 : [3, 1, 2].find((i) => Math.abs(samples[0][i] - samples.at(-1)[i]) > 1);
    assert.ok(axis !== undefined);
    const first = samples[0][axis],
      last = samples.at(-1)[axis];
    if (direction) assert.equal(Math.sign(last - first), direction, command);
    assert.ok(
      samples.some((m) => m[axis] > Math.min(first, last) && m[axis] < Math.max(first, last)),
      command + ' travels through intermediate frames',
    );
  }
  await travel('zoom-in', 1);
  await travel('zoom-out', -1);
  await travel('pinch-in', 1);
  await travel('pinch-out', -1);
  await travel('first', 1);
  await page.locator('#state-inspector').waitFor();
  const inspector = page.locator('#state-inspector');
  const dimensions = () => inspector.evaluate(el => [el.clientHeight, ...[...el.querySelectorAll('.inspect-section')].map(col => col.clientWidth)]);
  const before = await dimensions();
  const topHandle = await page.getByRole('separator', {name: 'Resize state inspector'}).boundingBox();
  await page.mouse.move(topHandle.x + topHandle.width / 2, topHandle.y + topHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(topHandle.x + topHandle.width / 2, topHandle.y + topHandle.height / 2 - 50, {steps: 4});
  await page.mouse.up();
  assert.equal((await dimensions())[0], before[0] + 50);
  await page.getByRole('separator', {name: 'Resize incoming column'}).press('ArrowRight');
  const expandedIncoming = await dimensions();
  assert.ok(Math.abs(expandedIncoming[1] - before[1] - 24) <= 1);
  assert.equal(expandedIncoming[3], before[3]);
  await page.getByRole('separator', {name: 'Resize values column'}).press('ArrowLeft');
  const resized = await dimensions();
  assert.ok(Math.abs(resized[3] - before[3] - 24) <= 1);
  assert.equal(resized[1], expandedIncoming[1]);

  assert.equal(await nodes.count(), 24);
  assert.equal(await page.locator('.graph-edge').count(), 24);
  assert.ok(await page.locator('#state-values').isVisible());
  assert.equal(await page.locator('.state-valuations dt').innerText(), 'phase');
  const current = Number(await page.locator('.state-valuations dd').innerText());
  assert.ok(await page.locator('#state-outgoing').isVisible());
  assert.match(
    await page.locator('#state-outgoing .state-transition').getAttribute('title'),
    new RegExp(`phase: ${current} → ${(current + 1) % 24}`),
  );
  async function assertValuationLabels() {
    const labels = await panel.evaluate((el) =>
      [
        el.textContent,
        ...[...el.querySelectorAll('[aria-label], [title]')].flatMap((n) => [
          n.getAttribute('aria-label'),
          n.getAttribute('title'),
        ]),
      ].join(' '),
    );
    assert.doesNotMatch(labels, /\bS\d+\b/);
  }
  await assertValuationLabels();
  await screenshot('neighborhood');
  assert.equal(await checkFocus(), 3);
  for (const id of ['zoom-in', 'zoom-out', 'zoom-fit'])
    assert.equal(await page.locator('#' + id).isDisabled(), true);
  const focusedCamera = page.locator('.graph-nodes').locator('..');
  const locked = await focusedCamera.getAttribute('transform');
  await page.locator('.graph-canvas').dispatchEvent('wheel', { ctrlKey: true, deltaY: -60 });
  await page.waitForTimeout(150);
  assert.equal(await focusedCamera.getAttribute('transform'), locked);
  await travel('next', 0);
  console.log('Measured walker scales', await page.evaluate(() => window.walkerPeaks));
  assert.equal(await checkFocus(), 3);
  const ordering = await page.evaluate(() => {
    const id = document.querySelector('.graph-node[aria-pressed=true]').dataset.id;
    const left = document.querySelector(`.graph-edge[data-to="${id}"]`).dataset.from;
    const right = document.querySelector(`.graph-edge[data-from="${id}"]`).dataset.to;
    const x = (n) => document.querySelector(`.graph-node[data-id="${n}"]`).getScreenCTM().e;
    return x(left) < x(id) && x(id) < x(right);
  });
  assert.ok(ordering, 'Predecessor, selected state and successor appear in order');
  // Interrupt two forward steps, then reverse to the starting neighborhood.
  const motion = await page.evaluate(async () => {
    const selected = () => document.querySelector('.graph-node[aria-pressed=true]');
    const start = selected();
    let stretched = false;
    for (const direction of ['outgoing', 'outgoing', 'incoming', 'incoming']) {
      const before = selected().getScreenCTM();
      const old = selected();
      document.querySelector('#state-' + direction + ' .state-transition').click();
      const after = old.getScreenCTM();
      if (Math.hypot(after.e - before.e, after.f - before.f) > 0.01)
        throw new Error('Interrupted node jumped at the click');
      for (let frame = 0; frame < 4; frame++) {
        await new Promise(requestAnimationFrame);
        const node = selected();
        const glyph = node.querySelector('.graph-dot').parentNode;
        const shape = glyph.transform.baseVal.consolidate()?.matrix;
        if (shape) {
          if (Math.abs(shape.a * shape.d - shape.b * shape.c - 1) > 0.0001 || glyph.contains(node.querySelector('.node-caption')))
            throw new Error('Stretch changed node area or distorted its caption');
          stretched ||= Math.abs(shape.a - 1) > 0.001 || Math.abs(shape.b) > 0.001;
        }
      }
    }
    return { returned: start === selected(), stretched };
  });
  assert.deepEqual(motion, { returned: true, stretched: true });
  await page.waitForFunction(() => !document.querySelector('.graph-canvas').hasAttribute('data-moving'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.ok(await page.locator('#state-incoming').isVisible());
  await page.locator('#state-incoming .state-transition').click();
  const centered = await page.locator('.graph-node[aria-pressed=true]').evaluate((node) => {
    const stage = node.closest('svg').getBoundingClientRect();
    return Math.abs(node.getScreenCTM().e - (stage.x + stage.width / 2)) < 1;
  });
  assert.ok(centered, 'Reduce Motion immediately centers the selection');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.ok(await page.locator('#state-outgoing').isVisible());
  await page.locator('#state-outgoing .state-transition').click();
  assert.ok(await page.locator('#state-incoming').isVisible());
  assert.match(
    await page.locator('#state-incoming .state-transition').getAttribute('title'),
    new RegExp(`phase: ${current} → ${(current + 1) % 24}`),
  );
  await page.locator('#state-incoming .state-transition').click();
  assert.ok(await page.locator('#state-values').isVisible());
  assert.equal(Number(await page.locator('.state-valuations dd').innerText()), current);
  await travel('graph-overview', -1);
  assert.equal(await nodes.count(), 24);
  const restored = await dots.first().boundingBox();
  assert.ok(
    Math.abs(restored.x - spot.x) < 2 && Math.abs(restored.y - spot.y) < 2,
    'Back fits the entire overview even after panning',
  );
  await panel.press('Control+z');
  assert.equal(Number(await page.locator('.state-valuations dd').innerText()), current);
  await page.locator('#state-outgoing .state-transition').click();
  assert.equal(Number(await page.locator('.state-valuations dd').innerText()), (current + 1) % 24);
  assert.ok(await page.locator('#graph-forward').isDisabled(), 'Choosing a different route drops forward history');
  await overview.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  assert.equal(Number(await page.locator('.state-valuations dd').innerText()), (current + 1) % 24);
  await overview.click();
  const back = page.locator('#graph-back');
  const forward = page.locator('#graph-forward');
  const navBoxes = () => Promise.all([overview, back, forward].map(button => button.boundingBox()));
  const positions = await navBoxes();
  const backSpot = positions[1];
  for (let i = 0; i < 25; i++) await page.mouse.click(backSpot.x + backSpot.width / 2, backSpot.y + backSpot.height / 2);
  assert.ok(await back.isDisabled() && await forward.isEnabled());
  assert.deepEqual(await navBoxes(), positions);
  assert.equal(await page.locator('.graph-canvas').getAttribute('data-mode'), 'overview');
  await page.mouse.click(backSpot.x + backSpot.width / 2, backSpot.y + backSpot.height / 2);
  assert.ok(await back.isDisabled() && await overview.isDisabled());
  await nodes.first().focus();
  await page.keyboard.press('Enter');
  await page.locator('#state-inspector').waitFor();
  await page.locator('#state-values').focus();
  await page.keyboard.press('Escape');
  assert.equal(await nodes.count(), 24);

  async function openModel(file, expectNodes = true) {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await page.getByRole('button', { name: 'Open model', exact: true }).click();
    await page.waitForFunction(
      ({name, expectNodes}) =>
        document.querySelector('.document-tab.is-current .tab-filename')?.textContent === name &&
        document.querySelector('#graph-spinner').hidden &&
        (expectNodes ? document.querySelector('.graph-node') :
          document.querySelector('#graph-message:not([hidden]), #graph-warning:not([hidden])')),
      {name: path.basename(file), expectNodes},
    );
  }
  // In a five-state ring, the far endpoint of the newly revealed boundary edge
  // previously terminated a different boundary edge on the opposite side.
  const ring = path.join(temp, 'ring.smv');
  await writeFile(ring, 'MODULE main\nVAR phase : 0..4;\nASSIGN init(phase) := 0; next(phase) := (phase + 1) mod 5;\n');
  await openModel(ring);
  await page.locator('.graph-node[aria-label="phase = 0"] .graph-dot').click();
  await page.waitForTimeout(480);
  async function checkEnteringSide(select, from, to, side) {
    const frames = await page.evaluate(async ({ select, from, to, side }) => {
      const node = (phase) => document.querySelector(`.graph-node[aria-label="phase = ${phase}"]`);
      const edge = document.querySelector(`.graph-edge[data-from="${node(from).dataset.id}"][data-to="${node(to).dataset.id}"]`);
      const stroke = edge.querySelector('path');
      const rect = edge.closest('svg').getBoundingClientRect();
      const center = (rect.left + rect.right) / 2;
      if (getComputedStyle(edge).visibility !== 'hidden') throw new Error('Expected an offscreen transition');
      node(select).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const frames = [];
      const deadline = performance.now() + 450;
      do {
        await new Promise(requestAnimationFrame);
        if (getComputedStyle(edge).visibility === 'hidden' || +getComputedStyle(stroke).strokeOpacity < 0.02) continue;
        const bounds = stroke.getBoundingClientRect();
        frames.push(side > 0 ? bounds.left - center : center - bounds.right);
      } while (performance.now() < deadline);
      return frames;
    }, { select, from, to, side });
    assert.ok(frames.length > 1, 'Boundary edge enters the viewport');
    assert.ok(Math.min(...frames) > 0, `Revealed ${from} → ${to} crossed the center during the step to ${select}`);
  }
  await checkEnteringSide(1, 2, 3, 1);
  await checkEnteringSide(0, 3, 4, -1);

  const pair = path.join(temp, 'paired.smv');
  await writeFile(
    pair,
    'MODULE main\nVAR a : boolean; b : boolean;\nASSIGN init(a) := FALSE; init(b) := FALSE; next(a) := !a; next(b) := !b;\n',
  );
  await openModel(pair);
  await dots.first().click();
  assert.equal(await page.locator('.graph-edge').count(), 2);
  const heightBefore = await page.locator('#graph-stage').boundingBox();
  await page.locator('#state-outgoing .transition-more').click();
  assert.equal((await page.locator('#graph-stage').boundingBox()).height, heightBefore.height);
  assert.equal(await page.locator('.transition-differences:visible li').count(), 2);
  await overview.click();

  const dense = path.join(temp, 'dense.smv');
  await writeFile(dense, 'MODULE main\nVAR index : 0..31;\n');
  await openModel(dense);
  assert.equal(await nodes.count(), 32);
  await dots.first().click();
  assert.equal(await page.locator('.graph-edge').count(), 32 * 32);
  assert.equal(
    await page
      .locator('.graph-edge')
      .evaluateAll((items) => items.filter((el) => el.dataset.from === el.dataset.to).length),
    32,
  );
  const captions = nodes.locator('.node-caption');
  assert.ok((await nodes.count()) > 3);
  assert.equal(await captions.count(), await nodes.count());
  assert.equal(await nodes.locator('text:not(.node-caption, .initial-label)').count(), 0);
  await page.waitForTimeout(480);
  assert.equal(await checkFocus(), 32);
  assert.equal(await nodes.locator('.node-caption:visible').count(), await nodes.count());
  assert.match(await captions.first().textContent(), /index = /);
  assert.ok(await page.locator('#state-outgoing').isVisible());
  assert.equal(await page.locator('#state-outgoing .state-transition').count(), 32);
  const loop = page.locator('#state-outgoing .state-transition').filter({hasText:'Self-loop'});
  const selectedBefore = await page.locator('.graph-node[aria-pressed=true]').getAttribute('data-id');
  await loop.click();
  await loop.locator('.playing-icon svg').waitFor();
  assert.equal(await page.locator('.graph-node[aria-pressed=true]').getAttribute('data-id'), selectedBefore);
  const arrowButton = page.locator('#state-outgoing .transition-arrow').first();
  await arrowButton.click();
  await arrowButton.locator('.playing-icon svg').waitFor();
  assert.equal(await page.locator('.graph-node[aria-pressed=true]').getAttribute('data-id'), selectedBefore);
  await page.locator('#state-outgoing .state-transition:enabled').last().click();
  await overview.click();
  assert.equal(await nodes.count(), 32);

  if (example) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openModel(example);
    const total = await nodes.count();
    await screenshot('example-overview');
    await dots.first().click();
    await page.waitForTimeout(480);
    await assertValuationLabels();
    await checkFocus();
    await screenshot('example-focus');
    await overview.click();
    assert.equal(await nodes.count(), total);
    console.log('Restored the complete overview of', path.basename(example), 'with', total, 'states.');
  }
  const traffic = path.join(temp, 'signal.smv');
  await writeFile(
    traffic,
    [
      'MODULE light',
      'VAR phase : {red, amber, green, blue}; fixed : boolean;',
      'IVAR branch : boolean;',
      'ASSIGN init(phase) := red;',
      'next(phase) := case phase = red & !branch : amber; phase = red : blue; phase = amber : green; TRUE : red; esac;',
      'init(fixed) := TRUE; next(fixed) := fixed;',
      'MODULE main',
      'VAR lamp : light;',
      'CTLSPEC AG (lamp.phase != green)',
      'LTLSPEC F G (lamp.phase = red)',
    ].join('\n'),
  );
  await openModel(traffic);
  assert.equal(await page.getByRole('button', { name: 'Link code and graph' }).count(), 0);
  const modelEnum = page.locator('#editor .view-line').filter({ hasText: 'VAR phase' });
  // Monaco may coalesce identically styled tokens in the same span.
  const amber = await modelEnum.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode,
        at = node.textContent.indexOf('amber');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 5);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
  });
  assert.ok(amber);
  await page.bringToFront();
  await page.mouse.move(amber.x, amber.y, { steps: 4 });
  await page.waitForFunction(() => document.querySelectorAll('.graph-node.code-match').length === 1);
  assert.match(await page.locator('.graph-node.code-match').getAttribute('aria-label'), /lamp.phase = amber/);
  await page.mouse.click(amber.x, amber.y);
  await page.mouse.move(0, 0);
  assert.equal(await page.locator('.graph-canvas').getAttribute('data-mode'), 'overview');
  assert.match(await page.locator('.graph-node.code-match').getAttribute('aria-label'), /lamp.phase = amber/);
  const selectedNode = page.locator('.graph-node[aria-pressed=true]');
  const greenDot = page.locator('.graph-node[aria-label*="lamp.phase = green"] .graph-dot');
  const hoverMarks = page.locator('#editor .hovered-valuation');
  const selectedMarks = page.locator('#editor .linked-valuation');
  await greenDot.hover();
  await hoverMarks.filter({ hasText: 'green' }).first().waitFor();
  assert.equal(await selectedMarks.count(), 0);
  await greenDot.click();
  await selectedMarks.filter({ hasText: 'green' }).first().waitFor();
  await page.locator('.graph-node[aria-label*="lamp.phase = amber"] .graph-dot').hover();
  await hoverMarks.filter({ hasText: 'amber' }).first().waitFor();
  assert.ok(await selectedMarks.filter({ hasText: 'green' }).count());
  assert.equal(await selectedMarks.filter({ hasText: 'amber' }).count(), 0);
  await page.mouse.move(0, 0);
  await hoverMarks.first().waitFor({ state: 'detached' });
  assert.ok(await selectedMarks.filter({ hasText: 'green' }).count());
  assert.match(await selectedNode.getAttribute('aria-label'), /lamp.phase = green/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#run').click();

  const traceRows = page.locator('.step button[data-step]');
  const row = (label) => traceRows.filter({ has: page.getByText(label, { exact: true }) });
  async function expectStep(label, phase) {
    assert.match(await row(label).getAttribute('aria-current'), /^step$/);
    assert.equal(await header.innerText(), heading);
    assert.equal(await overview.isVisible(), true);
    assert.equal(await page.locator('.graph-canvas').getAttribute('data-mode'), 'neighborhood');
    assert.ok(await page.locator('#graph-stage').isVisible());
    assert.ok((await selectedNode.getAttribute('aria-label')).includes('lamp.phase = ' + phase));
    const values = page.locator('#state-values');
    assert.equal(await values.locator('dl[title="lamp.phase"] dd').innerText(), phase);
    assert.equal(await values.locator('dl[title="lamp.fixed"] dd').innerText(), 'TRUE');
  }
  await page.getByRole('button', {name:'Values for State 1.1', exact:true}).click();
  await page.locator('.visit-values:visible dl[title="lamp.phase"] dd').click();
  await page.keyboard.press('ArrowDown');
  await expectStep('State 1.2', 'amber');
  await page.keyboard.press('ArrowLeft');
  await expectStep('State 1.1', 'red');
  assert.deepEqual(await dimensions(), resized);
  assert.equal(await page.getByRole('button', {name:'View counterexample'}).count(), 0);
  assert.equal(await panel.locator('select').count(), 0);
  const incoming = page.locator('#state-incoming');
  const outgoing = page.locator('#state-outgoing');
  assert.equal(await incoming.innerText(), 'Start of trace');
  assert.doesNotMatch(await outgoing.innerText(), /blue/);
  await outgoing.getByRole('button', {name:'State 1.2', exact:true}).click();
  await expectStep('State 1.2', 'amber');
  await incoming.getByRole('button', {name:'State 1.1', exact:true}).click();
  await expectStep('State 1.1', 'red');
  await incoming.press('Control+z');
  await expectStep('State 1.2', 'amber');
  await incoming.press('Control+Shift+z');
  await expectStep('State 1.1', 'red');
  assert.ok(await page.locator('#graph-forward').isDisabled());
  const phaseNode = phase => nodes.filter({has: page.locator('title').filter({hasText: 'lamp.phase = ' + phase})});
  const opacity = locator => locator.evaluate(el => Number(getComputedStyle(el).opacity));
  const outside = phaseNode('blue');
  assert.equal(await outside.getAttribute('aria-hidden'), 'false');
  const outsideOpacity = await opacity(outside);
  assert.ok(outsideOpacity === 0.3);
  for (const phase of ['red', 'amber', 'green']) assert.equal(await opacity(phaseNode(phase)), 1);
  const sides = () => panel.locator('.graph-node[aria-hidden=false]').evaluateAll(visible =>
    [...new Set(visible.map(node => Math.sign(node.transform.baseVal.getItem(0).matrix.e)))].sort());
  assert.deepEqual(await sides(), [0, 1]);
  const redId = await selectedNode.getAttribute('data-id');
  const traceEdge = async (from, to) => {
    const a = await phaseNode(from).getAttribute('data-id');
    const b = await phaseNode(to).getAttribute('data-id');
    return panel.locator(`.graph-edge[data-from="${a}"][data-to="${b}"]`);
  };
  assert.equal(await opacity(await traceEdge('red', 'amber')), 1);
  assert.ok(await opacity(await traceEdge('red', 'blue')) <= 0.3);
  // Green and red are both visited, but the first witness stops at green.
  assert.ok(await opacity(await traceEdge('green', 'red')) <= 0.3);
  const navigator = page.locator('#trace-nav');
  const expectPosition = label => page.waitForFunction(s => document.querySelector('#trace-position').textContent === s, label);
  assert.ok(await navigator.isVisible());
  assert.ok(await page.locator('#trace-prev').isDisabled());
  const details = page.locator('.visit-values:visible');
  const group = details.locator('.trace-instance').filter({has:page.getByText('lamp', {exact:true})});
  const phaseValue = group.locator('dl[title="lamp.phase"]');
  const disclosure = group.locator(':scope > summary > .icon');
  const direction = () => disclosure.evaluate(el => getComputedStyle(el).rotate);
  assert.ok(await disclosure.isVisible());
  assert.equal(await direction(), '90deg');
  const valueColumn = await details.locator('.trace-column-labels span').last().boundingBox();
  const nestedValue = await phaseValue.locator('dd').boundingBox();
  const textLeft = locator => locator.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });
  const variableColumn = await textLeft(details.locator('.trace-column-labels span').first());
  const groupLeft = await textLeft(group.locator(':scope > summary > span:not(.icon)'));
  const chevronBox = await disclosure.boundingBox();
  assert.ok(Math.abs(variableColumn - groupLeft) <= 1 && chevronBox.x + chevronBox.width < groupLeft);
  assert.ok(await textLeft(phaseValue.locator('dt')) > groupLeft);
  assert.ok(Math.abs(valueColumn.x - nestedValue.x) <= 1, 'Nested values align with the Value heading');
  assert.equal(await phaseValue.locator('dd').innerText(), 'red');
  await group.locator('summary').first().click();
  assert.equal(await phaseValue.isVisible(), false);
  assert.ok(await disclosure.isVisible());
  await disclosure.evaluate(el => Promise.allSettled(el.getAnimations().map(animation => animation.finished)));
  assert.equal(await direction(), 'none', 'Collapsed instance chevron points right');
  await group.locator('summary').first().press('ArrowRight');
  await expectStep('State 1.2', 'amber');
  await page.keyboard.press('ArrowLeft');
  await expectStep('State 1.1', 'red');
  await group.locator('summary').first().click();
  await phaseNode('amber').locator('.graph-dot').click();
  await expectStep('State 1.2', 'amber');
  const sections = details.locator('.visit-section');
  assert.deepEqual(await sections.evaluateAll(items => items.map(el => el.getAttribute('aria-label'))), ['Transition inputs', 'State changes']);
  assert.match(await sections.first().locator('h4').innerText(), /1\.1 → 1\.2/);
  assert.deepEqual(await sections.last().locator('dl[title="lamp.phase"] dd').allTextContents(), ['red', 'amber']);
  await phaseNode('red').locator('.graph-dot').click();
  await expectStep('State 1.1', 'red');
  await row('State 1.1').press('ArrowDown');
  await expectPosition('State 1.2');
  assert.ok(await row('State 1.2').evaluate(el => el === document.activeElement));
  assert.deepEqual(await sides(), [-1, 0, 1]);
  await page.keyboard.press('ArrowLeft');
  await expectPosition('State 1.1');
  await page.getByRole('button', {name:'Settings',exact:true}).click();
  await page.locator('#vim-enabled').check();
  await page.locator('#vim-enabled:not([aria-busy=true])').waitFor();
  await page.getByRole('button', {name:'Close settings'}).click();
  await page.waitForFunction(() => document.querySelector('#editor').contains(document.activeElement));
  for (const surface of ['properties', 'value', 'graph']) {
    for (const [key, label] of [['j','State 1.2'], ['k','State 1.1'], ['l','State 1.2'], ['h','State 1.1'],
      ['ArrowRight','State 1.2'], ['ArrowUp','State 1.1'], ['ArrowDown','State 1.2'], ['ArrowLeft','State 1.1']]) {
      if (surface === 'graph') await selectedNode.focus();
      else if (surface === 'value') await details.locator('dd:visible').first().click();
      else await page.locator('.step [aria-current=step]').focus();
      await page.keyboard.press(key);
      assert.equal(await page.locator('#trace-position').textContent(), label,
        surface + ' ' + key + ' from ' + await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120)));
    }
  }
  await page.locator('#trace-next').click();
  await expectPosition('State 1.2');
  await page.locator('#trace-prev').click();
  await expectPosition('State 1.1');
  await page.getByRole('button', {name:'Settings',exact:true}).click();
  await page.locator('#vim-enabled').uncheck();
  await page.locator('#vim-enabled:not([aria-busy=true])').waitFor();
  await page.getByRole('button', {name:'Close settings'}).click();
  await page.waitForFunction(() => document.querySelector('#editor').contains(document.activeElement));

  assert.equal(await row('Input 1.2').count(), 0, 'A transition and its destination share one keyboard stop');
  await row('State 1.2').press('Enter');
  await expectStep('State 1.2', 'amber');
  const detail = page.locator('#state-values [role="group"][aria-label="Transition inputs"]');
  assert.equal(await detail.locator('dl[title="lamp.branch"] dd').innerText(), 'FALSE');
  assert.match(await detail.innerText(), /FALSE/);
  const marked = page.locator('.graph-edge.trace-transition');
  assert.equal(await marked.locator('path').first().evaluate(el => getComputedStyle(el).strokeDasharray), 'none');
  // The selected arrival, the next traced edge and a hovered alternative
  // share one shaft width. Color and opacity distinguish the recorded path.
  await selectedNode.hover();
  const edgeStyle = edge => edge.locator('path').first().evaluate(el => {
    const {stroke, strokeWidth} = getComputedStyle(el);
    return {stroke, strokeWidth};
  });
  const arrival = await edgeStyle(marked);
  const departure = await edgeStyle(await traceEdge('amber', 'green'));
  const alternative = await edgeStyle(await traceEdge('red', 'blue'));
  assert.deepEqual(arrival, departure);
  assert.equal(arrival.strokeWidth, alternative.strokeWidth);
  assert.equal(await opacity(await traceEdge('red', 'blue')), 0.3);
  await page.mouse.move(0, 0);
  assert.equal(await marked.getAttribute('data-from'), redId);
  assert.equal(await marked.getAttribute('data-to'), await selectedNode.getAttribute('data-id'));
  await row('State 1.2').click();
  await expectStep('State 1.2', 'amber');
  await row('State 1.3').click();
  await expectStep('State 1.3', 'green');
  assert.equal(await detail.locator('dl[title="lamp.branch"] dd').innerText(), 'FALSE');
  assert.match(await detail.innerText(), /FALSE/);
  await row('State 1.2').click();
  await expectStep('State 1.2', 'amber');

  await page.locator('details.spec').nth(1).locator('summary').click();
  await row('State 2.1').click();
  await expectStep('State 2.1', 'red');
  const secondTrace = page.locator('details.spec').nth(1).locator('.trace');
  for (const toggle of await secondTrace.locator('.visit-toggle').all())
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  const phases = await secondTrace.locator('dl[title="lamp.phase"] dd:last-child').allTextContents();
  for (const phase of ['amber', 'green', 'blue'])
    assert.equal(await opacity(phaseNode(phase)) === 1, phases.includes(phase));
  const loopStart = traceRows.filter({ hasText: 'loop starts' });
  const loopLabel = await loopStart.locator('.step-id').first().innerText();
  const final = page.locator('details.spec[open] .step button[data-step]').last();
  const finalLabel = await final.locator('.step-id').first().innerText();
  await final.click();
  await expectStep(finalLabel, 'red');
  assert.equal(await outgoing.innerText(), 'End of trace');
  await page.locator('#graph-back').click();
  await expectStep('State 2.1', 'red');
  await page.locator('#graph-forward').click();
  await expectStep(finalLabel, 'red');
  assert.ok(await page.locator('#trace-next').isDisabled());
  assert.deepEqual(await sides(), [-1, 0]);
  await final.press('ArrowDown');
  await expectPosition(finalLabel);
  assert.equal(await selectedNode.getAttribute('data-id'), redId);
  assert.notEqual(finalLabel, loopLabel);
  await row(loopLabel).click();
  await expectStep(loopLabel, 'red');
  assert.ok((await sides()).includes(1));

  await screenshot('counterexample');
  await overview.click();
  assert.equal(await page.locator('#state-inspector').isVisible(), false);
  assert.ok(await overview.isVisible() && await overview.isDisabled());
  assert.equal(await nodes.count(), 4);
  assert.equal(await marked.count(), 0);
  assert.equal(await panel.locator('.outside-trace').count(), 0);
  assert.equal(await page.locator('.step [aria-current="step"]').count(), 0);
  await row('State 1.1').click();
  await expectStep('State 1.1', 'red');
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.insertText('-- edited after verification\n');
  await page.getByText('Model changed since check', { exact: true }).waitFor();
  await expectStep('State 1.1', 'red');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.document-tab.is-current:not(.is-dirty)'));
  const large = path.join(temp, 'large.smv');
  await writeFile(large, 'MODULE main\nVAR phase : 0..512;\nASSIGN init(phase) := 0; next(phase) := (phase + 1) mod 513;\nINVARSPEC phase != 1\n');
  await openModel(large, false);
  assert.equal(await nodes.count(), 0);
  assert.match(await page.locator('#graph-message').innerText(), /512/);
  await page.locator('#run').click();
  await row('State 1.2').click();
  assert.match(await selectedNode.getAttribute('aria-label'), /phase = 1/);
  assert.ok(await page.getByText(/Showing trace transitions only/).isVisible());
  assert.equal(await panel.locator('.outside-trace').count(), 0);
  await row('State 1.2').press('Escape');
  assert.equal(await nodes.count(), 0);
  assert.ok(await overview.isVisible() && await overview.isDisabled());
  assert.equal(await page.locator('#state-inspector').isVisible(), false);
  assert.match(await page.locator('#graph-message').innerText(), /512/);
  const broken = path.join(temp, 'broken.smv');
  await writeFile(broken, 'MODULE main\nVAR n : boolean;\nASSIGN init(n) := ;\n');
  await openModel(broken, false);
  const warning = page.getByRole('button', { name: 'Graph diagnostic' });
  const tooltip = page.locator('#graph-warning-text');
  await warning.waitFor();
  assert.equal(await page.locator('#graph-message').isVisible(), false);
  assert.equal(await tooltip.isVisible(), false);
  await warning.hover();
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /line 3:.*syntax error/i);
  await page.mouse.move(0, 0);
  await warning.focus();
  assert.equal(await tooltip.isVisible(), true);

  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.keyboard.insertText('MODULE main\nVAR n : boolean;\nASSIGN init(n) := FALSE; next(n) := !n;\n');
  await page.waitForFunction(() => document.querySelectorAll('.graph-node').length === 2);
  assert.equal(await warning.isVisible(), false);
  await dots.first().click();
  await overview.waitFor();
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End');
  await page.keyboard.insertText('\nASSIGN init(n) := ;');
  await warning.waitFor();
  assert.equal(await nodes.count(), 2);
  assert.equal(await page.locator('.graph-edge').count(), 2);
  assert.deepEqual(await page.locator('.graph-canvas').evaluate(el => {
    const style = getComputedStyle(el);
    return [style.opacity, style.filter];
  }), ['1', 'none']);
  const backBounds = await overview.boundingBox(), warningBounds = await warning.boundingBox();
  assert.ok(warningBounds.x >= backBounds.x + backBounds.width);
  // The glyphs stay attached during a walk, including when the terminal
  // state takes on the selection fill and when returning to the overview.
  await page.locator('#editor .view-line').first().click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.keyboard.insertText('MODULE main\nVAR phase : {idle, running, done};\nINIT phase = idle\nTRANS (phase = idle & next(phase) = running) | (phase = running & next(phase) = done)');
  const start = nodes.filter({ has: page.locator('.initial-marker') });
  const finish = nodes.filter({ has: page.locator('.terminal-ring') });
  await finish.waitFor();
  if (await overview.isEnabled()) await overview.click();
  assert.equal(await start.getAttribute('aria-label'), 'phase = idle');
  assert.equal(await start.locator('.initial-marker text').textContent(), 'Initial');
  assert.equal(await finish.getAttribute('aria-label'), 'phase = done');
  const ringStroke = () => finish.locator('.terminal-ring').evaluate(el => getComputedStyle(el).stroke);
  const ordinaryStroke = await ringStroke();
  const via = page.locator('.graph-node[aria-label="phase = running"]');
  await via.locator('.graph-dot').click();
  assert.equal(await via.locator('.terminal-ring, .state-ring').count(), 0);
  await finish.locator('.graph-dot').click();
  assert.equal(await finish.getAttribute('aria-pressed'), 'true');
  assert.notEqual(await ringStroke(), ordinaryStroke);
  await screenshot('selected-terminal');
  await overview.click();
  assert.equal(await ringStroke(), ordinaryStroke);
  await screenshot('state-markers');
  assert.equal(await nodes.count(), 3);
  assert.equal(await panel.locator('.graph-edge').count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    'Verified graph motion, source highlights, trace states, transition inputs, repeated visits, and loop navigation.',
  );
} finally {
  if (app) {
    // A failed edit assertion can leave this disposable fixture dirty.
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
    await app.close();
  }
  await rm(temp, { recursive: true, force: true });
}

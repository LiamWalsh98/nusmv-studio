import assert from 'node:assert/strict';
import test from 'node:test';
import { focusedLayout, walkMotion } from './ui/focus-layout.js';

function walker(pairs) {
  const edges = pairs.map(([from, to]) => ({ from, to }));
  const ids = [...new Set(pairs.flat())];
  const home = new Map(ids.map((id, i) => [id, { x: Math.cos(i) * 100, y: Math.sin(i) * 100 }]));
  const captions = new Map(ids.map(id => [id, [id]]));
  function layout(id) {
    return focusedLayout({
      id, edges, home, captions, width: 600, height: 360,
      route: (edge, a, b, obstacles, alpha, outside) =>
        [a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2, b.x, b.y, alpha, outside],
    });
  }
  function move(from, to, previous, selected, direction) {
    const halfWidth = 300 / to.scale;
    const sample = walkMotion(from, to, edges, { previous, selected, direction, left: -halfWidth, right: halfWidth, halfWidth });
    return t => sample(t, -halfWidth, halfWidth);
  }
  return { layout, move };
}

test('a newly exposed stroke stays on the entry side, including when walking backwards', () => {
  const { layout, move } = walker([['0','1'], ['1','2'], ['2','3'], ['3','4'], ['4','0']]);
  for (const [previous, selected, direction, i] of [['0','1',1,2], ['1','0',-1,3]]) {
    const from = layout(previous), to = layout(selected);
    const at = move(from, to, previous, selected, direction);
    for (let t = 0.01; t < 1; t += 0.03) {
      const frame = at(t);
      const [x, , control, , end, , opacity] = frame.paths[i];
      assert.ok(opacity > 0);
      for (const p of [x, control, end]) assert.ok(direction * p > 0, 'new boundary stroke crossed the center');
    }
  }
});

test('opposite ports for one remote state retract locally and preserve a reversal in flight', () => {
  // X is adjacent to B and L. Walking A → B should bring X in from B's right
  // port, even though the old neighborhood also projected X out from L's left.
  const { layout, move } = walker([['L','A'], ['A','B'], ['L','X'], ['B','X'], ['X','R']]);
  const from = layout('A'), to = layout('B');
  const at = move(from, to, 'A', 'B', 1);
  const frame = at(0.38);
  const leftStroke = frame.tails.get(2)[0];
  assert.ok(leftStroke[0] < 0 && leftStroke[4] <= leftStroke[0]);
  assert.ok(frame.nodes.get('X')[0] > 0);
  assert.ok(frame.paths[3][0] > 0 && frame.paths[3][4] > frame.paths[3][0]);
  const reverse = move(frame, from, 'B', 'A', -1);
  const first = reverse(0);
  assert.deepEqual(first.nodes.get('X'), frame.nodes.get('X'));
  // A rerouted stroke can move from primary to tail at reversal. Every visible
  // piece must still begin at the exact endpoints that were just on screen.
  for (const [i, path] of frame.paths.entries()) {
    const oldStrokes = [path, ...(frame.tails.get(i) ?? [])].filter(p => p[6] > 0);
    const newStrokes = [first.paths[i], ...(first.tails.get(i) ?? [])].filter(p => p[6] > 0);
    for (const p of oldStrokes) assert.ok(newStrokes.some(q => p.every((v, j) => Math.abs(v - q[j]) < 1e-6)));
  }
});

test('a second forward click leaves a superseded entrance offscreen', () => {
  const { layout, move } = walker([['A','B'], ['B','C'], ['B','X'], ['X','R']]);
  const firstStep = move(layout('A'), layout('B'), 'A', 'B', 1);
  const interrupted = firstStep(0.01);
  const target = layout('C');
  const rightBoundary = 300 / target.scale;
  const secondStep = move(interrupted, target, 'B', 'C', 1);
  for (let t = 0; t < 1; t += 0.05)
    assert.ok(secondStep(t).nodes.get('X')[0] > rightBoundary, 'superseded glyph crossed the stage');
});

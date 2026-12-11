import test from 'node:test';
import assert from 'node:assert/strict';
import { runModel } from './checker.mjs';
import { parseCheckOutput } from './ui/nusmv-output.js';
import { buildTraceWalk } from './ui/trace-walk.js';

const trace = parseCheckOutput([
  '-- specification G !done is false',
  '  -> State: 1.1 <-',
  '    done = FALSE',
  '    mode = "a,b"',
  '    parked = TRUE',
  '  -> Input: 1.2 <-',
  '    advance = TRUE',
  '  -- Loop starts here',
  '  -> State: 1.2 <-',
  '    done = TRUE',
  '    parked = FALSE',
  '  -> Input: 1.3 <-',
  '  -> State: 1.3 <-',
  '    done = FALSE',
  '    parked = TRUE',
  '  -> Input: 1.4 <-',
  '    advance = FALSE',
  '  -> State: 1.4 <-',
  '    done = TRUE',
  '    parked = FALSE',
].join('\n')).specs[0].trace;

const candidate = {
  nodes: [
    { id: 'b', label: 'mode = "a,b", done = TRUE' },
    { id: 'a', label: 'done = FALSE, mode = "a,b"' },
    { id: 'off-path', label: 'done = TRUE, mode = "c"' },
  ],
  edges: [
    { from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'b', to: 'off-path' },
  ],
};

test('a sparse counterexample walks the existing graph and preserves each visit and its inputs', () => {
  const walk = buildTraceWalk(trace, candidate);
  assert.equal(walk.graph, candidate);
  assert.equal(new Map(walk.valuesByNode.get('b')).get('parked'), 'FALSE');
  assert.deepEqual(walk.nodeIds, ['a', 'b', 'b', 'a', 'a', 'b', 'b']);
  assert.deepEqual(walk.inputValues, [
    null, [['advance', 'TRUE']], null, [['advance', 'TRUE']], null, [['advance', 'FALSE']], null,
  ]);
});

test('an incomplete or ambiguous preview falls back to exactly the transitions in the witness', () => {
  const extraNode = { id: 'duplicate', label: candidate.nodes[0].label };
  for (const preview of [
    null,
    { nodes: [], edges: [], note: 'Full graph unavailable' },
    { ...candidate, edges: [{ from: 'a', to: 'b' }] },
    { ...candidate, nodes: [...candidate.nodes, extraNode] },
    { ...candidate, nodes: candidate.nodes.map((node) => ({ ...node, label: node.label + ', guard = 0' })) },
  ]) {
    const { graph, nodeIds } = buildTraceWalk(trace, preview);
    assert.equal(graph.kind, 'counterexample');
    assert.ok(graph.nodes.every(node => !node.terminal), 'A trace endpoint alone cannot establish a model dead end.');
    assert.deepEqual(nodeIds, ['1', '2', '2', '1', '1', '2', '2']);
    assert.deepEqual(graph.edges.map((e) => [e.from, e.to]), [['1', '2'], ['2', '1']]);
    assert.deepEqual(graph.nodes[1].values, [['done', 'TRUE'], ['mode', '"a,b"'], ['parked', 'FALSE']]);
    assert.match(graph.note, /Only transitions in this counterexample/);
  }
});

test('an explicit unchanged state contributes a self-loop; a trailing input has no destination', () => {
  const trace = parseCheckOutput('-- specification F done is false\n -> State: 1.1 <-\n done = FALSE\n -- Loop starts here\n -> State: 1.2 <-\n -> Input: 1.3 <-').specs[0].trace;
  const walk = buildTraceWalk(trace, null);
  assert.deepEqual(walk.nodeIds, ['1', '1', null]);
  assert.deepEqual(walk.graph.edges.map(({from, to}) => [from, to]), [['1','1']]);
});

test('a real NuSMV witness with DEFINEs and IVARs selects nodes from the full model', async () => {
  const model = `MODULE main
VAR phase : {red, amber, green};
IVAR advance : boolean;
DEFINE parked := phase = red;
ASSIGN init(phase) := red;
next(phase) := case !advance : phase; phase = red : amber; phase = amber : green; TRUE : red; esac;
LTLSPEC G (phase != green)`;
  const binary = process.env.NUSMV || 'NuSMV';
  const result = await runModel(binary, model);
  const graph = await runModel(binary, model, true);
  const trace = parseCheckOutput(result.output).specs[0].trace;
  assert.ok(trace.steps.some((s) => s.kind === 'input'));
  assert.ok(trace.steps.some((s) => s.assignments.some((a) => a.name === 'parked')));
  const walk = buildTraceWalk(trace, graph);
  assert.equal(walk.graph, graph);
  const byId = new Map(graph.nodes.map((node) => [node.id, node.label]));
  for (const [i, step] of trace.steps.entries()) {
    if (step.kind !== 'input') continue;
    assert.equal(walk.nodeIds[i], walk.nodeIds[i + 1]);
    const before = byId.get(walk.nodeIds[i - 1]);
    const after = byId.get(walk.nodeIds[i + 1]);
    const input = new Map(walk.inputValues[i]);
    assert.equal(before !== after, input.get('advance') === 'TRUE');
  }
});

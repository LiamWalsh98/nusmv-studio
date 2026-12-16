import test from 'node:test';
import assert from 'node:assert/strict';
import { runModel } from '../../src/engine/checker.js';
const binary = process.env.NUSMV || 'NuSMV';
const source =
  'MODULE main\nVAR lamp : boolean;\nASSIGN init(lamp) := FALSE; next(lamp) := !lamp;\n';

function labeledEdges({ nodes, edges }) {
  const labels = new Map(nodes.map(node => [node.id, node.label]));
  return edges.map(({ from, to }) => [labels.get(from), labels.get(to)]).sort();
}

test('checker returns property outcomes and the counterexample', async () => {
  const { output, code } = await runModel(
    binary,
    source + 'SPEC AG AF lamp\nSPEC AG lamp',
  );
  assert.equal(code, 0);
  assert.match(output, /is true/);
  assert.match(output, /is false/);
  assert.match(output, /Counterexample/i);
});
test('graph contains the two reachable valuations and both directions', async () => {
  const { nodes, edges } = await runModel(binary, source, true);
  assert.deepEqual(nodes.map((n) => n.label).sort(), [
    'lamp = FALSE',
    'lamp = TRUE',
  ]);
  assert.deepEqual(labeledEdges({ nodes, edges }), [
    ['lamp = FALSE', 'lamp = TRUE'], ['lamp = TRUE', 'lamp = FALSE'],
  ]);
  assert.deepEqual(nodes.filter(n => n.initial).map(n => n.label), ['lamp = FALSE']);
  assert.ok(nodes.every(n => !n.terminal));
});
test('graph retains a quoted symbol containing an angle bracket', async () => {
  const graph = await runModel(binary, 'MODULE main\nVAR x : {"a<b", ok};', true);
  assert.deepEqual(graph.nodes.map(node => node.label).sort(), ['x = "a<b"', 'x = ok']);
  assert.equal(graph.edges.length, 4);
});
test('graph reports invalid syntax and stops before exporting a dense transition relation', async () => {
  await assert.rejects(runModel(binary, 'MODULE main\nVAR x : ;', true));
  const result = await runModel(binary, 'MODULE main\nVAR x : 0..128;', true);
  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.edges, []);
  assert.match(result.note, /16,641 fair transitions.*4,096 transitions/);
});
test('isolated initial states are also terminal', async () => {
  const result = await runModel(
    binary,
    'MODULE main\nVAR a : boolean;\nTRANS FALSE',
    true,
  );
  assert.deepEqual(result.edges, []);
  assert.equal(result.nodes.length, 2);
  assert.ok(result.nodes.every(node => node.initial && node.terminal));
});
test('a finite path keeps both transitions and only its dead end has a terminal marker', async () => {
  const graph = await runModel(binary, `MODULE main
VAR phase : {idle, running, done};
INIT phase = idle
TRANS (phase = idle & next(phase) = running) | (phase = running & next(phase) = done)`, true);
  assert.deepEqual(graph.nodes.filter(n => n.initial).map(n => n.label), ['phase = idle']);
  assert.deepEqual(graph.nodes.filter(n => n.terminal).map(n => n.label), ['phase = done']);
  assert.deepEqual(labeledEdges(graph), [
    ['phase = idle', 'phase = running'], ['phase = running', 'phase = done'],
  ]);
});

test('an unfair self-loop still has a successor and every allowed initial valuation is marked', async () => {
  const graph = await runModel(binary, `MODULE main
FROZENVAR tag : {"a<b", "c,d"};
IVAR enabled : boolean;
VAR x : boolean;
INIT !x
TRANS !x & next(x) = enabled
FAIRNESS FALSE`, true);
  const initial = graph.nodes.filter(n => n.initial);
  const terminal = graph.nodes.filter(n => n.terminal);
  assert.equal(initial.length, 2);
  assert.equal(terminal.length, 2);
  assert.ok(initial.every(n => !n.terminal && graph.edges.some(e => e.from === n.id && e.to === n.id)));
  assert.ok(terminal.every(n => !n.initial && !graph.edges.some(e => e.from === n.id)));
  assert.equal(graph.edges.length, 4);
});

test('a constant-only model can be checked without a transition export', async () => {
  const text = 'MODULE main\nDEFINE x := TRUE;\nSPEC AG x';
  assert.match((await runModel(binary, text)).output, /is true/);
  assert.match(
    (await runModel(binary, text, true)).note,
    /no encoded variables/,
  );
});

function counter(maximum) {
  return `MODULE main
VAR x : 0..${maximum};
ASSIGN init(x) := 0; next(x) := (x + 1) mod ${maximum + 1};
`;
}
test('a 128-state cycle draws every fair transition', async () => {
  const result = await runModel(binary, counter(127), true);
  assert.equal(result.nodes.length, 128);
  const cycle = Array.from({ length: 128 }, (_, i) => ['x = ' + i, 'x = ' + ((i + 1) % 128)]);
  assert.deepEqual(labeledEdges(result), cycle.sort());
});
test('an oversized cycle reports the full state count with no partial graph', async () => {
  const result = await runModel(binary, counter(1023), true);
  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.edges, []);
  assert.match(result.note, /1,024 reachable states.*512 states/);
});

test('a model wider than 24 bits with one reachable state still produces its full graph', async () => {
  const model = 'MODULE main\nVAR bits : unsigned word[30];\nASSIGN init(bits) := 0ud30_0; next(bits) := bits;';
  const result = await runModel(binary, model, true);
  assert.equal(result.nodes.length, 1);
  assert.equal(result.edges.length, 1);
  assert.equal(result.edges[0].from, result.edges[0].to);
});

test('lists indexed properties and runs only the selected property with reduction', async () => {
  const model = source + 'SPEC AG AF lamp\nSPEC AG lamp';
  const properties = await runModel(
    binary,
    model,
    false,
    undefined,
    'properties',
  );
  assert.deepEqual(
    properties.map((p) => p.index),
    [0, 1],
  );
  assert.match(properties[1].formula, /AG lamp/);
  const result = await runModel(binary, model, false, undefined, {
    property: 1,
    cone: true,
  });
  assert.equal(result.code, 0);
  assert.match(result.output, /is false/);
  assert.doesNotMatch(result.output, /is true/);
});

test('reports quantitative values with their module context separately from Boolean verdicts', async () => {
  const {parseCheckOutput} = await import('../../src/editor/nusmv-output.js');
  const {allowsConeReduction} = await import('../../src/shared/check-options.js');
  assert.equal(allowsConeReduction('-- COMPUTE\nSPEC AG TRUE'),true);
  assert.equal(allowsConeReduction('COMPUTE MAX [TRUE, FALSE]'),false);
  const result = parseCheckOutput('-- the result of MAX [ a , b ]  IN deviceis 132\n-- specification AG a is false');
  assert.equal(result.specs[0].value,'132');
  assert.equal(result.specs[0].formula,'MAX [ a , b ]  IN device');
  assert.equal(result.specs[1].holds,false);
});

test('parser preserves state and input rows and loop markers in reported order', async () => {
  const { parseCheckOutput } = await import('../../src/editor/nusmv-output.js');
  const { specs } = parseCheckOutput([
    '-- specification F done is false', 'Trace Description: LTL Counterexample',
    '  -> State: 1.1 <-', '    done = FALSE', '  -- Loop starts here',
    '  -> Input: 1.2 <-', '    _process_selector_ = main', '  -> State: 1.2 <-',
  ].join('\n'));
  assert.deepEqual(specs[0].trace.steps, [
    { kind:'state', id:'1.1', assignments:[{ name:'done', value:'FALSE' }], loop:false },
    { kind:'input', id:'1.2', assignments:[{ name:'_process_selector_', value:'main' }], loop:true },
    { kind:'state', id:'1.2', assignments:[], loop:false },
  ]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { runModel } from '../../src/engine/checker.js';
import { recordedTransition } from '../../src/shared/transition-labels.js';

async function graphFor(source) {
  const graph = await runModel(process.env.NUSMV || 'NuSMV', source, true);
  assert.ok(graph.nodes.length, graph.note);
  const names = new Map(graph.nodes.map(node => [node.id, node.label]));
  return (from, to) => {
    const edges = graph.edges.filter(edge => names.get(edge.from) === from && names.get(edge.to) === to);
    assert.equal(edges.length, 1, from + ' → ' + to);
    return edges[0];
  };
}

const switches = `MODULE main
IVAR Reset : boolean; Toggle : boolean;
VAR Light : boolean;
ASSIGN
  init(Light) := FALSE;
  next(Light) := case
    Reset : FALSE;
    Toggle : !Light;
    TRUE : Light;
  esac;`;

test('an incomplete trace input cannot select a particular branch of a shared edge', async () => {
  const edge = await graphFor(switches);
  const turnOff = edge('Light = TRUE', 'Light = FALSE');
  assert.equal(recordedTransition(turnOff, []), undefined);
  const step = recordedTransition(turnOff, [['Toggle', 'TRUE']]);
  assert.equal(step.kind, 'input');
  assert.doesNotMatch(step.label, /Reset|Guard/);
});

for (const fairness of ['', '\nFAIRNESS FALSE']) {
  test('case priority and input choices survive ' + (fairness ? 'interactive successor lists' : 'fair export'), async () => {
    const edge = await graphFor(switches + fairness);
    const off = 'Light = FALSE', on = 'Light = TRUE';
    const turnOn = edge(off, on);
    assert.equal(turnOn.kind, 'guard');
    assert.equal(turnOn.caption, '!Reset & Toggle');
    assert.match(turnOn.label, /Input .*Reset = FALSE/);
    const unplug = edge(on, off);
    assert.equal(unplug.choices.length, 3);
    for (const choice of unplug.choices) {
      const { Reset, Toggle } = Object.fromEntries(choice.inputs);
      if (Reset === 'TRUE') assert.deepEqual(choice.guards, ['Reset']);
      else {
        assert.equal(Toggle, 'TRUE');
        assert.deepEqual(choice.guards, ['!Reset & Toggle']);
      }
    }
    const loop = edge(on, on);
    assert.equal(loop.caption, '!Reset & !Toggle');
    assert.equal(edge(off, off).choices.length, 3);
  });
}

test('nested guards qualify module names, resolve formal parameters and preserve sets', async () => {
  const edge = await graphFor(`MODULE lamp(button)
VAR lit : boolean;
DEFINE active := button & !lit;
ASSIGN next(lit) := case
  active : case !lit : {FALSE, TRUE}; TRUE : lit; esac;
  TRUE : lit;
esac;
MODULE main
IVAR Press : boolean;
VAR Front : lamp(Press);`);
  const on = edge('Front.lit = FALSE', 'Front.lit = TRUE');
  assert.match(on.label, /Press & !Front\.lit/);
  assert.doesNotMatch(on.label, /button|active/);
  const off = edge('Front.lit = FALSE', 'Front.lit = FALSE');
  assert.equal(off.choices.length, 2);
  assert.notDeepEqual(off.choices[0].guards, off.choices[1].guards);
});

test('frozen valuations remain local to their own transition', async () => {
  const edge = await graphFor(`MODULE main
FROZENVAR mode : {hold, toggle};
VAR lamp : boolean;
ASSIGN next(lamp) := case mode = toggle : !lamp; TRUE : lamp; esac;`);
  assert.equal(edge('mode = toggle, lamp = TRUE', 'mode = toggle, lamp = FALSE').caption, 'mode = toggle');
  assert.equal(edge('mode = hold, lamp = TRUE', 'mode = hold, lamp = TRUE').caption, '!(mode = toggle)');
});

test('TRANS guards are matched to actual targets, including a finite path', async () => {
  const edge = await graphFor(`MODULE main
VAR phase : {idle, running, done};
INIT phase = idle
TRANS (phase = idle & next(phase) = running) | (phase = running & next(phase) = done)`);
  assert.equal(edge('phase = idle', 'phase = running').caption, 'phase = idle');
  assert.equal(edge('phase = running', 'phase = done').caption, 'phase = running');
});

test('multiple true TRANS alternatives remain alternatives, and an unguarded alternative prevents attribution', async () => {
  const disjunction = await graphFor(`MODULE main
VAR n : 0..2;
TRANS (n < 2 & next(n) = 0) | (n > 0 & next(n) = 0)`);
  assert.equal(disjunction('n = 1', 'n = 0').caption, '(n < 2) | (n > 0)');
  assert.equal(disjunction('n = 2', 'n = 0').caption, 'n > 0');
  const ambiguous = await graphFor(`MODULE main
VAR lamp : boolean;
TRANS (!lamp & next(lamp)) | next(lamp)`);
  assert.equal(ambiguous('lamp = FALSE', 'lamp = TRUE').kind, 'change');
});

test('unguarded inputs, changes and loops are never described as guards', async () => {
  const inputs = await graphFor('MODULE main\nIVAR target : boolean;\nVAR lamp : boolean;\nASSIGN next(lamp) := target;');
  const on = inputs('lamp = FALSE', 'lamp = TRUE');
  assert.equal(on.kind, 'input');
  assert.match(on.label, /Input .*target = TRUE/);
  assert.doesNotMatch(on.label, /Guard/);
  const plain = await graphFor('MODULE main\nVAR lamp : boolean;');
  assert.equal(plain('lamp = FALSE', 'lamp = TRUE').label, 'lamp: FALSE → TRUE');
  assert.equal(plain('lamp = TRUE', 'lamp = TRUE').kind, 'loop');
});

test('quoted symbols and punctuation survive guard evaluation', async () => {
  const edge = await graphFor(`MODULE main
IVAR cmd : {"a,b", "left:right", "cancel"};
VAR x : boolean;
ASSIGN next(x) := case cmd = "left:right" : TRUE; TRUE : FALSE; esac;`);
  assert.equal(edge('x = FALSE', 'x = TRUE').caption, 'cmd = "left:right"');
  assert.match(edge('x = FALSE', 'x = FALSE').label, /cmd = "a,b"/);
});

test('ternary guards select both the positive branch and the negative self-loop', async () => {
  const edge = await graphFor(`MODULE main
IVAR flip : boolean;
VAR flag : boolean;
ASSIGN next(flag) := flip ? !flag : flag;`);
  assert.equal(edge('flag = TRUE', 'flag = FALSE').caption, 'flip');
  assert.equal(edge('flag = TRUE', 'flag = TRUE').caption, '!flip');
});

test('a parenthesized sequence of TRANS alternatives retains every guard', async () => {
  const edge = await graphFor(`MODULE main
VAR p : 0..3;
TRANS (p = 0 & next(p) = 1) | (p = 1 & next(p) = 2) |
      (p = 2 & next(p) = 3) | (p = 3 & next(p) = 0)`);
  for (let i = 0; i < 4; i++)
    assert.equal(edge('p = ' + i, 'p = ' + (i + 1) % 4).caption, 'p = ' + i);
});

test('wide input models keep their graph when verbose transition rows exceed the preview budget', async () => {
  const flags = Array.from({ length: 72 }, (_, i) => 'flag' + i);
  const source = `MODULE main
IVAR flip : boolean;
VAR idx : 0..31;
${flags.map(n => n + ' : boolean;').join('\n')}
ASSIGN
${flags.map(n => 'init(' + n + ') := FALSE; next(' + n + ') := ' + n + ';').join('\n')}
`;
  const graph = await runModel(process.env.NUSMV || 'NuSMV', source, true);
  assert.equal(graph.nodes.length, 32, graph.note);
  assert.equal(graph.edges.length, 1024);
  assert.ok(graph.edges.every(edge => edge.kind === 'loop' || edge.kind === 'change'));
});

test('the graph limit preserves every choice without multiplying directed edges', async () => {
  const graph = await runModel(process.env.NUSMV || 'NuSMV', `MODULE main
IVAR action : 0..7;
VAR slot : 0..511;
ASSIGN init(slot) := 0;
next(slot) := case action = 0 : slot; TRUE : (slot + 1) mod 512; esac;`, true);
  assert.equal(graph.nodes.length, 512, graph.note);
  assert.equal(graph.edges.length, 1024);
  for (const edge of graph.edges) {
    const self = edge.from === edge.to;
    assert.equal(edge.choices.length, self ? 1 : 7);
    assert.equal(edge.caption, self ? 'action = 0' : '!(action = 0)');
  }
});

test('earlier case exclusions and simultaneous OR and XOR guards retain their precedence', async () => {
  const edge = await graphFor(`MODULE main
IVAR a : boolean; b : boolean; c : boolean;
VAR x : boolean; y : boolean;
ASSIGN
  next(x) := case a : FALSE; b | c : TRUE; TRUE : FALSE; esac;
  next(y) := case b xor c : TRUE; TRUE : FALSE; esac;`);
  const both = edge('x = FALSE, y = FALSE', 'x = TRUE, y = TRUE');
  assert.equal(both.caption, '(!a & (b | c)) & (b xor c)');
  assert.equal(both.choices.length, 2);
  for (const { inputs } of both.choices) {
    const { a, b, c } = Object.fromEntries(inputs);
    assert.equal(a, 'FALSE');
    assert.notEqual(b, c);
  }
  const first = edge('x = FALSE, y = FALSE', 'x = TRUE, y = FALSE');
  assert.equal(first.caption, '!a & (b | c) …');
  assert.match(first.label, /Matched guard .*\n[\s\S]*Other conditions are not shown/);
});

test('additional relations qualify a matched guard without attributing an unsupported cause', async () => {
  const edge = await graphFor(`MODULE main
VAR x : boolean; y : boolean;
IVAR press : boolean;
ASSIGN next(x) := case press : TRUE; TRUE : x; esac;
TRANS next(y) = x`);
  const first = edge('x = FALSE, y = FALSE', 'x = TRUE, y = FALSE');
  assert.equal(first.caption, 'press …');
  assert.match(first.label, /Matched guard +press/);
  assert.match(first.label, /Other conditions are not shown/);
  assert.doesNotMatch(first.label, /Guard +next/);
});

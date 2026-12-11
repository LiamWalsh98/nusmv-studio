import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';

// Run the same worker as the renderer, with a Web Worker message port in Node.
const { outputFiles } = await build({
  entryPoints: ['language/completion.worker.js'], bundle: true, platform: 'browser', write: false,
});
const worker = new Worker(`
  const { parentPort } = require('node:worker_threads');
  const self = { postMessage: (message, transfer) => parentPort.postMessage(message, transfer) };
  ${outputFiles[0].text}
  parentPort.on('message', data => self.onmessage({ data }));
`, { eval: true });
after(() => worker.terminate());
let id = 0;
async function request(message) {
  const reply = once(worker, 'message');
  worker.postMessage({ id: ++id, revision: id, ...message });
  const [response] = await reply;
  assert.equal(response.error, undefined);
  return response;
}
async function analyze(text, uri = 'inmemory:///first/model.smv') {
  const response = await request({ uri, text, operation: 'analyze' });
  return response.diagnostics.map(({ message, range, data }) => ({
    token: text.split('\n')[range.start.line].slice(range.start.character, range.end.character),
    message, code: data?.code,
  }));
}

test('underlines the offending name or expression and drops secondary errors', async () => {
  const diagnostics = await analyze(`MODULE meter
VAR level : 0..7;
MODULE main
VAR device : meter; led : boolean; phase : {warm, cold}; direction : {east, west};
CONSTANTS broken;
ASSIGN init(device.level) := FALSE;
       next(led) := case device.level : TRUE; TRUE : (led + 2); esac;
       next(phase) := {warm, broken, direction};
INIT device.missing.nested
INVAR !absent
TRANS led = device.level
JUSTICE device.level
COMPASSION (device.level, led)
CTLSPEC AG device.level
LTLSPEC device.level
INVARSPEC device.level in {TRUE, FALSE}`);
  assert.deepEqual(diagnostics.map(d => d.token).sort(),
    ['FALSE', 'device.level', '+', 'broken', 'direction', 'missing', 'absent', '=', 'device.level', 'device.level', 'AG', 'device.level', 'in'].sort());
  assert.match(diagnostics.find(d => d.token === 'missing').message, /Unknown member/);
  assert.match(diagnostics.find(d => d.token === 'absent').message, /Unknown symbol/);
  assert.match(diagnostics.find(d => d.token === 'FALSE').message, /initial assignment/);
});

test('resolves file-local modules, ISA, constants, enum values, arrays, and DEFINE expressions', async () => {
  const clean = `MODULE base
VAR lamp : boolean; mode : {low, high};
MODULE meter(source)
ISA base
DEFINE active := source.lamp;
MODULE main
VAR bank : array 0..1 of meter(self); lamp : boolean; bits : word[4];
DEFINE alias := bank[0].lamp;
ASSIGN init(bank[0].mode) := low;
       next(bank[0].mode) := {low, high};
       next(lamp) := case alias : {TRUE, FALSE}; TRUE : bank[0].active; esac;
       next(bits) := bits & !bits;
INIT (bits + bits) = bits
INVAR 2 in 0..4
FAIRNESS running
JUSTICE bank[0].running`;
  assert.deepEqual(await analyze(clean), []);
  const invalid = clean.replace('FAIRNESS running', 'FAIRNESS alias + 1');
  assert.deepEqual((await analyze(invalid)).map(d => d.token), ['+']);
  const other = 'MODULE main\nVAR obj : meter;\nISA base\nINIT low';
  assert.deepEqual((await analyze(other, 'inmemory:///second/model.smv')).map(d => d.token).sort(),
    ['base', 'low', 'meter']);
  assert.deepEqual(await analyze(clean), []);
});

test('waits for valid syntax, recovers on edit and terminates on cyclic DEFINEs', async () => {
  const unfinished = await analyze('MODULE main\nVAR x : ;\nINIT missing');
  assert(unfinished.length > 0 && unfinished.every(d => d.code === 'parsing-error'));
  const source = 'MODULE main\nVAR x : boolean;\nDEFINE first := second; second := first;\nINIT missing';
  assert.deepEqual((await analyze(source)).map(d => d.token), ['missing']);
  assert.deepEqual(await analyze(source.replace('INIT missing', 'INIT x')), []);
});

async function complete(marked, uri = 'inmemory:///first/model.smv', revision = id + 1) {
  const offset = marked.indexOf('|');
  assert.notEqual(offset, -1);
  const lines = marked.slice(0, offset).split('\n');
  const result = await request({ operation: 'complete', uri, revision, text: marked.replace('|', ''),
    position: { line: lines.length - 1, character: lines.at(-1).length } });
  return new Map(result.items.map(item => [item.label, item]));
}

const machine = `MODULE device(parameter)
VAR output : boolean; mode : {warm, cold};
IVAR input : boolean;
FROZENVAR serial : boolean;
DEFINE signal := output;
CONSTANTS reset;
MODULE main
VAR active : boolean; local--flag : boolean; bank : array 0..1 of device(active);
IVAR external : boolean;
DEFINE alias := bank[0].mode;
`;

test('completes assignment destinations separately from readable state', async () => {
  const cases = [
    ['ASSIGN init(bank[0].|', ['parameter', 'output', 'mode', 'serial'], ['input', 'signal', 'reset', 'warm']],
    ['ASSIGN next(bank[0].|', ['parameter', 'output', 'mode'], ['input', 'serial', 'signal', 'reset', 'warm']],
    ['ASSIGN bank[0].|', ['output'], ['serial', 'input', 'reset']],
    ['ASSIGN next(active) := TRUE;\n |', ['active', 'bank', 'init', 'next'], ['external', 'alias']],
    ['ASSIGN next(active) := next(bank[0].|)', ['input', 'serial', 'signal', 'reset', 'warm'], ['external']],
    ['INIT bank[0]. -- select a field\n si|', ['input', 'signal'], ['active']],
    ['INIT local--flag & |', ['active', 'external', 'alias'], ['signal']],
    ['INIT active -- active.|', [], ['active', 'TRUE', 'input']],
  ];
  for (const [expr, included, excluded] of cases) {
    const items = await complete(machine + expr);
    for (const word of included) assert(items.has(word), expr + ' should suggest ' + word);
    for (const word of excluded) assert(!items.has(word), expr + ' should omit ' + word);
  }
});

test('ranks the expected enum in comparisons, sets and case values', async () => {
  for (const expr of ['ASSIGN next(bank[0].mode) := {warm, |', 'INIT alias = |',
    'INIT (alias) != (|)', 'INIT bank[0].mode in {warm, |', 'INIT wa|rm = alias',
    'ASSIGN next(bank[0].mode) := case active : |; esac']) {
    const items = await complete(machine + expr);
    for (const word of ['warm', 'cold']) assert.equal(items.get(word)?.sortText, '0', expr);
  }
  const guard = await complete(machine + 'ASSIGN next(bank[0].mode) := case |');
  assert(!guard.has('warm'));
});

test('isolates same-named files and modules across edits, close and reopen', async () => {
  const a = 'inmemory:///first/shared.smv', b = 'inmemory:///second/shared.smv';
  const source = field => 'MODULE shared\nVAR ' + field + ' : boolean;\nMODULE main\nVAR unit : shared;\nINIT unit.|';
  for (const [uri, revision, field] of [[a,1,'alpha'], [b,1,'beta'], [a,1,'alpha'], [b,2,'changed']]) {
    assert.deepEqual([...(await complete(source(field), uri, revision)).keys()], [field]);
  }
  worker.postMessage({operation:'close', uri:b});
  assert.deepEqual([...(await complete(source('alpha'), a, 1)).keys()], ['alpha']);
  assert.deepEqual([...(await complete(source('fresh'), b, 1)).keys()], ['fresh']);
  const moduleTypes = await complete('MODULE main\nVAR x : process |', b, 2);
  assert(!moduleTypes.has('shared'));
});

test('graph labels resolve qualified fields from main to the exact declared name', async () => {
  const text = [
    'MODULE unrelated', 'VAR active : boolean;', 'MODULE base', 'VAR active : boolean;',
    'MODULE device', 'ISA base', 'DEFINE enabled := active;', 'MODULE main',
    'VAR bank : array 0..2 of device; toggle : boolean;',
  ].join('\n');
  const fields = ['toggle', 'bank[1].active', 'bank[2].enabled', 'bank[1].missing', '_process_selector_', 'other.active'];
  const result = await request({ operation:'graphDeclarations', uri:'inmemory:///graph.smv', fields, text });
  const targets = [...result.declarations].map(([field, {start,end}]) =>
    [field, start.line + 1, text.split('\n')[start.line].slice(start.character, end.character)]);
  assert.deepEqual(targets, [['toggle',9,'toggle'], ['bank[1].active',4,'active'], ['bank[2].enabled',7,'enabled']]);
});

test('graph values jump to the member of the field’s own enum across instances, arrays, and aliases', async () => {
  const text = [
    'MODULE alpha', 'VAR pc : {idle, busy};',
    'MODULE beta', 'VAR pc : {waiting,', '  idle};',
    'MODULE main', 'VAR a : alpha; b : beta; phases : array 0..2 of {cold, warm};',
    '    counter : 0..3; flag : boolean;', 'DEFINE mirror := b.pc;',
  ].join('\n');
  const fields = ['a.pc', 'b.pc', 'phases[1]', 'counter', 'flag', 'mirror'];
  const {declarations} = await request({operation: 'graphDeclarations', uri: 'inmemory:///values.smv', fields, text});
  function location(key) {
    const range = declarations.get(key);
    if (!range) return;
    const {start, end} = range;
    return [start.line + 1, text.split('\n')[start.line].slice(start.character, end.character)];
  }
  assert.deepEqual(location('a.pc = idle'), [2, 'idle']);
  assert.deepEqual(location('b.pc = idle'), [5, 'idle']);
  assert.deepEqual(location('mirror = idle'), [5, 'idle']);
  assert.deepEqual(location('phases[1] = warm'), [7, 'warm']);
  for (const key of ['b.pc = busy', 'a.pc = IDLE', 'counter = 2', 'flag = TRUE']) {
    assert.equal(location(key), undefined);
  }
});

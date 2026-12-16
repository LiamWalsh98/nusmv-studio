import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { createLanguageService } from '../../src/editor/language-service.js';

const { outputFiles } = await build({
  entryPoints: ['src/editor/language/completion.worker.js'], bundle: true, platform: 'browser', write: false,
});
const worker = new Worker(`
  const { parentPort } = require('node:worker_threads');
  const self = { postMessage: (message, transfer) => parentPort.postMessage(message, transfer) };
  ${outputFiles[0].text}
  parentPort.on('message', data => self.onmessage({ data }));
`, { eval: true });
after(() => worker.terminate());

let revision = 0;
async function request(operation, marked, options = {}) {
  const prefix = marked.slice(0, marked.indexOf('^')).split('\n');
  const position = { line: prefix.length - 1, character: prefix.at(-1).length };
  const reply = once(worker, 'message');
  worker.postMessage({ id: ++revision, revision, operation, position,
    text: marked.replace('^', ''), uri: 'inmemory:///tools.smv', ...options });
  const [response] = await reply;
  assert.equal(response.error, undefined);
  return response;
}

const source = `MODULE base
VAR light : boolean;
MODULE sensor(lightIn)
ISA base
DEFINE flag := light & lightIn;
MODULE main
VAR light : boolean; bank : array 0..2 of sensor(light); i : 0..2;
ASSIGN init(bank[i].light) := light;
       next(bank[0].li^ght) := !self.bank[1].light; -- light
CTLSPEC NAME light := AG light`;

function replace(text, ranges, newName) {
  const lines = text.replace('^', '').split('\n');
  for (const { start, end } of ranges.toReversed()) {
    assert.equal(start.line, end.line);
    const line = lines[start.line];
    lines[start.line] = line.slice(0, start.character) + newName + line.slice(end.character);
  }
  return lines.join('\n');
}

test('Find All References distinguishes inherited fields, parameters and same-spelled local names', async () => {
  for (const includeDeclaration of [false, true]) {
    const { ranges } = await request('references', source, { includeDeclaration });
    assert.deepEqual(ranges.map(({start, end}) => [start.line, start.character, end.character]),
      [...(includeDeclaration ? [[1, 4, 9]] : []), [4, 15, 20], [7, 20, 25], [8, 20, 25], [8, 44, 49]]);
  }
  for (const [name, lines] of [['^base', [0, 3]], ['^lightIn', [2, 4]], ['^sensor', [2, 6]],
    ['^i : 0', [6, 7]], ['^light : boolean; bank', [6, 6, 7, 9]], ['-- ^light', []]]) {
    const marked = source.replace('^', '').replace(name.replace('^', ''), name);
    const { ranges } = await request('references', marked, { includeDeclaration: true });
    assert.deepEqual(ranges.map(({start}) => start.line), lines, name);
  }
});

test('Rename Symbol edits one binding, keeps comments, and never changes the worker’s live revision', async () => {
  const newName = 'bulb$1-#';
  const response = await request('rename', source, { newName });
  assert.deepEqual(replace(source, response.ranges, newName), `MODULE base
VAR bulb$1-# : boolean;
MODULE sensor(lightIn)
ISA base
DEFINE flag := bulb$1-# & lightIn;
MODULE main
VAR light : boolean; bank : array 0..2 of sensor(light); i : 0..2;
ASSIGN init(bank[i].bulb$1-#) := light;
       next(bank[0].bulb$1-#) := !self.bank[1].bulb$1-#; -- light
CTLSPEC NAME light := AG light`);
  const { location } = await request('declaration', source, { revision: response.id });
  assert.deepEqual(location.name.start, { line: 1, character: 4 });
});

test('rename resolves module types, ISA, DEFINE aliases, enums and file constants', async () => {
  const model = `MODULE child(arg)
VAR mode : {cold, hot};
DEFINE alias := mode;
CONSTANTS reset;
MODULE extended
ISA child
MODULE main
VAR unit : process child(TRUE);
INIT unit.alias = hot
INIT unit.mode != reset`;
  for (const [name, expected] of [['child', 3], ['mode', 3], ['alias', 2], ['hot', 2], ['reset', 2], ['arg', 1]]) {
    const { ranges, rejectReason } = await request('rename', model.replace(name, '^' + name), { newName: 'fresh' });
    assert.equal(rejectReason, undefined, name);
    assert.equal(ranges.length, expected, name);
    assert.equal(replace(model, ranges, 'fresh'), model.replaceAll(name, 'fresh'));
  }
});

test('rename rejects invalid or reserved names, conflicts, capture and unsafe source positions', async () => {
  for (const newName of ['', '3x', 'a b', 'a.b', '-- comment', 'x\n', 'running', 'TRUE', 'VAR', 'self', 'next', 'AG',
    'count', 'resize', 'READ', 'lightIn', 'flag']) {
    const response = await request('rename', source, { newName });
    assert.ok(response.rejectReason, newName);
    assert.equal(response.ranges, undefined);
  }
  for (const marked of [
    'MODULE ^main',
    'MODULE main\nVAR ^a : boolean; b : boolean;',
    'MODULE main\nVAR ^a : boolean; a : boolean;',
    'MODULE main\nVAR ^a : boolean;\nINIT b',
    'MODULE main\nVAR ^a : boolean;\nDEFINE pending :=',
    'MODULE main\nVAR a : boolean;\nINIT ^unknown',
    'MODULE main\nVAR a : boolean; -- ^a',
    'MODULE main\nVAR ^a : boolean;\nMODULE other\nCONSTANTS b;',
    'MODULE child\nCONSTANTS ^a;\nMODULE main\nVAR b : boolean;\nINIT a',
    'MODULE ^a\nMODULE b\nMODULE main\nVAR inst : a;',
    'MODULE first\nVAR ^a : boolean;\nMODULE second\nISA first\nVAR b : boolean;',
  ]) {
    const response = await request('rename', marked, { newName: 'b' });
    assert.ok(response.rejectReason, marked);
    assert.equal(response.ranges, undefined);
  }
  const separate = 'MODULE first\nVAR ^a : boolean;\nMODULE second\nVAR b : boolean;';
  assert.equal((await request('rename', separate, {newName: 'b'})).ranges.length, 1);
});

test('references and rename keep quoted values and comment text separate from plain names', async () => {
  const marked = 'MODULE main\nVAR ^value:boolean; mode:{"value", "text -- value"};\nINIT value & mode = "value" -- value';
  const { ranges } = await request('references', marked, { includeDeclaration: true });
  assert.equal(ranges.length, 2);
  const result = await request('rename', marked, { newName: 'flag' });
  assert.deepEqual(result.ranges, ranges);
  assert.equal(replace(marked, result.ranges, 'flag'),
    'MODULE main\nVAR flag:boolean; mode:{"value", "text -- value"};\nINIT flag & mode = "value" -- value');
  const quoted = marked.replace('^', '').replace('= "value"', '= "^value"');
  const prepared = await request('prepareRename', quoted);
  assert.equal(prepared.text, '"value"');
  const { ranges: literals } = await request('references', quoted, { includeDeclaration: true });
  assert.deepEqual(literals.map(({ start }) => start.character), [25, 20]);
});

test('module-valued parameters follow a single owner and reject edits spanning incompatible instances', async () => {
  const model = `MODULE device
VAR ^flag : boolean;
MODULE gate(obj)
DEFINE enabled := obj.flag;
MODULE wrapper(param)
VAR inner : gate(param);
MODULE main
VAR left : device; right : device; one : wrapper(left); two : wrapper(right);
INIT one.inner.enabled & right.flag`;
  const result = await request('rename', model, { newName: 'live' });
  assert.equal(result.rejectReason, undefined);
  assert.equal(replace(model, result.ranges, 'live'), model.replace('^', '').replaceAll('flag', 'live'));
  const mixed = model.replace('MODULE main', 'MODULE other\nVAR flag : boolean;\nMODULE main')
    .replace('right : device', 'right : other');
  assert.ok((await request('rename', mixed, { newName: 'live' })).rejectReason);
  const self = 'MODULE reader(parent)\nDEFINE ok := parent.^ready;\nMODULE main\nVAR ready : boolean; r : reader(self);';
  const refs = await request('references', self, { includeDeclaration: true });
  assert.deepEqual(refs.ranges.map(({start}) => start.line), [1, 3]);
});

async function format(text, options = { tabSize: 2, insertSpaces: true }) {
  const result = await request('format', text, { options });
  assert.equal(result.rejectReason, undefined);
  return result.text ?? text;
}

test('Format Document lays out sections, nested cases and expressions without changing identifiers or comments', async () => {
  const input = `  -- module notes
MODULE pair (v, w) VAR x--y:boolean;   num : -1 .. 3; -- x--y
 bits:word [ 4 ]; arr:array 0 .. 2 of boolean;
DEFINE value := bits [3 : 0] :: bits[1:0] ;
ASSIGN next( x--y ):=case v&!w:case x--y:TRUE;TRUE : FALSE; esac;-- end nested
-- next branch
 TRUE :arr [1];esac;
INIT   num= - num
CTLSPEC AG( !x--y -> EF v )
MODULE main VAR a:pair(TRUE,FALSE); b: {idle,busy}; INIT a . x--y | b in { idle,busy }
`;
  const expected = `-- module notes
MODULE pair(v, w)
VAR
  x--y : boolean;
  num : -1..3; -- x--y
  bits : word[4];
  arr : array 0..2 of boolean;
DEFINE
  value := bits[3:0] :: bits[1:0];
ASSIGN
  next(x--y) := case
    v & !w : case
      x--y : TRUE;
      TRUE : FALSE;
    esac; -- end nested
    -- next branch
    TRUE : arr[1];
  esac;
INIT num = -num
CTLSPEC AG (!x--y -> EF v)

MODULE main
VAR
  a : pair(TRUE, FALSE);
  b : {idle, busy};
INIT a.x--y | b in {idle, busy}
`;
  const result = await format(input);
  assert.equal(result, expected);
  assert.equal(await format(result), result);
});

test('format keeps quoted contents, blank lines, tabs and Windows line endings intact', async () => {
  const input = [
    'MODULE main   -- "not a string',
    '', ' VAR   mode:{"a, -- b", "c \\"d\\""};  ', 'ASSIGN', 'init(mode):="a, -- b";',
    'next(mode):= case mode = "a, -- b": "c \\"d\\""; TRUE:mode;esac;',
  ].join('\r\n');
  const expected = [
    'MODULE main -- "not a string',
    '', 'VAR', '\tmode : {"a, -- b", "c \\"d\\""};', 'ASSIGN', '\tinit(mode) := "a, -- b";',
    '\tnext(mode) := case', '\t\tmode = "a, -- b" : "c \\"d\\"";', '\t\tTRUE : mode;', '\tesac;',
  ].join('\r\n');
  const options = { tabSize: 4, insertSpaces: false };
  assert.equal(await format(input, options), expected);
  assert.equal(await format(expected, options), expected);
});

test('format skips incomplete or unsupported syntax and leaves already formatted documents alone', async () => {
  for (const text of [
    'MODULE main VAR x : ;', 'MODULE main ASSIGN next(x) := case x :',
    'MODULE main VAR name: {"unterminated};', 'MODULE main\nINIT foo ? x : y',
  ]) {
    const result = await request('format', text);
    assert.equal(result.text, undefined);
    assert.ok(result.rejectReason);
  }
  for (const text of ['MODULE main\nVAR\n  value : boolean;\n', '', '-- explanation only\n']) {
    const result = await request('format', text);
    assert.equal(result.rejectReason, undefined);
    assert.equal(result.text, undefined);
  }
});

test('language tools ignore changed, cancelled and closed buffers, even before the next analysis', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let version = 1, closed = false, onClose, message, cancel;
  const model = {
    uri: 'inmemory:///unsaved.smv', isDisposed: () => closed,
    getValue: () => 'MODULE main\nVAR fresh : boolean;', getVersionId: () => version,
    onDidChangeContent() {}, onWillDispose(fn) { onClose = fn; },
  };
  const worker = { postMessage(data) { message = data; } };
  const service = createLanguageService(() => {}, () => worker);
  service.observe(model);
  const position = { lineNumber: 2, column: 5 };
  const token = { onCancellationRequested(fn) { cancel = fn; return { dispose() {} }; } };
  for (const operation of [
    () => service.references(model, position, true, token),
    () => service.prepareRename(model, position, token),
    () => service.rename(model, position, 'renamed', token),
    () => service.format(model, { tabSize: 2, insertSpaces: true }, token),
  ]) {
    const lookup = operation();
    assert.equal(message.text, model.getValue());
    assert.equal(message.revision, version++);
    worker.onmessage({ data: { id: message.id, text: 'stale', ranges: ['stale'] } });
    assert.equal(await lookup, undefined);
    const aborted = operation();
    cancel();
    assert.equal(await aborted, undefined);
  }
  const pending = service.rename(model, position, 'renamed', token);
  onClose();
  closed = true;
  assert.equal(await pending, undefined);
});

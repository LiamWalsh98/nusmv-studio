import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from 'monaco-editor/editor/standalone/common/monarch/monarchCompile.js';
import { MonarchTokenizer } from 'monaco-editor/editor/standalone/common/monarch/monarchLexer.js';
import grammar from '../../src/editor/nusmv.monarch.js';

function tokenize(source) {
  const tokenizer = new MonarchTokenizer({}, {}, 'nusmv', compile('nusmv', grammar), {
    getValue: () => 20000, onDidChangeConfiguration: () => ({ dispose() {} }),
  });
  try {
    let state = tokenizer.getInitialState();
    return source.split('\n').flatMap(line => {
      const { tokens, endState } = tokenizer.tokenize(line, true, state);
      state = endState;
      return tokens.map(({ offset, type }, i) => [
        line.slice(offset, tokens[i + 1]?.offset), type.replace(/\.nusmv$/, ''),
      ]);
    });
  } finally {
    tokenizer.dispose();
  }
}

test('colors declaration sites across sections, comments and line breaks', () => {
  const tokens = tokenize(`MODULE
    Sensor(inputA,
      inputB)
IVAR request : boolean;
FROZENVAR tag : {hot, -- commas in quoted members belong to the name
    "a,b"};
VAR VAR-name : array 0..2 of Sensor(inputA, inputB); x--y : boolean;
CONSTANTS fresh, seen;
DEFINE
  ready := case inputA : case inputB : TRUE; TRUE : FALSE; esac;
    TRUE : FALSE; esac;
  idle := !ready;
MODULE main
VAR probe : process Sensor(TRUE, FALSE);
ASSIGN request := ready;
CTLSPEC NAME
  eventually := EF fresh`);
  const declared = tokens.filter(([, role]) => role.endsWith('.declaration'));
  assert.deepEqual(declared, [
    ['Sensor','type.declaration'], ['inputA','parameter.declaration'], ['inputB','parameter.declaration'],
    ['request','property.declaration'], ['tag','property.declaration'],
    ['hot','enumMember.declaration'], ['"a,b"','enumMember.declaration'],
    ['VAR-name','property.declaration'], ['x--y','property.declaration'],
    ['fresh','constant.declaration'], ['seen','constant.declaration'],
    ['ready','function.declaration'], ['idle','function.declaration'], ['main','type.declaration'],
    ['probe','property.declaration'], ['eventually','specification.declaration'],
  ]);
  assert.equal(tokens.filter(([name, role]) => name === 'Sensor' && role === 'type').length, 2);
  assert.ok(tokens.some(([name, role]) => name === 'ready' && role === 'ID'));
});

test('recovers at the next section after an unfinished declaration', () => {
  for (const text of ['DEFINE f := case nested : case', 'VAR obj : Pair(fn(', 'VAR kind : {a,', 'MODULE m(x,']) {
    const tokens = tokenize(text + '\nVAR valid : boolean;\nINIT valid');
    assert.deepEqual(tokens.filter(([word]) => word === 'valid').map(([, role]) => role),
      ['property.declaration', 'ID']);
  }
});

test('keeps case guards, range bounds, set expressions and quoted text out of declaration scopes', () => {
  const tokens = tokenize(`MODULE main
VAR r : minBound .. maxBound; p : Worker(case guard : choice; esac);
DEFINE sample := {choice, fallback};
ASSIGN r := case guard : choice; TRUE : fallback; esac;
LTLSPEC G ("MODULE Phantom" = choice)
-- DEFINE fake := value`);
  const declarationNames = tokens.filter(([, role]) => role.endsWith('.declaration')).map(([word]) => word);
  assert.deepEqual(declarationNames, ['main', 'r', 'p', 'sample']);
  assert.ok(tokens.some(([word, role]) => word === '"MODULE Phantom"' && role === 'string'));
});

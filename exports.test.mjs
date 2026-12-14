import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCheckOutput } from './ui/nusmv-output.js';
import { traceJSON, traceCSV } from './ui/export-trace.js';
import { graphDOT, graphSVG } from './ui/export-graph.js';

const {specs: [spec]} = parseCheckOutput([
  '-- specification G status is false',
  'Trace Description: test',
  '-> State: 1.1 <-', '    clock = -1', '    status = FALSE',
  '-> Input: 1.2 <-', '    reset = TRUE', '    tick = FALSE',
  '-- Loop starts here', '-> State: 1.2 <-', '    clock = 0',
  '-> Input: 1.3 <-', '    tick = TRUE',
  '-> State: 1.3 <-', '    clock = -1',
  '-> Input: 1.4 <-', '    reset = FALSE',
].join('\n'));

test('CSV pairs the input with the arrival, carries forward deltas, and preserves a trailing input', () => {
  assert.deepEqual(traceCSV(spec).split('\r\n'), [
    'state_id,input_id,loop_start,state.clock,state.status,input.reset,input.tick',
    '1.1,,FALSE,-1,FALSE,,',
    '1.2,1.2,TRUE,0,FALSE,TRUE,FALSE',
    '1.3,1.3,FALSE,-1,FALSE,TRUE,TRUE',
    ',1.4,FALSE,,,FALSE,TRUE',
    '',
  ]);
});

test('trace JSON includes the original assignments and an independent snapshot of each visit', () => {
  const result = JSON.parse(traceJSON(spec));
  assert.equal(result.formula, spec.formula);
  assert.equal(result.logic, 'LTL');
  assert.equal(result.steps.length, 6);
  for (const [index, {values, ...record}] of result.steps.entries()) {
    assert.deepEqual(record, spec.trace.steps[index]);
    if (record.kind === 'state') assert.deepEqual(Object.keys(values), ['clock', 'status']);
    else assert.deepEqual(Object.keys(values), ['reset', 'tick']);
  }
  assert.equal(result.steps[1].values.tick, 'FALSE');
  assert.equal(result.steps[3].values.tick, 'TRUE');
  assert.deepEqual(result.steps[0].values, result.steps[4].values);
});

test('CSV quotes delimiters and escapes spreadsheet formulas without altering the JSON', () => {
  const sample = {trace: {steps: [{kind:'state', id:'1.1', assignments: [
    {name:'a,b', value:'"one,\ntwo"'}, {name:'name', value:'=1+1'}, {name:'__proto__', value:'-2'},
  ]}]}};
  assert.match(traceCSV(sample), /"state.a,b"/);
  assert.match(traceCSV(sample), /"""one,\ntwo""",'=1\+1,-2/);
  const {values} = JSON.parse(traceJSON(sample)).steps[0];
  assert.equal(values.name, '=1+1');
  assert.equal(values.__proto__, '-2');
});

test('graph exports retain initial and terminal roles, directed guards, and safe verbatim labels', () => {
  const label = 'mode = "</text><script>&"';
  const graph = {
    bounds: {left:-150, top:-60, right:90, bottom:60},
    nodes: [{id:'a', x:-70, y:0, initial:true, initialAngle:0, label, captions:[label]},
      {id:'b', x:70, y:0, label:'mode = done', captions:['mode = done'], terminal:true}],
    edges: [{from:'a', to:'b', label:'Guard  a & b\nInput  tick = TRUE', d:'M-51 0H51',
      placement:{x:0, y:-8, text:'a & b'}}],
  };
  const {text, width, height} = graphSVG(graph, {initial:'Initial', edge:'#434343', ink:'black',
    muted:'gray', fill:'white', stroke:'green', paper:'white', glow:false});
  assert.equal(width, 284);
  assert.equal(height, 164);
  assert.doesNotMatch(text, /<script>|undefined/);
  assert.match(text, /&lt;script&gt;&amp;/);
  assert.match(text, /a &amp; b/);
  assert.match(text, /Initial/);
  assert.match(text, /<circle r="14"/);
  const dot = graphDOT(graph);
  assert.ok(dot.includes(JSON.stringify(label)));
  assert.match(dot, /startnode0 -> node0/);
  assert.match(dot, /node0 -> node1 \[label="Guard  a & b\\nInput  tick = TRUE"\]/);
  assert.match(dot, /peripheries=2/);
});

// NuSMV reports deltas. Inputs describe the edge arriving at a state, and
// must never be carried into the state variables of the same name.
function* records(steps) {
  const state = new Map(), input = new Map();
  for (const step of steps) {
    const values = step.kind === 'state' ? state : input;
    for (const {name, value} of step.assignments) values.set(name, value);
    yield {step, values};
  }
}

function collect(lines) {
  const output = [];
  let size = 0;
  for (const line of lines) {
    size += line.length;
    if (size > 32 * 1024 * 1024) throw Error('The expanded trace is too large to export.');
    output.push(line);
  }
  return output.join('');
}

export function traceJSON({formula, logic, trace}) {
  const header = JSON.stringify({version: 1, logic, formula, title: trace.title}, null, 2);
  function* lines() {
    yield header.slice(0, -2) + ',\n  "steps": [';
    let first = true;
    for (const {step, values} of records(trace.steps)) {
      yield (first ? '\n    ' : ',\n    ') + JSON.stringify({...step, values: Object.fromEntries(values)});
      first = false;
    }
    yield '\n  ]\n}\n';
  }
  return collect(lines());
}

function cell(value = '') {
  let text = String(value);
  // Quoting alone does not prevent spreadsheet formulas. Keep signed
  // decimal numbers numeric, but treat expressions as literal strings.
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function traceCSV({trace}) {
  const names = {state: new Set(), input: new Set()};
  for (const step of trace.steps)
    for (const {name} of step.assignments) names[step.kind].add(name);
  const state = [...names.state], input = [...names.input];
  const row = values => values.map(cell).join(',') + '\r\n';
  function* lines() {
    yield row(['state_id', 'input_id', 'loop_start',
      ...state.map(name => 'state.' + name), ...input.map(name => 'input.' + name)]);
    let pending;
    function visit(current) {
      return row([current?.step.id, pending?.step.id, (current?.step.loop || pending?.step.loop) ? 'TRUE' : 'FALSE',
        ...state.map(key => current?.values.get(key)), ...input.map(key => pending?.values.get(key))]);
    }
    for (const item of records(trace.steps)) {
      if (item.step.kind === 'input') {
        if (pending) yield visit(null);
        pending = {step: item.step, values: new Map(item.values)};
      } else {
        yield visit(item);
        pending = null;
      }
    }
    // A bounded trace can end on an input without a reported destination.
    if (pending) yield visit(null);
  }
  return collect(lines());
}

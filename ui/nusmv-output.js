// Parses NuSMV's console output into specification verdicts, counterexample
// traces and source errors.

const SPEC_LINE = /^-- (specification|invariant)\s+(.*?)\s+is (true|false)\s*$/;
const CTL_OPERATOR = /\b(?:AG|AF|AX|EG|EF|EX|ABF|ABG|EBF|EBG)\b|\b[AE]\s*\[/;
const ERROR_LINE = /\bline (\d+):\s*(.+)$/;
const TRACE_TITLE = /^Trace Description:\s*(.+?)\s*$/;
const TRACE_STEP = /^-> (State|Input):\s*(\S+)\s*<-$/;
const ASSIGNMENT = /^(.+?)\s*=\s*(.*)$/;

export function parseCheckOutput(output) {
  const specs = [];
  const errors = [];
  let open = null;

  for (const line of output.split(/\r?\n/)) {
    // NuSMV 2.7 also prints contexts as 'IN moduleis 132' with no intervening space.
    const quantity = /^-- the result of (.+?)\s*is\s+(infinity|-?\d+)\s*$/i.exec(line);
    if (quantity) {
      specs.push({logic: 'COMPUTE', formula: quantity[1].trim(), value: quantity[2], traceLines: []});
      open = null;
      continue;
    }
    const spec = SPEC_LINE.exec(line);
    if (spec) {
      const formula = spec[2].replace(/\s+/g, ' ').replace(/\( /g, '(').trim();
      open = { logic: logicOf(spec[1], formula), formula, holds: spec[3] === 'true', traceLines: [] };
      specs.push(open);
      continue;
    }
    if (open && !open.holds) {
      open.traceLines.push(line);
      continue;
    }
    const error = ERROR_LINE.exec(line);
    if (error && !line.startsWith('--')) {
      errors.push({ line: Number(error[1]), message: error[2].trim() });
    }
  }

  return {
    specs: specs.map(({ traceLines, ...spec }) => ({ ...spec, trace: parseTrace(traceLines) })),
    errors,
  };
}

function logicOf(kind, formula) {
  if (kind === 'invariant') return 'INVAR';
  return CTL_OPERATOR.test(formula) ? 'CTL' : 'LTL';
}

function parseTrace(lines) {
  const trace = { title: '', steps: [] };
  const stateValues = new Map();
  let step = null;
  let loopStartsHere = false;

  for (const raw of lines) {
    const line = raw.trim();
    const title = TRACE_TITLE.exec(line);
    if (title) {
      trace.title = title[1];
      continue;
    }
    if (line.startsWith('-- Loop starts here')) {
      loopStartsHere = true;
      continue;
    }
    const head = TRACE_STEP.exec(line);
    if (head) {
      step = { kind: head[1].toLowerCase(), id: head[2], loop: loopStartsHere, assignments: [] };
      loopStartsHere = false;
      trace.steps.push(step);
      continue;
    }
    const assignment = step && ASSIGNMENT.exec(line);
    if (assignment) {
      const [, name, value] = assignment;
      const field = { name, value };
      if (step.kind === 'state') {
        if (stateValues.has(name)) field.previous = stateValues.get(name);
        stateValues.set(name, value);
      }
      step.assignments.push(field);
    }
  }
  return trace;
}

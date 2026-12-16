import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { combineGuards, labelEdge } from './transition-labels.mjs';

// NuSMV's flattened model has resolved module names, parameters and DEFINEs.
// Split only at the outer level. NuSMV evaluates the expressions themselves.
function split(text, separator, first = false) {
  const parts = [];
  let depth = 0, start = 0;
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"|[\w$#][\w$#-]*|::|:=|<->|->|[()[\]{};:?&|]/g)) {
    const word = token[0];
    if (['case', '(', '[', '{'].includes(word)) depth++;
    if (['esac', ')', ']', '}'].includes(word)) depth--;
    if (depth < 0) return [];
    if (depth === 0 && word === separator) {
      parts.push(text.slice(start, token.index).trim());
      if (first) return parts;
      start = token.index + word.length;
    }
  }
  if (depth !== 0 || first) return [];
  parts.push(text.slice(start).trim());
  return parts;
}

function clauses(expression, operator) {
  const parts = split(inner(expression), operator);
  return parts.length > 1 ? parts.flatMap(part => clauses(part, operator)) : [expression];
}

function inner(expression) {
  if (expression.startsWith('(') && expression.endsWith(')') && split(expression, ')').length === 2)
    return expression.slice(1, -1).trim();
  return expression;
}

function negate(condition) {
  if (/^!?[\w$.#-]+$/.test(condition)) return condition.startsWith('!') ? condition.slice(1) : '!' + condition;
  return '!(' + inner(condition) + ')';
}

function branches(expression) {
  const value = inner(expression);
  if (/^case\b/.test(value) && /\besac$/.test(value))
    return split(value.slice(4, -4), ';').filter(Boolean).map(arm => split(arm, ':'));
  if (value.includes('?')) {
    const conditional = split(value, '?');
    if (conditional.length === 2) {
      const pair = split(conditional[1], ':');
      if (pair.length === 2) return [[conditional[0], pair[0]], ['TRUE', pair[1]]];
    }
  }
}

// Keep the original case order and replace results with branch numbers.
// This also handles nondeterministic results and identical right-hand sides.
function caseProbe(arms) {
  const labels = [];
  function visit(arms, conditions) {
    if (!arms) {
      if (labels.length >= 256) throw Error('Too many case branches');
      labels.push(combineGuards([...new Set(conditions.map(inner))]));
      return String(labels.length);
    }
    const prior = [...conditions];
    const program = arms.map(pair => {
      if (pair.length !== 2) throw Error('Unsupported case arm');
      const [guard, result] = pair;
      const active = guard === 'TRUE' ? prior : [...prior, guard];
      const branch = visit(branches(result), active);
      if (guard !== 'FALSE') prior.push(negate(guard));
      return guard + ' : ' + branch + ';';
    });
    return 'case ' + program.join(' ') + ' esac';
  }
  const program = visit(arms, []);
  return { program, label: number => labels[Number(number) - 1] };
}

function guardPlan(flat) {
  const programs = [], rules = [];
  let otherConditions = /^INVAR\b|^[\w.#$\[\]-]+ := /m.test(flat);
  const probe = expression => programs.push(expression) - 1;
  function addCase(arms, field) {
    const { program, label } = caseProbe(arms);
    const id = probe(program);
    rules.push((values, changed) => (!field || !changed.size || changed.has(field)) && label(values[id]));
  }
  for (const match of flat.matchAll(/^next\((.+?)\) := /gm)) {
    const [expression] = split(flat.slice(match.index + match[0].length), ';', true);
    const arms = expression && branches(expression);
    if (arms) addCase(arms, match[1]);
    else otherConditions = true;
  }

  // For TRANS disjunctions, test the whole arm (including next-state tests)
  // before attributing its current-state and input conditions to this edge.
  const hasNext = expression => /\bnext\(/.test(expression);
  for (const match of flat.matchAll(/^TRANS\r?\n([\s\S]+?)\r?\n\r?\n/gm)) {
    const expression = inner(match[1].trim());
    const cases = branches(expression);
    if (cases) {
      addCase(cases);
      continue;
    }
    const implication = split(expression, '->');
    if (implication.length === 2 && !hasNext(implication[0]) && hasNext(implication[1])) {
      const id = probe(implication[0]);
      rules.push(values => values[id] === 'TRUE' && implication[0] !== 'TRUE' && implication[0]);
      continue;
    }
    const arms = clauses(expression, '|').map(arm => {
      const guard = combineGuards(clauses(arm, '&').filter(term => !hasNext(term) && term !== 'TRUE').map(inner));
      return { id: probe(arm), guard };
    });
    rules.push(values => {
      if (!arms.every(({id}) => ['TRUE', 'FALSE'].includes(values[id]))) return;
      const active = arms.filter(({id}) => values[id] === 'TRUE');
      if (active.every(arm => arm.guard)) return combineGuards(active.map(arm => arm.guard), '|');
    });
  }
  function evidence(values, changed) {
    const matches = rules.map(rule => rule(values, changed));
    const guards = [...new Set(matches.filter(Boolean))];
    if (guards.length && (otherConditions || matches.some(match => !match))) return { guards, partial: true };
    return { guards };
  }
  return { programs, evidence };
}

function xml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function traceFields(values) {
  return values.map(([name, value]) => '<value variable="' + xml(name) + '">' + xml(value) + '</value>').join('');
}

async function evaluateGuards(graph, { query, dir }) {
  const { output } = await query('go\nunset daggifier_enabled\nwrite_flat_model', 1500);
  const start = output.indexOf('MODULE main');
  const end = output.indexOf('-- Assignments from layer');
  if (start < 0 || end < start || output.includes('studioBranch')) return;
  const { programs, evidence } = guardPlan(output.slice(end));
  if (!programs.length || programs.length * graph.edges.length > 32000) return;

  // This separate model contains only the declarations needed to evaluate
  // the reported pairs. Frozen fields differ between disconnected pairs.
  const declarations = output.slice(start, end).replace(/^FROZENVAR\s*$/gm, 'VAR');
  const probes = programs.map((expr, i) => 'studioBranch' + i + ' := ' + expr + ';').join('\n');
  const states = new Map(graph.nodes.map(node => [node.id, traceFields(node.values)]));
  let trace = '<counter-example type="1" id="1" desc="Transitions">';
  for (const [i, edge] of graph.edges.entries()) {
    const n = i * 2 + 1;
    trace += '<node><state id="' + n + '">' + states.get(edge.from) + '</state>';
    if (edge.inputs.length) trace += '<input id="' + (n + 1) + '">' + traceFields(edge.inputs) + '</input>';
    trace += '</node><node><state id="' + (n + 1) + '">' + states.get(edge.to) + '</state></node>';
    if (trace.length > 8 * 1024 * 1024) return;
  }
  await writeFile(path.join(dir, 'pairs.xml'), trace + '<loops/></counter-example>');
  await writeFile(path.join(dir, 'guards.smv'), declarations + '\nDEFINE\n' + probes + '\n');
  const result = await query('set input_file guards.smv\ngo\nread_trace pairs.xml\nset traces_regexp "^studioBranch"\nshow_traces -v', 1500);
  if (result.code !== 0) return;
  const values = graph.edges.map(() => []);
  let row, lastState;
  for (const line of result.output.split(/\r?\n/)) {
    const step = line.match(/^  -> (State|Input): 1\.(\d+) <-/);
    if (step) {
      const index = Number(step[2]);
      const source = step[1] === 'State' ? index : index - 1;
      if (step[1] === 'State') lastState = index;
      row = source % 2 ? values[(source - 1) / 2] : null;
      continue;
    }
    const entry = line.match(/^    studioBranch(\d+) = (\d+|TRUE|FALSE)\s*$/);
    if (row && entry) row[Number(entry[1])] = entry[2];
  }
  if (lastState === graph.edges.length * 2) return (i, changed) => evidence(values[i], changed);
}

export async function explainTransitions(graph, options) {
  if (!graph.edges.length) return graph;
  let evidence;
  if (/\b(?:case|TRANS)\b|\?/.test(options.text)) {
    try {
      evidence = await evaluateGuards(graph, options);
    } catch {
      // A timeout, unsupported syntax or missing trace plugin must not erase
      // an already enumerated graph. Inputs and value changes remain factual.
      options.signal.throwIfAborted();
    }
  }
  const states = new Map(graph.nodes.map(node => [node.id, new Map(node.values)]));
  const pairs = new Map();
  for (const [i, { from, to, inputs }] of graph.edges.entries()) {
    const key = from + ':' + to;
    if (!pairs.has(key)) pairs.set(key, { from, to, rows: [] });
    pairs.get(key).rows.push({ i, inputs });
  }
  const edges = [];
  for (const { from, to, rows } of pairs.values()) {
    const changes = new Map();
    for (const [name, after] of states.get(to)) {
      const before = states.get(from).get(name);
      if (before !== after) changes.set(name, name + ': ' + before + ' → ' + after);
    }
    const choices = rows.map(({ i, inputs }) => ({ inputs, ...(evidence?.(i, changes) ?? { guards: [] }) }));
    edges.push(labelEdge({ from, to, choices, changes }));
  }
  return { ...graph, edges };
}

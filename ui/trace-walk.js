import { stateValues } from './state-values.js';

const edgeKey = (from, to) => JSON.stringify([from, to]);

// A fair-transition export can omit DEFINEs printed in a trace. Match every
// field the graph uses to identify its states, then verify the directed walk.
function matchGraph(witness, candidate) {
  if (!candidate?.nodes.length || !witness.nodes.length) return null;
  const fields = stateValues(candidate.nodes[0]).map(([name]) => name);
  const byValues = new Map();
  for (const node of candidate.nodes) {
    const values = new Map(stateValues(node));
    if (values.size !== fields.length || !fields.every((name) => values.has(name))) return null;
    const key = JSON.stringify(fields.map((name) => values.get(name)));
    byValues.set(key, byValues.has(key) ? null : node.id);
  }
  const ids = new Map();
  const used = new Set();
  for (const state of witness.nodes) {
    const values = new Map(state.values);
    if (values.size && !fields.length) return null;
    if (!fields.every((name) => values.has(name))) return null;
    const key = JSON.stringify(fields.map((name) => values.get(name)));
    const id = byValues.get(key);
    // Distinct recorded valuations must remain distinct in the walker.
    if (id == null || used.has(id)) return null;
    ids.set(state.id, id);
    used.add(id);
  }
  const transitions = new Set(candidate.edges.map(({ from, to }) => edgeKey(from, to)));
  return witness.edges.every(({ from, to }) => transitions.has(edgeKey(ids.get(from), ids.get(to))))
    ? ids
    : null;
}

export function buildTraceWalk(trace, candidateGraph) {
  const states = new Map();
  const transitions = new Map();
  const state = new Map();
  const input = new Map();
  const nodeIds = Array(trace.steps.length).fill(null);
  const inputValues = Array(trace.steps.length).fill(null);
  let previous = null;
  let firstPending = 0;
  for (const [index, step] of trace.steps.entries()) {
    const values = step.kind === 'input' ? input : state;
    for (const { name, value } of step.assignments) values.set(name, value);
    if (step.kind === 'input') {
      inputValues[index] = [...input];
      continue;
    }

    const entries = [...state];
    const key = JSON.stringify(entries);
    let node = states.get(key);
    if (!node) {
      const lines = entries.map(([name, value]) => name + ' = ' + value);
      const label = lines.join(', ') || 'No state variables reported';
      node = { id: String(states.size + 1), label, detail: lines.join('\n') || label, values: entries };
      states.set(key, node);
    }
    // An input belongs to the transition into the next reported state.
    nodeIds.fill(node.id, firstPending, index + 1);
    firstPending = index + 1;
    if (previous !== null)
      transitions.set(edgeKey(previous, node.id), { from: previous, to: node.id, label: '' });
    previous = node.id;
  }

  // NuSMV prints the return to a loop as a state occurrence. A loop-start
  // marker is a navigation annotation, never an additional transition.
  const graph = {
    kind: 'counterexample',
    nodes: [...states.values()],
    edges: [...transitions.values()],
    note: 'Only transitions in this counterexample are shown.',
  };
  const ids = matchGraph(graph, candidateGraph);
  const valuesByNode = new Map(graph.nodes.map(node => [ids?.get(node.id) ?? node.id, node.values]));
  const tracedEdges = ids
    ? new Set(graph.edges.map(({from, to}) => edgeKey(ids.get(from), ids.get(to))))
    : transitions;
  return {
    graph: ids ? candidateGraph : graph,
    nodeIds: ids ? nodeIds.map(id => ids.get(id) ?? null) : nodeIds,
    inputValues, valuesByNode,
    hasTransition: (from, to) => tracedEdges.has(edgeKey(from, to)),
  };
}

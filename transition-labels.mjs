export function combineGuards(terms, operator = '&') {
  if (terms.length < 2) return terms[0] ?? '';
  return terms.map(term => /^!?[\w$.#-]+$|^!\([^()]*\)$/.test(term) ? term : '(' + term + ')')
    .join(' ' + operator + ' ');
}

export function groupChoices(choices) {
  const groups = new Map();
  for (const choice of choices) {
    const guard = combineGuards(choice.guards);
    if (!guard && !choice.inputs.length) continue;
    if (!groups.has(guard)) groups.set(guard, { guard, inputs: [] });
    if (choice.partial) groups.get(guard).partial = true;
    if (choice.inputs.length)
      groups.get(guard).inputs.push(choice.inputs.map(([name, value]) => name + ' = ' + value).join(', '));
  }
  return [...groups.values()];
}

// Keep Studio copy and model text separate so lowercase mode never changes
// a variable name, quoted symbol or case-sensitive guard.
function explanationParts(groups) {
  const parts = [];
  for (const { guard, inputs, partial } of groups) {
    const prefix = parts.length ? '\nor\n' : '';
    if (guard) parts.push(prefix + (partial ? 'Matched guard  ' : 'Guard  '), guard);
    if (inputs.length) parts.push((guard ? '\n' : prefix) + 'Input  ', inputs.join('\n   or  '));
  }
  if (groups.some(group => group.partial)) parts.push('\nOther conditions are not shown.');
  return parts;
}

export function edgeLabelParts(edge) {
  if (edge.kind === 'loop') return ['Self-loop'];
  if (!edge.choices || edge.kind === 'change') return ['', edge.label ?? ''];
  return explanationParts(groupChoices(edge.choices));
}

export function labelEdge({ from, to, choices, changes }) {
  const groups = groupChoices(choices);
  const kind = groups.some(g => g.guard) ? 'guard' : groups.length ? 'input' : changes.size ? 'change' : 'loop';
  const fallback = [...changes.values()].join('\n') || 'Self-loop';
  const first = groups.find(g => g.guard)?.guard ?? (groups.length ? 'Input  ' + groups[0].inputs[0] : fallback.split('\n')[0]);
  const count = kind === 'input' ? choices.length : groups.length || changes.size;
  const caption = first + (count > 1 ? ' · +' + (count - 1) : groups.some(group => group.partial) ? ' …' : '');
  const label = explanationParts(groups).join('') || fallback;
  return { from, to, choices, kind, caption, label };
}

// Use a trace's concrete choice. Missing inputs are never a reason to guess
// which of several guards held on a particular visit.
export function recordedTransition(edge, recorded) {
  if (!edge || recorded == null) return edge;
  if (!recorded.length) return edge.choices?.some(choice => choice.inputs.length) ? undefined : edge;
  const values = new Map(recorded);
  const matches = edge.choices?.filter(choice =>
    choice.inputs.every(([name, value]) => values.get(name) === value));
  const match = matches?.length === 1 ? matches[0] : undefined;
  const choices = [{ ...match, inputs: recorded, guards: match?.guards ?? [] }];
  return labelEdge({ from: edge.from, to: edge.to, choices, changes: new Map() });
}

import { labelText, labelAttribute, setLabel } from '../editor/labels.js';
import { stateValues } from './state-values.js';
import { transitionDetails } from './transition-details.js';
import { edgeLabelParts } from '../shared/transition-labels.js';

function element(tag, text, className) {
  const item = document.createElement(tag);
  item.append(text);
  if (className) item.className = className;
  return item;
}

const modes = ['incoming', 'outgoing', 'values'];

export function createStateInspector({ select, overview, icon, stepTrace, traceFields }) {
  const byId = (id) => document.getElementById(id);
  const overviewButton = byId('graph-overview');
  const panel = byId('state-inspector');
  let browse = {};
  let trace;
  const cache = new WeakMap();
  function values(node) {
    if (!cache.has(node)) cache.set(node, new Map(stateValues(node)));
    return cache.get(node);
  }

  function changeLine({name, before, after}) {
    const line = element('span', name + ': ' + before + ' ', 'transition-change');
    const arrow = element('button', '', 'transition-arrow');
    arrow.type = 'button';
    for (const key of ['title', 'aria-label']) labelAttribute(arrow, key, 'Animate transition from ', before, ' to ', after);
    arrow.append(icon('arrow-right'));
    line.append(arrow, ' ' + after);
    return line;
  }

  function traceNeighbor(body, mode) {
    const delta = mode === 'incoming' ? -1 : 1;
    const index = delta < 0 ? trace.previous : trace.next;
    if (index === null) return element('p', labelText(delta < 0 ? 'Start of trace' : 'End of trace'), 'state-empty');
    const group = element('div', '', 'trace-neighbor');
    const target = element('button', labelText('State ', trace.spec.trace.steps[index].id), 'state-transition');
    target.type = 'button';
    target.onclick = () => { stepTrace(delta); body.focus({preventScroll: true}); };
    group.append(target);
    const {nodeIds, valuesByNode, inputValues} = trace.walk;
    const from = nodeIds[delta < 0 ? index : trace.index];
    const to = nodeIds[delta < 0 ? trace.index : index];
    if (from == null || to == null) return group;
    const input = delta < 0 ? trace.input?.values : inputValues[index - 1];
    const details = transitionDetails(browse.transition(from, to), input ?? []);
    if (from === to) {
      const loop = element('button', '', 'transition-arrow');
      loop.type = 'button';
      labelAttribute(loop, 'title', 'Animate self-loop');
      loop.append(icon('arrow-loop'), labelText(' Self-loop'));
      group.append(loop, details);
      return group;
    }
    const before = new Map(valuesByNode.get(from));
    for (const [name, after] of valuesByNode.get(to)) {
      if (before.get(name) !== after) group.append(changeLine({name, before: before.get(name) ?? '—', after}));
    }
    group.append(details);
    return group;
  }

  function renderSection(mode) {
    const body = byId('state-' + mode);
    const section = body.closest('section');
    const { selected, incoming, outgoing, captions, transition } = browse;
    const recordedValues = trace?.walk.valuesByNode.get(selected.id);
    const transitionInput = trace?.input;
    const selectedValues = recordedValues ?? values(selected);
    const counts = {
      outgoing: outgoing.length,
      incoming: incoming.length,
      values: recordedValues?.length ?? selectedValues.size,
    };
    const titles = trace ? {incoming: 'Previous step', outgoing: 'Next step'} : {incoming: 'Incoming', outgoing: 'Outgoing'};
    const title = titles[mode] ?? 'Values';
    setLabel(section.querySelector('.inspect-label'), title);
    labelAttribute(section.querySelector('h3'), 'title', title);
    labelAttribute(section, 'aria-label', title);
    labelAttribute(body, 'aria-label', title);
    section.querySelector('.inspect-count').textContent = trace && mode !== 'values' ? '' : counts[mode];
    function fields(entries, label) {
      if (!trace) return valueList(entries, label);
      const tree = traceFields(Array.from(entries, ([name, value]) => ({name, value})));
      tree.setAttribute('role', 'group');
      labelAttribute(tree, 'aria-label', label);
      return tree;
    }
    const content = document.createDocumentFragment();
    if (mode === 'values') {
      if (transitionInput) {
        content.append(element('h4', labelText('Input ', transitionInput.id), 'input-label'));
        if (transitionInput.values.length) content.append(fields(transitionInput.values, 'Transition inputs'));
        else content.append(element('p', labelText('No input values reported.'), 'state-empty'));
        if (transitionInput.truncated) content.append(element('p', labelText('The trace ends before the next state.'), 'state-empty'));
        content.append(element('h4', labelText('State values'), 'input-label'));
      }
      const list = fields(selectedValues, 'State values');
      content.append(list.children.length ? list : element('p', selected.detail || selected.label, 'state-empty'));
    } else if (trace) {
      content.append(traceNeighbor(body, mode));
    } else {
      const neighbors = mode === 'incoming' ? incoming : outgoing;
      if (!neighbors.length) {
        content.append(
          element(
            'p',
            labelText(`No ${mode} transitions in this graph.`),
            'state-empty',
          ),
        );
      }
      for (const neighbor of neighbors) {
        const from = mode === 'incoming' ? neighbor : selected;
        const to = mode === 'incoming' ? selected : neighbor;
        const edge = transition(from.id, to.id);
        const before = values(from);
        const changes = [];
        for (const [name, value] of values(to)) {
          if (before.get(name) !== value)
            changes.push({name, before: before.get(name) ?? '—', after: value});
        }
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'state-transition';
        const self = neighbor.id === selected.id;
        const route = captions.get(neighbor.id).join(', ');
        row.append(element('span', route, 'transition-route'));
        const entry = element('div', '', 'transition-entry');
        entry.append(row);
        if (self) {
          const loop = element('span', '', 'transition-change');
          loop.append(icon('arrow-loop'), labelText(' Self-loop'));
          row.append(loop);
          if (edge.kind === 'guard' || edge.kind === 'input')
            labelAttribute(row, 'title', 'Animate self-loop', '\n', ...edgeLabelParts(edge));
          else labelAttribute(row, 'title', 'Animate self-loop');
        } else {
          entry.append(changes.length ? changeLine(changes[0]) : element('span', neighbor.label, 'transition-change'));
          const values = [route, ...changes.map(c => c.name + ': ' + c.before + ' → ' + c.after)].join('\n');
          if (edge.kind === 'guard' || edge.kind === 'input')
            labelAttribute(row, 'title', '', values + '\n', ...edgeLabelParts(edge));
          else row.title = values;
          row.addEventListener('click', () => {
            select(neighbor.id, mode === 'incoming' ? -1 : 1);
            body.focus({ preventScroll: true });
          });
        }
        entry.append(transitionDetails(edge));
        if (changes.length < 2) {
          content.append(entry);
          continue;
        }
        const group = element('div', '', 'transition-group');
        const more = element(
          'button',
          '+' + (changes.length - 1),
          'transition-more',
        );
        more.type = 'button';
        labelAttribute(more, 'title', 'Inspect all changed values');
        labelAttribute(more, 'aria-label',
          'Inspect all ' + changes.length + ' changes on ', route,
        );
        more.setAttribute('aria-expanded', 'false');
        const all = element('ul', '', 'transition-differences');
        all.hidden = true;
        for (const change of changes) {
          const item = element('li', '');
          item.append(changeLine(change));
          all.append(item);
        }
        more.addEventListener('click', () => {
          all.hidden = !all.hidden;
          more.setAttribute('aria-expanded', String(!all.hidden));
        });
        group.append(entry, more, all);
        content.append(group);
      }
    }
    body.replaceChildren(content);
    body.scrollTop = 0;
  }
  overviewButton.addEventListener('click', () => overview(true));
  panel.closest('.graph-panel').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && browse.selected) {
      event.preventDefault();
      overview(true);
    }
  });
  return (state, selection) => {
    if (state === browse && selection === trace) return;
    browse = state;
    trace = selection;
    const focused = Boolean(state.selected);
    overviewButton.disabled = !focused;
    panel.hidden = !focused;
    for (const id of ['zoom-in', 'zoom-out', 'zoom-fit']) byId(id).disabled = focused;
    if (focused) for (const mode of modes) renderSection(mode);
  };
}

function valueList(entries, label) {
  const list = document.createElement('dl');
  list.className = 'state-valuations';
  labelAttribute(list, 'aria-label', label);
  for (const [name, value] of entries) list.append(element('dt', name), element('dd', value));
  return list;
}

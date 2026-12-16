import { groupChoices, recordedTransition } from '../shared/transition-labels.js';
import { labelText } from '../editor/labels.js';
import './transitions.css';

function fact(kind, text) {
  const line = document.createElement('span');
  line.className = 'transition-fact';
  const title = document.createElement('span');
  title.append(labelText(kind));
  const value = document.createElement('code');
  value.textContent = text;
  line.append(title, ' ', value);
  return line;
}

export function transitionDetails(edge, recorded) {
  const groups = groupChoices(recordedTransition(edge, recorded)?.choices ?? []);
  const content = document.createDocumentFragment();
  function append(container, items, render, collapseInputs = false) {
    const visible = collapseInputs ? 0 : items.length > 3 ? 2 : items.length;
    items.slice(0, visible).forEach((item, i) => render(container, item, i));
    if (visible === items.length) return;
    const more = document.createElement('details');
    more.className = 'transition-choices';
    const summary = document.createElement('summary');
    summary.append(labelText('', String(items.length - visible), collapseInputs ? ' input choices' : ' more choices'));
    more.append(summary);
    more.addEventListener('toggle', () => {
      items.slice(visible).forEach((item, i) => render(more, item, visible + i));
    }, { once: true });
    container.append(more);
  }
  append(content, groups, (container, { guard, inputs, partial }, index) => {
    const group = document.createElement('div');
    group.className = 'transition-reason';
    if (guard) group.append(fact(index ? 'Or' : partial ? 'Matched guard' : 'Guard', guard));
    append(group, inputs, (block, input) => block.append(fact('Input', input)), guard && inputs.length > 1);
    container.append(group);
  });
  if (groups.some(group => group.partial)) {
    const note = document.createElement('div');
    note.className = 'transition-reason';
    note.append(labelText('Other conditions are not shown.'));
    content.append(note);
  }
  return content;
}

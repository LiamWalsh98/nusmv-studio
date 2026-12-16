let nonchalance = false;
const textLabels = new WeakMap();
const attributeLabels = new WeakMap();

function format(parts) {
  if (!nonchalance) return parts.join('');
  return parts.map((part, index) => {
    const isVerbatim = index % 2 === 1;
    return isVerbatim ? part : part.toLowerCase();
  }).join('');
}

export function labelText(...parts) {
  const node = document.createTextNode(format(parts));
  textLabels.set(node, parts);
  return node;
}

export function labelAttribute(element, name, ...parts) {
  let labels = attributeLabels.get(element);
  if (!labels) attributeLabels.set(element, labels = new Map());
  labels.set(name, parts);
  element.setAttribute(name, format(parts));
}

export function registerStaticLabels() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest('[data-verbatim]')) continue;
    if (/[A-Z]/.test(node.data)) textLabels.set(node, [node.data]);
  }
  for (const name of ['title', 'aria-label', 'placeholder']) {
    for (const el of document.body.querySelectorAll('[' + name + ']'))
      labelAttribute(el, name, el.getAttribute(name));
  }
}

export function setNonchalance(enabled) {
  if (nonchalance === enabled) return;
  nonchalance = enabled;
  document.documentElement.toggleAttribute('data-lowercase', enabled);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.id === 'editor' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parts = textLabels.get(node);
    if (parts) node.data = format(parts);
    const attributes = attributeLabels.get(node);
    if (attributes) for (const [name, parts] of attributes) {
      if (node.hasAttribute(name)) node.setAttribute(name, format(parts));
    }
  }
}

export function setLabel(element, ...parts) {
  element.replaceChildren(labelText(...parts));
}

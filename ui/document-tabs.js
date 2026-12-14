import { setLabel, labelAttribute } from './labels.js';

// Keep tab controls mounted while labels and dirty indicators change, so
// keyboard focus and horizontal scroll survive edits in the active model.
export function createDocumentTabs(host, { select, close, icon, isDirty, contextMenu }) {
  const controls = new Map();

  function create(id) {
    const item = document.createElement('div');
    item.className = 'document-tab';
    item.setAttribute('role', 'presentation');
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = 'model-tab-' + id;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'source-panel');
    tab.append(icon('document-text'));
    const label = document.createElement('span');
    label.className = 'tab-filename';
    tab.append(label);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'close-document';
    dismiss.tabIndex = -1;
    dismiss.append(icon('dismiss'));
    tab.onclick = () => select(id);
    dismiss.onclick = () => close(id);
    item.oncontextmenu = event => {
      event.preventDefault();
      contextMenu(id);
    };
    item.onauxclick = event => {
      if (event.button === 1) { event.preventDefault(); close(id); }
    };
    tab.onkeydown = event => {
      const ids = [...controls.keys()];
      const index = ids.indexOf(id);
      const target = {
        ArrowRight: ids[(index + 1) % ids.length],
        ArrowLeft: ids[(index + ids.length - 1) % ids.length],
        Home: ids[0], End: ids.at(-1),
      }[event.key];
      if (target) {
        event.preventDefault();
        select(target, true);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        close(id);
      }
    };
    item.append(tab, dismiss);
    host.append(item);
    return { item, tab, label, dismiss };
  }

  let shown;
  return function update(documents, activeId) {
    for (const [id, {item}] of controls) {
      if (!documents.has(id)) { item.remove(); controls.delete(id); }
    }
    const names = new Map();
    for (const doc of documents.values()) names.set(doc.name, (names.get(doc.name) ?? 0) + 1);
    for (const [id, doc] of documents) {
      if (!controls.has(id)) controls.set(id, create(id));
      const {item, tab, label, dismiss} = controls.get(id);
      const name = doc.name ?? doc.untitled;
      const dirty = isDirty(doc);
      item.classList.toggle('is-current', id === activeId);
      item.classList.toggle('is-dirty', dirty);
      item.classList.toggle('has-conflict', !!doc.external);
      const parent = doc.path && names.get(name) > 1 ? doc.path.split(/[\\/]/).at(-2) : '';
      const caption = parent ? name + ' · ' + parent : name;
      if (doc.name) {
        if (label.textContent !== caption) label.textContent = caption;
      } else setLabel(label, caption);
      labelAttribute(tab, 'title', doc.path ? '' : name, doc.path ?? '');
      tab.setAttribute('aria-selected', String(id === activeId));
      labelAttribute(tab, 'aria-description', doc.external ? 'Disk change requires attention' : dirty ? 'Unsaved changes' : '');
      tab.tabIndex = id === activeId ? 0 : -1;
      const close = doc.name ? ['Close ', caption] : ['Close ' + caption, ''];
      labelAttribute(dismiss, 'aria-label', ...close);
      labelAttribute(dismiss, 'title', ...close, dirty ? ' (unsaved changes)' : '');
    }
    if (activeId && activeId !== shown) {
      const {tab, item} = controls.get(activeId);
      document.getElementById('source-panel').setAttribute('aria-labelledby', tab.id);
      item.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
    shown = activeId;
  };
}

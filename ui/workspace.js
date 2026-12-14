import { labelText, labelAttribute, setLabel } from './labels.js';
import './workspace.css';

export function createExplorer({ studio, icon, openFile, newFile, changeEntry, report }) {
  const tree = document.getElementById('project-tree');
  const optionsKey = 'workspace.expanded';
  let expanded;
  try {
    expanded = JSON.parse(localStorage.getItem(optionsKey)) ?? {};
    for (const key of Object.keys(expanded)) {
      const parts = JSON.parse(key);
      if (!Array.isArray(parts) || parts.length !== 2 || !parts.every(s => typeof s === 'string')) delete expanded[key];
    }
  } catch {
    expanded = {};
  }
  let generation = 0;
  let state;
  const setup = document.getElementById('workspace-setup');
  function setWelcomeAction(id, command, label) {
    const button = document.getElementById(id);
    button.dataset.command = command;
    setLabel(button.lastElementChild, label);
  }
  const keyFor = (project, relative) => JSON.stringify([project, relative]);
  const buttonFor = key => tree.querySelector('.tree-name[data-entry="' + CSS.escape(key) + '"]');

  async function showChange({ action, project, relative }, result) {
    if (!result) return;
    const separator = project.startsWith('/') ? '/' : '\\';
    const parent = file => file.slice(0, Math.max(0, file.lastIndexOf(separator)));
    if (action === 'rename' || action === 'move' || action === 'trash') {
      for (const [key, visible] of Object.entries(expanded)) {
        const [root, file] = JSON.parse(key);
        if (root !== project || !(file === relative || file.startsWith(relative + separator))) continue;
        delete expanded[key];
        if (result.relative) expanded[keyFor(result.project, result.relative + file.slice(relative.length))] = visible;
      }
    }
    let folder = result.relative;
    while (folder) {
      folder = parent(folder);
      expanded[keyFor(result.project, folder)] = true;
    }
    localStorage.setItem(optionsKey, JSON.stringify(expanded));
    await refresh();
    const key = result.relative ? keyFor(result.project, result.relative) : keyFor(project, parent(relative));
    const selected = buttonFor(key);
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }

  function editName(action, project, item, depth) {
    const button = buttonFor(keyFor(project, item.relative));
    if (!button || tree.querySelector('.tree-edit')) return;
    const row = button.parentElement;
    const creating = action === 'newFolder';
    const originalExpansion = button.getAttribute('aria-expanded');
    const edit = document.createElement('div');
    edit.className = 'tree-row tree-edit';
    edit.style.setProperty('--depth', Math.min(depth + Number(creating), 8));
    const input = document.createElement('input');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = creating ? 'New-folder' : item.name;
    if (creating) labelAttribute(input, 'aria-label', 'New folder name');
    else labelAttribute(input, 'aria-label', 'Rename ', item.name);
    labelAttribute(input, 'title', 'Enter to save, Escape to cancel');
    edit.append(icon(item.directory ? 'folder' : 'document-text'), input);
    if (creating) {
      button.setAttribute('aria-expanded', 'true');
      row.after(edit);
    } else row.replaceWith(edit);

    function finish() {
      input.onblur = null;
      if (creating) {
        button.setAttribute('aria-expanded', originalExpansion);
        edit.remove();
      } else edit.replaceWith(row);
    }
    input.onblur = () => {
      if (!input.readOnly && document.hasFocus()) finish();
    };
    input.oninput = () => input.removeAttribute('aria-invalid');
    input.onkeydown = async event => {
      if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (input.readOnly) return;
      if (event.key === 'Escape' || (!creating && item.name === input.value)) {
        finish();
        button.focus();
        return;
      }
      const request = { action, project, relative: item.relative, name: input.value };
      input.readOnly = true;
      let result;
      try {
        result = await changeEntry(request);
      } catch (err) {
        input.readOnly = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        report(err);
        return;
      }
      finish();
      await showChange(request, result).catch(report);
    };
    input.focus();
    const extension = item.directory ? -1 : item.name.lastIndexOf('.');
    input.setSelectionRange(0, extension > 0 ? extension : input.value.length);
  }

  function message(host, text, depth = 0) {
    const el = document.createElement('div');
    el.className = 'tree-message';
    el.style.marginLeft = depth * 12 + 'px';
    el.append(text);
    host.append(el);
  }
  function action(host, title, glyph, callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tool is-small';
    labelAttribute(button, 'title', ...title);
    labelAttribute(button, 'aria-label', ...title);
    button.append(icon(glyph));
    button.onclick = () => Promise.resolve(callback()).catch(report);
    host.append(button);
  }

  async function entry(host, project, item, depth, current) {
    const root = !item.relative;
    const key = keyFor(project, item.relative);
    const full = root ? project : item.path;
    const isExpanded = expanded[key] ?? (root || item.activeAncestor);
    const group = document.createElement('div');
    const row = document.createElement('div');
    const button = document.createElement('button');
    const label = document.createElement('span');
    row.className = 'tree-row' + (root ? ' tree-root' : '');
    row.style.paddingLeft = Math.min(depth, 8) * 12 + 'px';
    button.className = 'tree-name';
    button.title = full;
    button.dataset.entry = key;
    label.className = 'entry-label';
    label.textContent = item.name;
    if (item.directory) {
      button.setAttribute('aria-expanded', Boolean(isExpanded));
      button.append(
        icon('chevron-right', 'chevron'),
        icon(isExpanded ? 'folder-open' : 'folder'),
      );
    } else {
      button.append(icon('document-text'));
      if (state.activeFile === full) {
        row.classList.add('is-active');
        button.setAttribute('aria-current', 'page');
      }
    }
    button.append(label);
    row.append(button);
    group.append(row);
    host.append(group);
    button.onclick = () => {
      if (!item.directory) {
        if (state.activeFile !== full) openFile(project, item.relative);
        return;
      }
      expanded[key] = !isExpanded;
      localStorage.setItem(optionsKey, JSON.stringify(expanded));
      refresh().catch(report);
    };

    if (!root) {
      button.onkeydown = event => {
        if (event.key !== 'F2') return;
        event.preventDefault();
        editName('rename', project, item, depth);
      };
    }
    row.oncontextmenu = async event => {
      event.preventDefault();
      event.stopPropagation();
      try {
        const choice = await studio.contextMenu('entry', {project, relative: item.relative, directory: item.directory});
        if (choice === 'open') await openFile(project, item.relative);
        if (choice === 'newFile') await newFile(project, item.relative);
        if (choice === 'rename' || choice === 'newFolder') editName(choice, project, item, depth);
        if (choice === 'move' || choice === 'duplicate' || choice === 'trash') {
          const request = { action: choice, project, relative: item.relative };
          await showChange(request, await changeEntry(request));
        }
        if (choice === 'removeProject') { await studio.removeProject(project); await refresh(); }
      } catch (err) { report(err); }
    };
    if (!item.directory) return;
    const actions = document.createElement('div');
    actions.className = 'tree-actions';
    action(actions, ['New model in ', item.name], 'document-add', () =>
      newFile(project, item.relative),
    );
    if (root) {
      action(
        actions,
        ['Remove ', item.name, ' from workspace'],
        'subtract',
        async () => {
          await studio.removeProject(project);
          await refresh();
        },
      );
    }
    row.append(actions);
    if (!isExpanded) return;
    let children;
    try {
      children = await studio.listFolder(project, item.relative);
    } catch (err) {
      if (current === generation)
        message(
          group,
          labelText('Folder unavailable. ', String(err.message ?? err)),
          depth + 1,
        );
      return;
    }
    if (current !== generation) return;
    if (!children.length) message(group, labelText('Empty folder'), depth + 1);
    await Promise.all(
      children.map((child) => entry(group, project, child, depth + 1, current)),
    );
  }

  async function refresh() {
    const current = ++generation;
    const snapshot = await studio.workspace();
    if (current !== generation) return;
    if (state?.needsLocation !== snapshot.needsLocation) {
      if (snapshot.needsLocation) {
        setWelcomeAction('workspace-primary', 'createWorkspace', 'Create a new workspace');
        setWelcomeAction('workspace-secondary', 'openWorkspace', 'Open existing workspace');
      } else {
        setWelcomeAction('workspace-primary', 'createProject', 'Create a project');
        setWelcomeAction('workspace-secondary', 'addProject', 'Add existing folder');
      }
    }
    state = snapshot;
    setup.hidden = !state.needsLocation && state.projects.length > 0;
    const contents = document.createDocumentFragment();
    await Promise.all(
      state.projects.map(({ path, name }) =>
        entry(
          contents,
          path,
          { name, relative: '', directory: true },
          0,
          current,
        ),
      ),
    );
    if (current === generation && !tree.querySelector('.tree-edit')) {
      const focused = tree.contains(document.activeElement) && document.activeElement.closest('.tree-name')?.dataset.entry;
      tree.replaceChildren(contents);
      if (focused) buttonFor(focused)?.focus({preventScroll:true});
    }
  }

  async function setWorkspace(mode) {
    if (await studio.setWorkspaceFolder(mode)) await refresh();
  }
  document.getElementById('refresh-projects').onclick = () =>
    refresh().catch(report);
  window.addEventListener('focus', () => refresh().catch(report));
  const toggle = document.getElementById('toggle-explorer');
  const sidebar = document.getElementById('explorer');
  function show(visible) {
    sidebar.hidden = !visible;
    toggle.setAttribute('aria-expanded', visible);
  }
  show(localStorage.getItem('workspace.hidden') !== 'true');
  toggle.onclick = () => {
    show(sidebar.hidden);
    localStorage.setItem('workspace.hidden', sidebar.hidden);
  };
  sidebar.oncontextmenu = async event => {
    if (event.target.closest('input')) return;
    event.preventDefault();
    try {
      const choice = await studio.contextMenu('workspace');
      if (choice) document.querySelector('[data-command="' + choice + '"]').click();
    } catch (err) { report(err); }
  };
  return {
    refresh,
    setWorkspace,
    async createProject() {
      if (await studio.createProject()) await refresh();
    },
    async addProject() {
      await studio.addProject();
      await refresh();
    },
  };
}

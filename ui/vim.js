import { parseVimSet, vimDefaults } from '../vim-options.mjs';
import { savedVimOptions } from './appearance.js';
import { initVimMode, VimMode } from 'monaco-vim';

const vim = VimMode.Vim;
const pref = 'nusmv-studio.vim';
const byId = id => document.getElementById(id);
const panes = { explorer: '#explorer', editor: '.editor-area, .statusbar', results: '.results-panel', graph: '.graph-panel' };
const neighbors = {
  editor: { h: 'explorer', j: 'results', l: 'graph' },
  results: { h: 'explorer', k: 'editor', l: 'graph' },
  graph: { h: 'editor' },
  explorer: { l: 'editor' },
};

export function connectVim(editor, commands, report) {
  const toggle = byId('vim-enabled'), status = byId('vim-status');
  let adapter, normal = true, generation = 0, chordTimer, menuChord;
  const paneKeys = new Map();
  const controlKeys = { normal: '', visual: '', insert: '' };
  let mode = 'normal';
  let returnFromGraph = 'editor';
  const pane = () => Object.keys(panes).find(key => document.activeElement?.closest(panes[key]));
  function available() {
    return toggle.checked && !document.querySelector('dialog[open]') &&
      !status.contains(document.activeElement) && !(pane() === 'editor' && editor.hasTextFocus() && !normal);
  }
  function syncMenu() {
    let next = '';
    if (toggle.checked && pane() && !document.querySelector('dialog[open]') && !status.contains(document.activeElement)) {
      next = 'w' + [...paneKeys.keys()].join('');
      if (editor.hasTextFocus()) next = 'w' + (normal ? 'avro' : '') + controlKeys[mode];
    }
    if (next !== menuChord) { menuChord = next; window.studio.vimNavigation(next); }
  }
  document.addEventListener('focusin', syncMenu);
  document.addEventListener('focusout', () => queueMicrotask(syncMenu));
  function move(direction) {
    const here = pane() ?? 'editor';
    const visible = Object.keys(panes).filter(key => document.querySelector(panes[key]).getClientRects().length);
    let target = neighbors[here][direction];
    if (here === 'graph' && direction === 'h') target = returnFromGraph;
    if (direction === 'w') target = visible[(visible.indexOf(here) + 1) % visible.length];
    if (!visible.includes(target)) return;
    if (target === 'graph') returnFromGraph = here === 'results' ? 'results' : 'editor';
    const root = document.querySelector(panes[target]);
    if (target === 'editor') { editor.focus(); return; }
    const selectors = {
      graph: '.graph-node[aria-pressed=true], .graph-node[tabindex="0"]',
      results: '[role=tab][aria-selected=true]',
      explorer: '.tree-row.is-active .tree-name, .tree-name, #workspace-setup:not([hidden]) button',
    };
    const current = root.querySelector('.tree-name[aria-current=page], .graph-node[aria-pressed=true]');
    (current ?? root.querySelector(selectors[target]) ?? root).focus();
  }
  function browsePane(key) {
    const here = pane(), active = document.activeElement;
    const arrow = { h: 'ArrowLeft', j: 'ArrowDown', k: 'ArrowUp', l: 'ArrowRight' }[key];
    if (!arrow || here === 'editor') return false;
    // Let the focused control's ordinary arrow handler decide first. This
    // keeps Vim navigation identical wherever a pane implements arrow keys.
    if (!active.dispatchEvent(new KeyboardEvent('keydown', {key: arrow, bubbles: true, cancelable: true}))) return true;
    if (here === 'explorer' && active.matches('[aria-expanded]') && (key === 'h' || key === 'l')) {
      if ((active.getAttribute('aria-expanded') === 'true') !== (key === 'l')) active.click();
      return true;
    }
    if (key !== 'j' && key !== 'k') return false;
    const selector = here === 'explorer' ? '.tree-name, #workspace-setup button' :
      '[role=tab][aria-selected=true], summary, button:not(.tool), [role=region][tabindex]';
    const items = [...document.querySelector(panes[here]).querySelectorAll(selector)]
      .filter(el => el.getClientRects().length && !el.disabled);
    if (!items.length) return false;
    items[Math.max(0, Math.min(items.length - 1, items.indexOf(active) + (key === 'j' ? 1 : -1)))].focus();
    return true;
  }
  function cancelChord() { clearTimeout(chordTimer); chordTimer = null; }
  window.addEventListener('blur', cancelChord);
  window.addEventListener('keydown', event => {
    if (toggle.checked && !normal && editor.hasTextFocus() && !controlKeys.insert.includes('w') &&
        event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.key === 'w') {
      event.preventDefault(); event.stopImmediatePropagation();
      editor.trigger('vim', 'deleteWordLeft', {});
      return;
    }
    if (!available() || !pane() || event.isComposing) { cancelChord(); return; }
    if (event.altKey || event.metaKey || event.shiftKey) { cancelChord(); return; }
    if (chordTimer) {
      cancelChord();
      if (!['h','j','k','l','w'].includes(event.key)) return;
      event.preventDefault(); event.stopImmediatePropagation(); move(event.key);
    } else if (event.ctrlKey && event.key === 'w') {
      event.preventDefault(); event.stopImmediatePropagation();
      chordTimer = setTimeout(cancelChord, 1500);
    } else if (event.ctrlKey && pane() !== 'editor' && paneKeys.has(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      move(paneKeys.get(event.key));
    } else if (!event.ctrlKey && browsePane(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  vim.defineAction('jumpToSymbol', (_cm, { command }) => {
    editor.trigger('vim', command, {});
  });
  vim.defineAction('scrollHalfWidth', (_cm, {direction, repeat}) => {
    const layout = editor.getLayoutInfo();
    if (layout.wrappingColumn !== -1) return;
    const width = layout.contentWidth - layout.verticalScrollbarWidth;
    const {lineNumber, column} = editor.getPosition();
    const lastColumn = Math.max(1, editor.getModel().getLineMaxColumn(lineNumber) - 1);
    const offset = col => editor.getOffsetForColumn(lineNumber, col);
    const limit = Math.min(offset(lastColumn), editor.getScrollWidth() - layout.contentWidth);
    const left = Math.max(0, Math.min(limit, editor.getScrollLeft() + direction * repeat * width / 2));
    const right = left + width;
    const cursor = offset(column);
    if (cursor < left || cursor >= right) {
      // Resolve by rendered offsets so tabs and wide characters keep their widths.
      let low = 1, high = lastColumn;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (offset(mid) < (cursor < left ? left : right)) low = mid + 1;
        else high = mid;
      }
      editor.setPosition({lineNumber, column: cursor < left ? low : Math.max(1, low - 1)});
    }
    editor.setScrollLeft(left);
  });

  function action(name, prefix, callback) {
    vim.defineEx(name, prefix, (_cm, params) => {
      if (params.argString?.trim()) { report('This command takes no arguments in Studio.'); return; }
      Promise.resolve().then(callback).catch(e => report(e.message));
    });
  }
  action('write', 'w', commands.save);
  action('quit', 'q', commands.closeTab);
  action('close', 'clo', commands.closeTab);
  action('wq', 'wq', commands.writeQuit);
  action('xit', 'x', commands.writeQuit);
  action('enew', 'ene', commands.new);
  action('bnext', 'bn', () => commands.cycle(1));
  action('bprevious', 'bp', () => commands.cycle(-1));
  vim.defineEx('wincmd', 'winc', (_cm, params) => move(params.args?.[0]));

  const globalOptions = { ...vimDefaults, ...savedVimOptions() };
  const locals = new WeakMap();
  function displayOptions(options) {
    const relative = options.number ? 'relative' : line => String(Math.abs(line - (editor.getPosition()?.lineNumber ?? 1)));
    editor.updateOptions({
      lineNumbers: options.relativenumber ? relative : options.number ? 'on' : 'off',
      wordWrap: options.wrap ? 'on' : 'off',
      renderLineHighlight: options.cursorline ? 'all' : 'none',
      cursorSurroundingLines: options.scrolloff,
      cursorSurroundingLinesStyle: options.scrolloff ? 'all' : 'default',
    });
  }
  function setOptions(params) {
    const model = editor.getModel();
    const local = locals.get(model) ?? {};
    const scope = params.setCfg?.scope;
    try {
      const result = parseVimSet(params.args ?? [], scope === 'global' ? globalOptions : { ...globalOptions, ...local });
      if (!result) return false;
      if (Object.keys(result.patch).length) {
        if (scope === 'local') {
          Object.assign(local, result.patch);
          locals.set(model, local);
        } else {
          Object.assign(globalOptions, result.patch);
          if (!scope) for (const key of Object.keys(result.patch)) delete local[key];
          window.studio.changeAppearance('vim', result.patch).catch(e => report(e.message));
        }
        displayOptions({ ...globalOptions, ...local });
      }
      if (result.message) adapter.openNotification(document.createTextNode(result.message));
    } catch (error) { adapter.openNotification(document.createTextNode(error.message)); }
    return true;
  }
  function detach() {
    if (!adapter) return;
    adapter.dispose();
    adapter = null;
    displayOptions(vimDefaults);
    editor.updateOptions({ cursorBlinking: 'smooth', cursorStyle: 'line' });
    cancelChord();
  }
  function attach() {
    if (!toggle.checked || !editor.getModel() || adapter) return;
    normal = true;
    mode = 'normal';
    adapter = initVimMode(editor, status);
    adapter.studioSetOptions = setOptions;
    displayOptions({ ...globalOptions, ...locals.get(editor.getModel()) });
    adapter.on('vim-mode-change', event => {
      mode = event.mode === 'replace' ? 'insert' : event.mode;
      normal = mode !== 'insert';
      syncMenu();
    });
    syncMenu();
  }
  async function configure() {
    const ticket = ++generation;
    detach();
    vim.mapclear();
    paneKeys.clear();
    for (const context of Object.keys(controlKeys)) controlKeys[context] = '';
    status.hidden = !toggle.checked;
    toggle.setAttribute('aria-busy', String(toggle.checked));
    syncMenu();
    if (!toggle.checked) return;
    vim.mapCommand('gd', 'action', 'jumpToSymbol', { command: 'editor.action.revealDefinition' }, { context: 'normal' });
    vim.mapCommand('gD', 'action', 'jumpToSymbol', { command: 'editor.action.revealDeclaration' }, { context: 'normal' });
    attach();
    try {
      const { mappings } = await window.studio.readVimMappings();
      if (generation !== ticket) return;
      for (const {lhs, rhs, context, recursive} of mappings) {
        const split = rhs.match(/^:wincmd ([hjklw])$/);
        const control = lhs.match(/^<C-([a-z])>$/);
        if (control) controlKeys[context] += control[1];
        if (context === 'normal' && split && control) paneKeys.set(control[1], split[1]);
        if (rhs.startsWith(':')) vim.map(lhs, rhs, context);
        else vim._mapCommand({ keys: lhs, type: 'keyToKey', toKeys: rhs, context, nonRecursive: !recursive });
      }
      syncMenu();
    } catch (error) {
      if (generation === ticket) report(error.message);
    } finally {
      if (generation === ticket) toggle.removeAttribute('aria-busy');
    }
  }
  toggle.checked = localStorage.getItem(pref) === 'true';
  toggle.onchange = () => { localStorage.setItem(pref, String(toggle.checked)); configure(); };
  configure();
  return { detach, attach };
}

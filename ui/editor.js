import { labelText, labelAttribute, setLabel } from './labels.js';
import { setIconBusy } from 'studio-icon-motion';
import { connectAppearance } from './appearance.js';
import { allowsConeReduction } from '../check-options.mjs';
import { createDocumentTabs } from './document-tabs.js';
import { connectDisk } from './disk-sync.js';
import { createExplorer } from './workspace.js';
import { createLanguageService, EDIT_IDLE_MS } from './language-service.js';
import { registerCompletions } from './completions.js';
import { registerNavigation } from './navigation.js';
import { referenceLegend } from '../language/semantic-legend.js';
import 'monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens.js';
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2.js';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js';
import { connectVim } from './vim.js';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/editor/browser/coreCommands.js';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js';
import 'monaco-editor/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';
import 'monaco-editor/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/editor/contrib/gotoError/browser/gotoError.js';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor.js';
import 'monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js';
import nusmvMonarch from './nusmv.monarch.js';
import { createSourceLink } from './source-link.js';
import { buildTraceWalk } from './trace-walk.js';
import { createGraphView } from './graph.js';
import { createStateInspector } from './state-inspector.js';
import { parseCheckOutput } from './nusmv-output.js';
import { graphPattern } from './app-icon.js';
import { graphDOT, graphPNG, graphSVG } from './export-graph.js';
import { traceCSV, traceJSON } from './export-trace.js';
import './styles.css';
import './appearance.css';

import manifest from '../package.json';
const APP_VERSION = manifest.version;
const studio = window.studio;

const BLANK = 'MODULE main\n';

self.MonacoEnvironment = {
  getWorker: (_moduleId, label) => new Worker('editor.worker.js', { name: label }),
};

const $ = (id) => document.getElementById(id);

// Each async request kind takes a ticket; only the newest ticket may publish.
function latest() {
  let current = 0;
  return {
    take() {
      const ticket = ++current;
      return () => ticket === current;
    },
    drop() {
      current += 1;
    },
  };
}

function messageOf(error) {
  const text = String(error?.message ?? error ?? 'Unknown error');
  return text.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:[A-Za-z]*Error):\s*/, '');
}

function icon(name, className = '') {
  const span = document.createElement('span');
  span.className = `icon ${className}`.trim();
  span.style.setProperty('--icon', `url(assets/icons/${name}.svg)`);
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'aria-label' || key === 'labelTitle') labelAttribute(element, key === 'labelTitle' ? 'title' : key, value);
    else element.setAttribute(key, value);
  }
  element.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

function button(label, onClick, { primary = false, iconName = null } = {}) {
  return h(
    'button',
    { class: primary ? 'btn is-primary' : 'btn', type: 'button', onclick: onClick },
    iconName ? icon(iconName) : null,
    labelText(label),
  );
}

function formatSeconds(ms) {
  return ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

function notify(message, tone = 'error') {
  const toast = h(
    'div',
    { class: `toast is-${tone}`, role: tone === 'error' ? 'alert' : 'status' },
    icon(tone === 'error' ? 'error-circle' : 'checkmark-circle'),
    h('span', {}, message),
  );
  $('toasts').append(toast);
  setTimeout(() => toast.remove(), tone === 'error' ? 7000 : 2800);
}

// ---------------------------------------------------------------- Monaco

monaco.languages.register({ id: 'nusmv', extensions: ['.smv'], aliases: ['NuSMV', 'nusmv'] });
const languageService = createLanguageService((model, diagnostics) => {
  const markers = diagnostics.map(({ range, message, data }) => ({
    source: ['lexing-error', 'parsing-error'].includes(data?.code) ? 'NuSMV grammar' : 'NuSMV semantics',
    severity: monaco.MarkerSeverity.Error, message,
    startLineNumber: range.start.line + 1, startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1, endColumn: range.end.character + 1,
  }));
  updateDiagnosticMarkers(model, { language: markers });
});
registerCompletions(monaco, languageService);
registerNavigation(monaco, languageService, notify);
monaco.languages.registerDocumentSemanticTokensProvider('nusmv', {
  getLegend: () => referenceLegend,
  async provideDocumentSemanticTokens(model, _previous, token) {
    const revision = model.getVersionId();
    const data = await languageService.referenceTokens(model);
    if (data && !token.isCancellationRequested && !model.isDisposed() && model.getVersionId() === revision)
      return { data };
    return null;
  },
  releaseDocumentSemanticTokens() {},
});
monaco.languages.setMonarchTokensProvider('nusmv', nusmvMonarch);
monaco.languages.setLanguageConfiguration('nusmv', {
  comments: { lineComment: '--' },
  brackets: [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ],
  autoClosingPairs: [
    { open: '(', close: ')' },
    { open: '[', close: ']' },
    { open: '{', close: '}' },
  ],
  surroundingPairs: [
    { open: '(', close: ')' },
    { open: '[', close: ']' },
    { open: '{', close: '}' },
  ],
  wordPattern: /[A-Za-z_][A-Za-z0-9_$#-]*|\d+/,
  indentationRules: {
    increaseIndentPattern:
      /^\s*(?:MODULE\b.*|VAR|IVAR|FROZENVAR|ASSIGN|DEFINE|CONSTANTS|INIT|INVAR|TRANS|FAIRNESS|JUSTICE|COMPASSION)\s*$|\bcase\s*$/,
    decreaseIndentPattern: /^\s*esac\b/,
  },
});

const themeName = connectAppearance(monaco, notify);

const editor = monaco.editor.create($('editor'), {
  model: null,
  tabSize: 2,
  indentSize: 2,
  insertSpaces: true,
  detectIndentation: false,
  theme: themeName,
  automaticLayout: true,
  contextmenu: false,
  fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--code-font'),
  fontSize: 13,
  lineHeight: 20,
  padding: { top: 12, bottom: 12 },
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  cursorBlinking: 'smooth',
  renderLineHighlight: 'all',
  fixedOverflowWidgets: true,
  folding: true,
  showFoldingControls: 'mouseover',
  links: false,
  wordBasedSuggestions: 'off',
  'semanticHighlighting.enabled': true,
  quickSuggestions: {other: true, comments: false, strings: false},
  suggestOnTriggerCharacters: true,
  suggest: {insertMode: 'replace'},
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  guides: { indentation: true },
  bracketPairColorization: { enabled: false },
});

editor.onContextMenu(async ({event, target}) => {
  if (!editor.getModel() || target.element?.closest('input:not(.inputarea)')) return;
  event.preventDefault();
  const model = editor.getModel();
  try {
    const position = target.position ?? editor.getPosition();
    const version = model.getVersionId();
    const choice = await studio.contextMenu('editor', {
      undo: model.canUndo(), redo: model.canRedo(), symbol: !!position && !!model.getWordAtPosition(position),
    });
    if (!choice || editor.getModel() !== model) return;
    editor.focus();
    if (['editor.action.revealDefinition', 'editor.action.revealDeclaration',
         'editor.action.referenceSearch.trigger', 'editor.action.rename'].includes(choice)) {
      if (position && model.getVersionId() === version) {
        editor.setPosition(position);
        editor.trigger('contextMenu', choice, {});
      }
    } else if (choice === 'occurrences') await editor.getAction('editor.action.changeAll')?.run();
    else editor.trigger('contextMenu', choice, {});
  } catch (error) { notify(messageOf(error)); }
});
document.addEventListener('contextmenu', event => {
  if (event.defaultPrevented) return;
  const editable = event.target.closest('textarea, input:not([type]), input[type=text], [contenteditable=true]');
  if (!editable && !window.getSelection()?.toString()) return;
  event.preventDefault();
  studio.contextMenu(editable ? 'editable' : 'selection').catch(reportWorkspaceError);
});

// ---------------------------------------------------------------- Document

// `savedVersion` is the model's alternative version id at the last load or
// save; undoing back to it makes the document clean again.
const documents = new Map();
let doc = null;
let reportedDirty = false;
let shownDirty;
const updateTabs = createDocumentTabs($('document-tabs'), {
  icon, isDirty,
  contextMenu: async id => {
    try {
      if (await studio.contextMenu('tab', {id}) === 'close' && documents.has(id))
        await serial(() => closeTab(documents.get(id)));
    } catch (error) { reportWorkspaceError(error); }
  },
  select: (id, focusTab) => serial(() => selectDocument(documents.get(id), focusTab)).catch(reportWorkspaceError),
  close: id => serial(() => closeTab(documents.get(id))).catch(reportWorkspaceError),
});
const disk = connectDisk({studio, documents, current: () => doc, editor,
  serial, isDirty, syncDirty, save, notify, messageOf});

function isDirty(file = doc) {
  if (file?.external) return true;
  if (!file || file.model.getAlternativeVersionId() === file.savedVersion) return false;
  // An Insert-mode escape sequence can type and remove its prefix without
  // changing the saved text. Monaco assigns a fresh version to both edits.
  if (file.model.getValueLength() !== file.savedText.length || file.model.getValue() !== file.savedText) return true;
  file.savedVersion = file.model.getAlternativeVersionId();
  return false;
}

function syncDirty({ force = false } = {}) {
  if (!doc) return;
  const dirty = isDirty();
  if (!force && dirty === shownDirty) return;
  shownDirty = dirty;
  const anyDirty = [...documents.values()].some(file => isDirty(file));
  if (force || anyDirty !== reportedDirty) {
    reportedDirty = anyDirty;
    studio.dirty(anyDirty);
  }
  updateTabs(documents, doc.id);
  disk.updateWarning(doc);
}

function availableUntitledName() {
  const used = new Set(Array.from(documents.values(), file => file.name ?? file.untitled));
  let name = 'Untitled';
  for (let suffix = 2; used.has(name); suffix++) name = 'Untitled ' + suffix;
  return name;
}

function registerDocument(handle) {
  if (documents.has(handle.id)) return documents.get(handle.id);
  const { id, name, path, text } = handle;
  const uri = monaco.Uri.from({ scheme: 'inmemory', path: '/models/' + id + '.smv' });
  const model = monaco.editor.createModel(text, 'nusmv', uri);
  languageService.observe(model);
  model.updateOptions({ tabSize: 2, indentSize: 2, insertSpaces: true });
  const untitled = name ? null : availableUntitledName();
  const file = {
    id, name, path, untitled, model, savedText: model.getValue(), savedVersion: model.getAlternativeVersionId(),
    history: { visits: [{}], index: 0 }, view: null, check: { status: 'idle' }, checkRun: latest(),
    graph: { status: 'loading', graph: null }, resultTab: 'properties',
  };
  documents.set(id, file);
  disk.observe(file, handle);
  return file;
}

async function selectDocument(file, focusTab = false) {
  if (!file) return;
  if (file !== doc) {
    await studio.activateDocument(file.id);
    if ($('check-dialog').open) $('check-dialog').close('cancel');
    if (doc) {
      doc.view = editor.saveViewState();
      doc.graph = graphState;
      doc.trace = traceSelection;
      doc.nodeId = browse.selected?.id;
      doc.resultTab = $('tab-output').getAttribute('aria-selected') === 'true' ? 'output' : 'properties';
      if (documents.has(doc.id) && graphState.status === 'loading') studio.cancel('graph', doc.id);
    }
    graphRun.drop();
    clearTimeout(graphTimer);
    graphTimer = 0;
    stopElapsedClock();
    traceSelection = null;
    displayGraph(null, false);
    doc = file;
    vimEditing.detach();
    editor.setModel(file.model);
    if (file.view) editor.restoreViewState(file.view);
    else if (file.model.getValue() === BLANK) editor.setPosition(file.model.getFullModelRange().getEndPosition());
    vimEditing.attach();
    check = file.check;
    graphState = file.graph;
    renderCheck();
    selectTab(file.resultTab);
    setGraph(file.graph);
    if (file.trace && check.specs?.includes(file.trace.spec)) showTrace(file.trace.spec, file.trace.index, false);
    else if (file.nodeId != null) graphView.select(file.nodeId, false);
    pruneHistory();
    if (check.status === 'running') startElapsedClock();
    if (file.graph.status === 'loading' || file.graph.status === 'paused') requestGraph();
    syncDirty({force: true});
    explorer.refresh().catch(reportWorkspaceError);
  }
  if (focusTab) $('document-tabs').querySelector('[aria-selected="true"]')?.focus();
  else editor.focus();
}

async function openDocument(fetchNext) {
  const handle = await fetchNext();
  if (handle) await selectDocument(registerDocument(handle));
}

async function confirmDiscard(file) {
  if (!isDirty(file)) return true;
  const dialog = $('confirm-dialog');
  setLabel($('confirm-title'), ...(file.name ? ['Save changes to “', file.name, '”?'] : ['Save changes to “' + file.untitled + '”?']));
  dialog.returnValue = '';
  dialog.showModal();
  const choice = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), {once: true}));
  if (choice === 'discard') return true;
  if (choice === 'save') return await save(false, file) && !isDirty(file);
  return false;
}

async function closeTab(file) {
  if (!file || !(await confirmDiscard(file))) return;
  const nextId = await studio.closeDocument(file.id);
  await removeTabs([file.id], nextId);
}

async function removeTabs(ids, nextId) {
  const removed = ids.map(id => documents.get(id)).filter(Boolean);
  for (const file of removed) {
    file.checkRun.drop();
    documents.delete(file.id);
  }
  if (removed.includes(doc)) {
    const next = documents.get(nextId) ?? documents.values().next().value ?? registerDocument(await studio.newDocument());
    await selectDocument(next);
  } else syncDirty({force: true});
  for (const file of removed) file.model.dispose();
}

const formatOnSave = $('format-on-save');
formatOnSave.checked = localStorage.getItem('nusmv-studio.formatOnSave') === 'true';
formatOnSave.onchange = () => localStorage.setItem('nusmv-studio.formatOnSave', String(formatOnSave.checked));

async function formatBeforeSave(file) {
  if (file === doc) return editor.getAction('editor.action.formatDocument').run();
  // Closing a background tab can also save it. Keep the active tab in place.
  const {model} = file;
  const {tabSize, insertSpaces} = model.getOptions();
  const result = await languageService.format(model, {tabSize, insertSpaces});
  if (result?.text === undefined) return;
  model.pushStackElement();
  model.pushEditOperations([], [{range: model.getFullModelRange(), text: result.text}], () => null);
  file.graph = {status: 'loading', graph: null};
}

async function save(saveAs, file = doc, overwrite) {
  if (!file) return false;
  if (!overwrite && formatOnSave.checked && isDirty(file)) await formatBeforeSave(file);
  file.model.pushStackElement();
  const version = file.model.getAlternativeVersionId();
  const savedText = file.model.getValue();
  const saved = await studio.save(file.id, disk.textOf(file), saveAs, overwrite);
  if (!saved) return false;
  if (saved.conflict) return disk.conflict(file);
  Object.assign(file, {name: saved.name, path: saved.path, savedText, savedVersion: version});
  disk.saveFinished(file);
  explorer.refresh().catch(reportWorkspaceError);
  return true;
}

editor.onDidChangeModelContent(() => {
  // Undo/redo restore the alternative version id after this event fires.
  queueMicrotask(syncDirty);
  renderCheckSummary();
  scheduleGraph();
});

editor.onDidChangeCursorPosition(({ position }) => {
  setLabel($('status-cursor'), `Ln ${position.lineNumber}, Col ${position.column}`);
});

function revealLine(line) {
  const model = editor.getModel();
  const lineNumber = Math.min(Math.max(1, line), model.getLineCount());
  editor.revealLineInCenterIfOutsideViewport(lineNumber);
  editor.setPosition({ lineNumber, column: model.getLineFirstNonWhitespaceColumn(lineNumber) || 1 });
  editor.focus();
}

// The engine can report the same syntax error as the editor grammar. Keep
// its diagnostic (including the token and engine wording) when both arrive.
const modelDiagnostics = new WeakMap();
function updateDiagnosticMarkers(model, update) {
  const revision = model.getVersionId();
  const previous = modelDiagnostics.get(model);
  const state = { language: [], engine: [], ...(previous?.revision === revision ? previous : {}), revision, ...update };
  modelDiagnostics.set(model, state);
  const syntaxLines = new Set(state.engine.filter(marker => /syntax error/i.test(marker.message))
    .map(marker => marker.startLineNumber));
  monaco.editor.setModelMarkers(model, 'nusmv', [
    ...state.engine, ...state.language.filter(marker => marker.source !== 'NuSMV grammar' || !syntaxLines.has(marker.startLineNumber)),
  ]);
}

// Underline the offending token when NuSMV names one, otherwise the line.
function setDiagnostics(errors, model = editor.getModel()) {
  const markers = errors.map(({ line, message }) => {
    const lineNumber = Math.min(Math.max(1, line), model.getLineCount());
    const content = model.getLineContent(lineNumber);
    const token = /at token "([^"]+)"|"([^"]+)" undefined/.exec(message);
    const at = token ? content.indexOf(token[1] ?? token[2]) : -1;
    const startColumn = at >= 0 ? at + 1 : Math.max(1, model.getLineFirstNonWhitespaceColumn(lineNumber));
    const endColumn = at >= 0 ? at + 1 + (token[1] ?? token[2]).length : model.getLineMaxColumn(lineNumber);
    return {
      severity: monaco.MarkerSeverity.Error,
      source: 'NuSMV',
      message,
      startLineNumber: lineNumber,
      endLineNumber: lineNumber,
      startColumn,
      endColumn: Math.max(endColumn, startColumn + 1),
    };
  });
  updateDiagnosticMarkers(model, { engine: markers });
}

// ---------------------------------------------------------------- Check

// status: idle | running | cancelled | done | failed
let check = { status: 'idle' };
let elapsedTimer = 0;

function setCheck(next, file = doc) {
  file.check = next;
  if (file !== doc) return;
  if (traceSelection || displayed?.kind === 'counterexample') returnToOverview(false, false);
  check = next;
  pruneHistory();
  renderCheck();
}

const allowedSeconds = [10, 30, 120, 600];
const savedSeconds = Number(localStorage.getItem('check.seconds'));
const savedMemory = Number(localStorage.getItem('check.memory'));
let checkOptions = {useOrder: localStorage.getItem('check.order') !== 'false', memoryMiB: [512, 1024, 2048, 4096].includes(savedMemory) ? savedMemory : 1024, seconds: allowedSeconds.includes(savedSeconds) ? savedSeconds : 30, cone: localStorage.getItem('check.cone') === 'true'};

async function openCheckOptions() {
  const dialog = $('check-dialog');
  if (dialog.open || check.status === 'running') return;
  const model = editor.getModel();
  if (!model) return;
  const version = model.getAlternativeVersionId();
  const documentId = doc.id;
  const picker = $('check-property');
  const all = new Option('', '');
  all.append(labelText('All properties'));
  picker.replaceChildren(all);
  $('check-seconds').value = String(checkOptions.seconds);
  $('check-memory').value = String(checkOptions.memoryMiB);
  const allowCone = allowsConeReduction(model.getValue());
  $('check-cone').disabled = !allowCone;
  $('check-cone').checked = allowCone && checkOptions.cone;
  if (allowCone) setLabel($('cone-hint'), 'Checks variables relevant to each property. Counterexamples may show only those variables.');
  else setLabel($('cone-hint'), 'This model contains ', 'COMPUTE', '. Studio uses the full model to preserve path lengths.');
  $('check-order').checked = checkOptions.useOrder;
  $('order-setting').hidden = true;
  setLabel($('property-status'), 'Reading properties from NuSMV…');
  dialog.returnValue = '';
  dialog.showModal();
  let closed = false;
  dialog.addEventListener('close', () => {
    closed = true;
    studio.cancel('listProperties', documentId);
    if (dialog.returnValue !== 'run') return;
    if (editor.getModel() !== model || model.getAlternativeVersionId() !== version) {
      notify(labelText('The model changed. Choose the property again.'));
      return;
    }
    checkOptions = { useOrder: $('check-order').checked, memoryMiB: Number($('check-memory').value), seconds: Number($('check-seconds').value), cone: allowCone ? $('check-cone').checked : checkOptions.cone };
    localStorage.setItem('check.order', checkOptions.useOrder);
    localStorage.setItem('check.memory', checkOptions.memoryMiB);
    localStorage.setItem('check.seconds', checkOptions.seconds);
    localStorage.setItem('check.cone', checkOptions.cone);
    runCheck(picker.value === '' ? null : Number(picker.value));
  }, {once: true});
  try {
    const {properties: entries, order} = await studio.listProperties(model.getValue(), documentId);
    if (closed) return;
    $('order-setting').hidden = !order;
    $('order-name').textContent = order ?? '';
    for (const entry of entries) picker.add(new Option(`#${entry.index}  ${entry.formula}`, String(entry.index)));
    setLabel($('property-status'), entries.length ? '' : 'No properties declared.');
  } catch (error) {
    if (!closed) $('property-status').textContent = messageOf(error);
  }
}
$('check-options').addEventListener('click', openCheckOptions);
$('close-check-options').onclick = () => $('check-dialog').close('cancel');

function resumeGraph() {
  if (graphState.status === 'paused') requestGraph();
}

async function runCheck(property = null) {
  const file = doc;
  if (!file) return;
  if (resultsPanel.hidden) {
    selectTab('properties');
    setResultsVisible(true);
  }
  if (graphState.status === 'loading' || graphTimer) {
    clearTimeout(graphTimer);
    graphTimer = 0;
    graphRun.drop();
    setGraph({ ...graphState, status: 'paused' });
  }
  const isCurrent = file.checkRun.take();
  const model = file.model;
  const version = model.getAlternativeVersionId();
  const startedAt = performance.now();
  setCheck({ status: 'running', version, startedAt }, file);
  startElapsedClock();
  try {
    const { output, code, incomplete } = await studio.check(model.getValue(), { ...checkOptions, property }, file.id);
    if (!isCurrent()) return;
    const parsed = parseCheckOutput(output ?? '');
    if (model.getAlternativeVersionId() === version) setDiagnostics(parsed.errors, model);
    setCheck({ status: 'done', version, output: output ?? '', code, incomplete, ...parsed, elapsed: performance.now() - startedAt }, file);
  } catch (error) {
    if (isCurrent()) setCheck({ status: 'failed', version, message: messageOf(error) }, file);
  } finally {
    if (file === doc && isCurrent()) { stopElapsedClock(); resumeGraph(); }
  }
}

function stopCheck() {
  if (check.status !== 'running') return;
  doc.checkRun.drop();
  stopElapsedClock();
  studio.cancel('check', doc.id);
  setCheck({ status: 'cancelled' });
  resumeGraph();
}

function startElapsedClock() {
  clearInterval(elapsedTimer);
  elapsedTimer = setInterval(renderStatus, 1000);
}

function stopElapsedClock() {
  clearInterval(elapsedTimer);
}

const isOutdated = () =>
  (check.status === 'done' || check.status === 'failed') && check.version !== editor.getModel().getAlternativeVersionId();

function renderCheck() {
  const running = check.status === 'running';
  $('check-options').disabled = running;
  $('run').classList.toggle('is-running', running);
  $('run-icon').style.setProperty('--icon', `url(assets/icons/${running ? 'stop' : 'play'}.svg)`);
  setLabel($('run-label'), running ? 'Stop' : 'Check');
  labelAttribute($('run'), 'title', running ? 'Stop the running check' : 'Check all specifications');
  $('spec-count').textContent = check.status === 'done' && check.specs.length ? String(check.specs.length) : '';
  renderProperties();
  renderOutput();
  renderCheckSummary();
}

function renderCheckSummary() {
  const summary = $('summary');
  summary.replaceChildren();
  if (check.status === 'done' && check.specs.length) {
    const passed = check.specs.filter((spec) => spec.holds).length;
    const failed = check.specs.filter(spec => spec.holds === false).length;
    const computed = check.specs.length - passed - failed;
    if (computed) summary.append(h('span', { class: 'summary-item' }, `${computed} computed`));
    if (passed || failed) summary.append(h('span', { class: 'summary-item is-pass' }, icon('checkmark-circle'), `${passed} hold`));
    if (failed) summary.append(h('span', { class: 'summary-item is-fail' }, icon('dismiss-circle'), `${failed} fail`));
  }
  if (isOutdated()) {
    summary.prepend(
      h('span', { class: 'outdated', labelTitle: 'The model changed after this check ran.' }, icon('warning'), labelText('Model changed since check')),
    );
  }
  renderStatus();
}

function renderStatus() {
  const status = $('status-check');
  status.replaceChildren();
  switch (check.status) {
    case 'idle':
      status.append(labelText(engine.status === 'missing' ? 'NuSMV engine not found' : 'Ready'));
      break;
    case 'running': {
      const seconds = Math.floor((performance.now() - check.startedAt) / 1000);
      status.append(h('span', { class: 'spinner' }), labelText(seconds ? `Checking… ${seconds} s` : 'Checking…'));
      break;
    }
    case 'cancelled':
      status.append(labelText('Check stopped'));
      break;
    case 'failed':
      status.append(labelText('Check failed'));
      break;
    case 'done': {
      const failed = check.specs.filter((spec) => spec.holds === false).length;
      const computed = check.specs.filter(spec => spec.logic === 'COMPUTE').length;
      const verdict = check.incomplete ? 'Check incomplete' : check.errors.length
        ? `${check.errors.length} error${check.errors.length === 1 ? '' : 's'}`
        : computed ? `${computed} computed · ${check.specs.length - computed - failed} hold · ${failed} fail`
        : check.specs.length
          ? failed
            ? `${failed} of ${check.specs.length} specifications fail`
            : check.specs.length === 1
              ? 'The specification holds'
              : `All ${check.specs.length} specifications hold`
          : 'No specifications checked';
      status.append(labelText(`${verdict} · ${formatSeconds(check.elapsed)}`));
      break;
    }
  }
}

function emptyState({ iconName, tone = '', title, body = null, detail = null, actions = [] }) {
  return h(
    'div',
    { class: `empty ${tone ? `is-${tone}` : ''}` },
    icon(iconName),
    h('div', { class: 'empty-text' }, h('strong', {}, labelText(title)), body ? h('span', {}, body instanceof Node ? body : labelText(body)) : null, detail ? h('pre', {}, detail) : null),
    actions.length ? h('div', { class: 'empty-actions' }, ...actions) : null,
  );
}

function engineActions() {
  return [button('Choose binary…', () => (openSettings(), chooseEngine())), button('Install NuSMV', () => installEngine(), { primary: true, iconName: 'arrow-down-to-line' })];
}

function renderProperties() {
  const view = $('view-properties');
  view.replaceChildren(propertiesContent());
  markTraceRow();
}

function propertiesContent() {
  switch (check.status) {
    case 'idle':
      if (engine.status === 'missing') {
        return emptyState({
          iconName: 'warning',
          tone: 'warn',
          title: 'NuSMV is not installed',
          body: 'Install the engine or point NuSMV Studio at an existing binary to check models.',
          actions: engineActions(),
        });
      }
      return emptyState({
        iconName: 'checkmark-circle',
        title: 'No results yet',
        body: labelText('Run Check to verify every ', 'CTLSPEC, LTLSPEC', ' and ', 'INVARSPEC', ' in this model.'),
        actions: [button('Check', () => runCheck(), { primary: true, iconName: 'play' })],
      });
    case 'running':
      return h(
        'div',
        { class: 'empty' },
        h('span', { class: 'spinner', style: 'width:18px;height:18px;color:var(--accent)' }),
        h('div', { class: 'empty-text' }, h('strong', {}, labelText('Checking the model')), h('span', {}, labelText('NuSMV is building the state space and evaluating each specification.'))),
        h('div', { class: 'empty-actions' }, button('Stop', () => stopCheck(), { iconName: 'stop' })),
      );
    case 'cancelled':
      return emptyState({
        iconName: 'stop',
        title: 'Check stopped',
        body: 'The previous run was cancelled before NuSMV finished.',
        actions: [button('Check again', () => runCheck(), { iconName: 'play' })],
      });
    case 'failed':
      return emptyState({
        iconName: 'error-circle',
        tone: 'error',
        title: 'The check could not run',
        detail: check.message,
        actions: engine.status === 'missing' ? engineActions() : [button('Try again', () => runCheck(), { iconName: 'arrow-sync' })],
      });
    case 'done':
      if (check.incomplete) return h('div', {},
        emptyState({iconName:'warning', tone:'warn', title:'Check incomplete', body:labelText('', check.incomplete, ' Pending properties have no verdict.'),
          actions:[button('Check options', openCheckOptions), button('Show output', () => selectTab('output'))]}),
        check.specs.length ? doneContent() : null);
      return doneContent();
  }
}

function doneContent() {
  if (check.errors.length) {
    return h(
      'ul',
      { class: 'list', 'aria-label': 'Model errors' },
      ...check.errors.map((error) =>
        h(
          'li',
          {},
          h(
            'button',
            { class: 'row', type: 'button', labelTitle: 'Go to line', onclick: () => revealLine(error.line) },
            icon('error-circle', 'is-fail'),
            h('span', { class: 'line-ref' }, labelText(`Line ${error.line}`)),
            h('span', { class: 'message' }, error.message),
          ),
        ),
      ),
    );
  }
  if (!check.specs.length) {
    const failedRun = check.code !== 0;
    return emptyState({
      iconName: failedRun ? 'error-circle' : 'info',
      tone: failedRun ? 'error' : '',
      title: failedRun ? `NuSMV exited with code ${check.code}` : 'No specifications in this model',
      body: failedRun ? 'See the Output tab for the full log.' : labelText('Add a ', 'CTLSPEC, LTLSPEC', ' or ', 'INVARSPEC', ' and run Check again.'),
      actions: [button('Show output', () => selectTab('output'), { iconName: 'terminal' })],
    });
  }
  let firstFailure = true;
  return h(
    'ul',
    { class: 'list', 'aria-label': 'Specification results' },
    ...check.specs.map((spec) => {
      if (spec.logic === 'COMPUTE') return h('li', {}, h('div', { class: 'row' },
        h('span', { class: 'chevron-gap' }), h('code', { class: 'formula', title: spec.formula }, spec.formula),
        h('span', { class: 'tag' }, 'COMPUTE'), h('strong', { class: 'verdict' }, spec.value)));
      const head = [
        icon(spec.holds ? 'checkmark-circle' : 'dismiss-circle', spec.holds ? 'is-pass' : 'is-fail'),
        h('code', { class: 'formula', title: spec.formula }, spec.formula),
        h('span', { class: 'tag' }, spec.logic),
        h('span', { class: `verdict ${spec.holds ? 'is-pass' : 'is-fail'}` }, spec.holds ? 'holds' : 'fails'),
      ];
      if (spec.holds || !spec.trace.steps.length) {
        return h('li', {}, h('div', { class: 'row' }, h('span', { class: 'chevron-gap' }), ...head));
      }
      const details = h(
        'details',
        { class: 'spec' },
        h('summary', { class: 'row' }, icon('chevron-right', 'chevron'), ...head),
        traceView(spec),
      );
      details.open = firstFailure;
      firstFailure = false;
      return h('li', {}, details);
    }),
  );
}

function traceView(spec) {
  const { trace } = spec;
  const specIndex = check.specs.indexOf(spec);
  const states = trace.steps.filter((step) => step.kind === 'state').length;
  const visits = [];
  for (let index = 0; index < trace.steps.length; index++) {
    const first = trace.steps[index];
    const paired = first.kind === 'input' && trace.steps[index + 1]?.kind === 'state';
    const stateOrInput = paired ? trace.steps[++index] : first;
    const visitIndex = index;
    const records = paired ? [stateOrInput, first] : [stateOrInput];
    const label = record => (record.kind === 'input' ? 'Input ' : 'State ') + record.id;
    const count = records.reduce((n, record) => n + record.assignments.length, 0);
    const contents = h('div', {class: 'visit-values', tabindex: '-1', id: `values-${specIndex}-${index}`, hidden: ''});
    const toggle = h('button', {type: 'button', class: 'visit-toggle', 'aria-expanded': 'false',
      'aria-label': 'Values for ' + label(stateOrInput), 'aria-controls': contents.id}, icon('chevron-right'));
    const row = h('button', {type: 'button', class: 'visit-select', 'data-spec': specIndex, 'data-step': visitIndex,
      onclick: event => {
        event.currentTarget.focus({preventScroll: true});
        showTrace(spec, visitIndex);
      }},
      h('span', {class: 'step-id'}, labelText(label(stateOrInput))),
      records.some(record => record.loop) ? h('span', {class: 'loop-mark'}, icon('arrow-sync'), 'loop starts') : null,
      h('span', {class: 'visit-count'}, count + (count === 1 ? ' value' : ' values')));
    toggle.onclick = () => expandVisit(row, contents.hidden);
    visits.push(h('li', {class: 'step' + (stateOrInput.kind === 'input' ? ' is-input' : '')}, toggle, row, contents));
  }
  return h('div', { class: 'trace' },
    h('div', { class: 'trace-title' },
      h('span', {}, labelText(trace.title ? '' : 'Counterexample', trace.title, ` · ${states} state${states === 1 ? '' : 's'}`),
        h('span', { class: 'trace-scope', hidden: '' }, labelText(' · Showing trace transitions only'))),
      h('button', { type: 'button', class: 'tool is-small export-trace', 'aria-label': 'Export counterexample',
        labelTitle: 'Export counterexample', 'aria-haspopup': 'menu',
        onclick: () => exportResult(spec, specIndex + 1).catch(reportWorkspaceError) }, icon('arrow-down-to-line'))),
    h('ol', { class: 'trace-steps' }, ...visits));

}

function expandVisit(row, open) {
  const toggle = row.previousElementSibling;
  const contents = row.nextElementSibling;
  toggle.setAttribute('aria-expanded', String(open));
  contents.hidden = !open;
  if (!open || contents.childElementCount) return;
  const steps = check.specs[Number(row.dataset.spec)].trace.steps;
  const index = Number(row.dataset.step);
  const record = steps[index];
  const input = record.kind === 'state' && steps[index - 1]?.kind === 'input' ? steps[index - 1] : null;
  const previousIndex = adjacentState(check.specs[Number(row.dataset.spec)], index, -1);
  const previous = steps[previousIndex];
  function section(title, glyph, fields, context = '') {
    return h('section', {class: 'visit-section', 'aria-label': title},
      h('h4', {}, icon(glyph), labelText(title), context ? h('span', {class: 'visit-context'}, labelText(context)) : null), fields);
  }
  const transition = record.kind === 'input' ? record : input;
  if (transition) {
    const context = previous && record.kind === 'state' ? previous.id + ' → ' + record.id : 'Input ' + transition.id;
    contents.append(section('Transition inputs', 'arrow-right', traceFields(transition.assignments, 'inputs'), context));
  }
  if (record.kind === 'state') {
    contents.append(section(previous ? 'State changes' : 'Initial state', 'braces-variable',
      traceFields(record.assignments, previous ? 'changes' : 'values'), record.id));
  }
}

function traceFields(assignments, mode = 'values') {
  if (!assignments.length) return h('p', {class: 'unchanged'},
    labelText(mode === 'inputs' ? 'No input changes reported' : 'No changes reported'));
  const root = new Map();
  for (const assignment of assignments) {
    const {name} = assignment;
    // Keep indexes and their expressions together when grouping instance paths.
    const parts = name.match(/(?:\[[^\]]*\]|[^.\[]+)+/g) ?? [name];
    let fields = root;
    for (const [i, part] of parts.entries()) {
      if (!fields.has(part)) fields.set(part, {children: new Map()});
      const field = fields.get(part);
      if (i === parts.length - 1) Object.assign(field, assignment);
      fields = field.children;
    }
  }
  function render(fields) {
    const list = h('div', {class: 'trace-fields'});
    for (const [part, field] of fields) {
      if (field.name !== undefined) list.append(h('dl', {class: 'trace-value', title: field.name},
        h('dt', {}, part), mode === 'changes' ? h('dd', {class: 'previous-value'}, field.previous ?? '—') : null, h('dd', {}, field.value)));
      if (field.children.size) list.append(h('details', {class: 'trace-instance', open: ''},
        h('summary', {}, icon('chevron-right'), h('span', {}, part)), render(field.children)));
    }
    return list;
  }
  const labels = h('div', {class: 'trace-column-labels'},
    h('span', {}, labelText(mode === 'inputs' ? 'Input' : 'Variable')),
    mode === 'changes' ? h('span', {}, labelText('Previous')) : null,
    h('span', {}, labelText(mode === 'changes' ? 'Current' : 'Value')));
  return h('div', {class: 'trace-table' + (mode === 'changes' ? ' shows-changes' : '')}, labels, render(root));
}

function renderOutput() {
  const output = $('output');
  output.replaceChildren();
  if (check.status !== 'done') {
    output.append(
      h(
        'span',
        { class: 'output-meta' },
        check.status === 'failed' ? check.message : labelText(check.status === 'running' ? 'Waiting for NuSMV…' : 'NuSMV output appears here after a check.'),
      ),
    );
    return;
  }
  for (const line of check.output.replace(/\s+$/, '').split(/\r?\n/)) {
    const tone = line.startsWith('***')
      ? 'is-banner'
      : /^-- (?:specification|invariant) .* is true\s*$/.test(line)
        ? 'is-pass'
        : /^-- (?:specification|invariant) .* is false\s*$/.test(line) || /\bline \d+:/.test(line)
          ? 'is-fail'
          : '';
    output.append(tone ? h('span', { class: tone }, line) : line, '\n');
  }
  output.append(h('span', { class: 'output-meta' }, labelText(check.incomplete ? '\n' : `\nExit code ${check.code}`, check.incomplete || '', ' · ' + formatSeconds(check.elapsed))));
}

const resultsPanel = $('results-panel');
const resultsToggle = $('toggle-results');
const shortcutPrefix = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
labelAttribute($('toggle-explorer'), 'title', 'Toggle project explorer (', shortcutPrefix + 'B', ')');
labelAttribute(resultsToggle, 'title', 'Toggle Properties and Output (', shortcutPrefix + 'Shift+J', ')');
function setResultsVisible(visible) {
  if (!visible && resultsPanel.contains(document.activeElement)) editor.focus();
  resultsPanel.hidden = $('split-results').hidden = !visible;
  resultsToggle.setAttribute('aria-expanded', String(visible));
  localStorage.setItem('workspace.resultsHidden', String(!visible));
}
setResultsVisible(localStorage.getItem('workspace.resultsHidden') !== 'true');

function selectTab(name) {
  for (const tab of ['properties', 'output']) {
    const selected = tab === name;
    $(`tab-${tab}`).setAttribute('aria-selected', String(selected));
    $(`tab-${tab}`).tabIndex = selected ? 0 : -1;
    $(`view-${tab}`).hidden = !selected;
  }
}

$('tab-properties').addEventListener('click', () => selectTab('properties'));
$('tab-output').addEventListener('click', () => selectTab('output'));
for (const tab of [$('tab-properties'), $('tab-output')]) {
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab.id === 'tab-properties' ? 'output' : 'properties';
    selectTab(next);
    $(`tab-${next}`).focus();
  });
}

// ---------------------------------------------------------------- Graph

// status: loading | ready | failed. `graph` is the last good result, kept on
// screen (dimmed) while a newer request is pending or after it fails.
let graphState = { status: 'loading', graph: null };
const graphRun = latest();
let displayed = null;
let browse = {};
let traceSelection = null;
const inspector = createStateInspector({ select: activateNode, overview: returnToOverview, icon, stepTrace: advanceTrace, traceFields });
const graphView = createGraphView($('graph-stage'), state => {
  browse = state;
  renderInspector();
  sourceLink.select(state.selected, state.captions?.get(state.selected?.id));
}, activateNode, (node, fields) => sourceLink.hover(node, fields), (key, menu) =>
  sourceLink.goToDeclaration(key, menu ? async () =>
    (await studio.contextMenu('graphField')) === 'declaration' : undefined).catch(reportWorkspaceError));
const sourceLink = createSourceLink(editor, graphView, languageService);

function renderInspector() {
  inspector(browse, traceSelection);
}

// Visits refer to a counterexample occurrence or to a graph state in this document.
function currentVisit() {
  if (traceSelection) return {spec: traceSelection.spec, step: traceSelection.index};
  const node = browse.selected;
  return node ? {id: node.id, label: node.label} : {};
}
function recordVisit() {
  const {history} = doc;
  const visit = currentVisit();
  const last = history.visits[history.index];
  if (last && visit.spec === last.spec && visit.step === last.step && visit.id === last.id && visit.label === last.label) return;
  history.visits.splice(history.index + 1, Infinity, visit);
  if (history.visits.length > 200) history.visits.shift();
  history.index = history.visits.length - 1;
  updateHistoryButtons();
}
function pruneHistory() {
  if (!doc) return;
  const {history} = doc;
  const valid = visit => visit.spec ? check.specs?.includes(visit.spec) :
    visit.id == null || graphState.graph?.nodes.some(node => node.id === visit.id && node.label === visit.label);
  const index = history.visits.slice(0, history.index + 1).filter(valid).length - 1;
  history.visits = history.visits.filter(valid);
  history.index = index;
  recordVisit();
  updateHistoryButtons();
}
function updateHistoryButtons() {
  const {visits, index} = doc.history;
  $('graph-back').disabled = index <= 0;
  $('graph-forward').disabled = index >= visits.length - 1;
}
function travelGraph(delta) {
  const {history} = doc;
  const visit = history.visits[history.index + delta];
  if (!visit) return;
  history.index += delta;
  if (visit.spec) showTrace(visit.spec, visit.step, false);
  else if (visit.id != null) {
    clearTraceSelection();
    displayGraph(graphState.graph, graphState.status === 'ready');
    graphView.select(visit.id);
    renderInspector();
    renderGraphChrome();
  } else returnToOverview(true, false);
  updateHistoryButtons();
  if (!document.activeElement.closest('.graph-panel')) document.querySelector('.graph-panel').focus({preventScroll: true});
}
$('graph-back').onclick = () => travelGraph(-1);
$('graph-forward').onclick = () => travelGraph(1);
const graphPanel = document.querySelector('.graph-panel');
graphPanel.addEventListener('focusin', event => {
  if (!graphPanel.contains(event.relatedTarget)) studio.graphFocus(true);
});
graphPanel.addEventListener('focusout', event => {
  if (!graphPanel.contains(event.relatedTarget)) studio.graphFocus(false);
});
graphPanel.addEventListener('keydown', event => {
  if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.altKey ||
      event.target.closest('input,textarea,[contenteditable=true]')) return;
  event.preventDefault();
  event.stopPropagation();
  travelGraph(event.shiftKey ? 1 : -1);
}, true);

function markTraceRow() {
  const list = $('view-properties');
  const former = list.querySelector('[aria-current="step"]');
  former?.removeAttribute('aria-current');
  const scope = list.querySelector('.trace-scope:not([hidden])');
  if (scope) scope.hidden = true;
  $('trace-nav').hidden = !traceSelection;
  if (!traceSelection) return;
  const { spec, index } = traceSelection;
  const occurrence = spec.trace.steps[index];
  setLabel($('trace-position'), (occurrence.kind === 'input' ? 'Input ' : 'State ') + occurrence.id);
  $('trace-prev').disabled = adjacentState(spec, index, -1) === null;
  $('trace-next').disabled = adjacentState(spec, index, 1) === null;
  const row = list.querySelector(`button[data-spec="${check.specs.indexOf(spec)}"][data-step="${index}"]`);
  if (row) {
    if (former !== row) {
      if (former) expandVisit(former, false);
      expandVisit(row, true);
    }
    row.setAttribute('aria-current', 'step');
    row.closest('details').open = true;
    if (traceSelection.walk.graph.kind === 'counterexample')
      row.closest('.trace').querySelector('.trace-scope').hidden = false;
  }
}

function clearTraceSelection() {
  if (!traceSelection) return;
  traceSelection = null;
  graphView.markTrace(null, null, null);
  markTraceRow();
}

function activateNode(id, direction) {
  if (traceSelection) {
    const { spec, index, walk } = traceSelection;
    for (const delta of direction ? [direction] : [1, -1]) {
      const visit = adjacentState(spec, index, delta);
      if (visit !== null && walk.nodeIds[visit] === id) {
        advanceTrace(delta);
        return;
      }
    }
    if (browse.selected?.id === id) return;
  }
  clearTraceSelection();
  graphView.select(id);
  renderInspector();
  recordVisit();
}

function displayGraph(graph, linkSource) {
  sourceLink.setGraph(linkSource ? graph : null);
  if (displayed === graph) return;
  displayed = graph;
  if (graph) graphView.render(graph);
  else graphView.clear();
}

function showTrace(spec, index, remember = true) {
  const candidate = graphState.version === check.version ? graphState.graph : null;
  const walk = traceSelection?.spec === spec && traceSelection.candidate === candidate
    ? traceSelection.walk : buildTraceWalk(spec.trace, candidate);
  const steps = spec.trace.steps;
  const step = steps[index];
  const previous = adjacentState(spec, index, -1);
  const from = walk.nodeIds[previous];
  const to = walk.nodeIds[index];
  const inputIndex = step.kind === 'input' ? index : index - 1;
  const input = steps[inputIndex]?.kind === 'input'
    ? { id: steps[inputIndex].id, values: walk.inputValues[inputIndex], truncated: to == null }
    : null;
  // Inputs paired with a state use that arrival for the inspector's neighbors.
  const visit = step.kind === 'input' && steps[index + 1]?.kind === 'state' ? index + 1 : index;
  traceSelection = { spec, index, walk, candidate, input,
    previous: adjacentState(spec, visit, -1), next: adjacentState(spec, visit, 1) };
  displayGraph(walk.graph, !isOutdated());
  if (to != null || from != null) {
    const visit = to == null ? previous : index;
    graphView.select(to ?? from, false, {
      showIncoming: adjacentState(spec, visit, -1) !== null,
      showOutgoing: adjacentState(spec, visit, 1) !== null,
    });
  }
  graphView.markTrace(walk, from, to, index);
  renderInspector();
  markTraceRow();
  renderGraphChrome();
  if (remember) recordVisit();
}

function adjacentState(spec, index, delta) {
  const steps = spec.trace.steps;
  for (let i = index + delta; i >= 0 && i < steps.length; i += delta)
    if (steps[i].kind === 'state') return i;
  return null;
}
function advanceTrace(delta, sourceRow) {
  const spec = sourceRow ? check.specs[Number(sourceRow.dataset.spec)] : traceSelection?.spec;
  if (!spec) return;
  const index = sourceRow ? Number(sourceRow.dataset.step) : traceSelection.index;
  const next = adjacentState(spec, index, delta);
  if (next === null) return;
  const focusedNode = document.activeElement.closest('.graph-node');
  showTrace(spec, next);
  if (focusedNode) $('graph-stage').querySelector('.graph-node[aria-pressed=true]')?.focus({preventScroll:true});
  else if (!sourceRow && document.activeElement === document.body) $('trace-nav').focus({preventScroll:true});
  const activeRow = $('view-properties').querySelector('[aria-current="step"]');
  if (sourceRow) activeRow?.focus({preventScroll:true});
  if (!resultsPanel.hidden) activeRow?.scrollIntoView({block:'nearest'});
}
for (const [id, delta] of [['trace-prev', -1], ['trace-next', 1]]) {
  $(id).onclick = () => {
    advanceTrace(delta);
    $('trace-nav').focus({preventScroll:true});
  };
}
function traceArrow(event) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const delta = {ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1}[event.key];
  if (!delta || event.target.closest('[role=separator], input, textarea')) return;
  const row = event.target.closest('.step')?.querySelector('button[data-step]');
  if (!row && !(traceSelection && event.target.closest('.graph-panel'))) return;
  event.preventDefault();
  event.stopPropagation();
  advanceTrace(delta, row);
}
document.addEventListener('keydown', traceArrow, true);

function returnToOverview(focus = false, remember = true) {
  clearTraceSelection();
  displayGraph(graphState.graph, graphState.status === 'ready');
  graphView.overview(focus);
  if (focus && !graphPanel.contains(document.activeElement)) graphPanel.focus({preventScroll: true});
  renderGraphChrome();
  if (remember) recordVisit();
}
let graphTimer = 0;

$('view-properties').addEventListener('keydown', event => {
  if (event.key === 'Escape' && traceSelection && event.target.closest('.step')) {
    event.preventDefault();
    returnToOverview();
  }
});

function setGraph(next) {
  const graphChanged = next.status === 'ready' && next.graph !== graphState.graph;
  graphState = next;
  if (traceSelection) {
    // Keep an older check attached to the model revision that produced it.
    if (next.status === 'ready' && next.version === check.version && next.graph !== traceSelection.candidate)
      showTrace(traceSelection.spec, traceSelection.index, false);
    else sourceLink.setGraph(isOutdated() ? null : displayed);
  } else displayGraph(next.graph, next.status === 'ready');
  if (graphChanged) pruneHistory();
  renderGraphChrome();
}

function scheduleGraph() {
  graphRun.drop();
  setGraph({ ...graphState, status: 'loading' });
  clearTimeout(graphTimer);
  graphTimer = setTimeout(requestGraph, EDIT_IDLE_MS);
}

async function requestGraph() {
  clearTimeout(graphTimer);
  graphTimer = 0;
  if (!doc) return;
  if (check.status === 'running') {
    setGraph({ ...graphState, status: 'paused' });
    return;
  }
  const isCurrent = graphRun.take();
  setGraph({ ...graphState, status: 'loading' });
  try {
    const model = editor.getModel();
    const version = model.getAlternativeVersionId();
    const graph = await studio.graph(model.getValue(), doc.id);
    if (!isCurrent()) return;
    setDiagnostics([]);
    setGraph({ status: 'ready', graph, version });
  } catch (error) {
    if (!isCurrent()) return;
    const message = messageOf(error);
    setDiagnostics(parseCheckOutput(message).errors);
    setGraph({ ...graphState, status: 'failed', message });
  }
}

function renderGraphChrome() {
  const graph = displayed;
  const status = traceSelection || graph?.kind === 'counterexample' ? 'ready' : graphState.status;
  const hasNodes = Boolean(graph?.nodes.length);
  $('export-graph').disabled = !hasNodes;
  const message = $('graph-message');
  const warning = $('graph-warning');
  const missing = engine.status === 'missing';
  const diagnostic = graphState.status === 'failed' ? firstLine(graphState.message) : '';
  warning.hidden = !diagnostic || (!hasNodes && (missing || !/\bline \d+:|syntax error/i.test(diagnostic)));
  $('graph-warning-text').textContent = warning.hidden ? '' : diagnostic;
  $('graph-spinner').hidden = status !== 'loading';

  message.replaceChildren();
  message.hidden = hasNodes || !warning.hidden;
  if (!message.hidden) {
    if (status === 'failed') {
      message.append(
        icon(missing ? 'engine' : 'error-circle'),
        h('strong', {}, labelText(missing ? 'NuSMV engine needed' : 'Graph unavailable')),
        h('p', {}, missing ? labelText('Install or choose NuSMV in Settings to draw the state graph.') : firstLine(graphState.message)),
      );
    } else if (status === 'paused') {
      message.append(h('p', {}, labelText('Preview paused during verification.')));
    } else if (status === 'loading') {
      message.append(h('span', { class: 'spinner', style: 'width:20px;height:20px;color:var(--accent)' }), h('p', {}, labelText('Building state graph…')));
    } else {
      message.append(icon('flowchart'), h('strong', {}, labelText('Graph unavailable')), h('p', {}, labelText(graph?.note || 'The model has no reachable states.')));
    }
  }

}

function firstLine(text = '') {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /\bline \d+:/.test(line)) ?? lines[0] ?? 'Unknown error';
}

$('zoom-in').addEventListener('click', () => graphView.zoomBy(1.25));
$('zoom-out').addEventListener('click', () => graphView.zoomBy(0.8));
$('zoom-fit').addEventListener('click', () => graphView.fit());
$('export-graph').addEventListener('click', () => exportResult().catch(reportWorkspaceError));

function graphPalette() {
  const root = document.documentElement, style = getComputedStyle(root);
  const color = name => style.getPropertyValue('--' + name).trim();
  const {background, glow} = root.dataset;
  return {
    paper: color('plot') || color('bg'), ink: color('text'), muted: color('text-muted'),
    fill: color('node-fill'), stroke: color('node-stroke'), edge: color('edge'),
    accent: color('accent-fill') || color('accent'), glow: glow === 'true',
    pattern: graphPattern(background, color(background === 'scanlines' ? 'node-stroke' : 'text')),
    initial: labelText('Initial').textContent,
  };
}

async function exportResult(spec, property) {
  const file = doc;
  const graph = displayed;
  const format = await studio.contextMenu(spec ? 'exportTrace' : 'exportGraph');
  if (!format || doc !== file || (spec ? !check.specs?.includes(spec) : graph !== displayed)) return;
  let data;
  if (spec) data = format === 'csv' ? traceCSV(spec) : traceJSON(spec);
  else {
    const overview = graphView.overviewGeometry();
    if (!overview) return;
    if (format === 'dot') data = graphDOT(overview);
    else {
      const image = graphSVG(overview, graphPalette());
      data = format === 'png' ? await graphPNG(image) : image.text;
    }
  }
  const name = await studio.exportFile(file.id, format, data, property);
  if (name) notify(labelText('Exported ', name), 'success');
}

// ---------------------------------------------------------------- Engine & updates

// status: loading | ready | missing
let engine = { status: 'loading' };
let engineUpdate = null;

function setEngine(next) {
  const wasMissing = engine.status === 'missing';
  engine = next;
  renderEngine();
  renderProperties();
  renderStatus();
  renderGraphChrome();
  if (wasMissing && engine.status === 'ready') requestGraph();
}

async function refreshEngine() {
  try {
    const info = await studio.engine();
    setEngine(info?.path ? { status: 'ready', version: info.version, path: info.path } : { status: 'missing' });
  } catch (error) {
    setEngine({ status: 'missing', message: messageOf(error) });
  }
}

function renderEngine() {
  const chip = $('engine-chip');
  const ready = engine.status === 'ready';
  chip.classList.toggle('is-missing', engine.status === 'missing');
  setLabel($('engine-chip-text'), ready ? `NuSMV ${engine.version || ''}`.trim() : engine.status === 'missing' ? 'No engine' : 'NuSMV…');

  $('engine-card').classList.toggle('is-missing', engine.status === 'missing');
  setLabel($('engine-version'), ready
    ? `NuSMV ${engine.version || '(unknown version)'}`
    : engine.status === 'missing'
      ? 'No NuSMV engine configured'
      : 'Looking for NuSMV…');
  $('engine-path').replaceChildren(ready ? engine.path : labelText(engine.status === 'missing' ? 'Install the official build or choose an existing executable.' : ''));
  $('engine-path').title = ready ? engine.path : '';

  const offerInstall = engine.status === 'missing' || engineUpdate?.available;
  $('engine-install').hidden = !offerInstall;
  setLabel($('engine-install-label'), engineUpdate?.available && engineUpdate.version ? `Install NuSMV ${engineUpdate.version}` : 'Install NuSMV');
}

function setNote(id, text, tone = '') {
  const note = $(id);
  note.replaceChildren(tone === 'error' ? text : labelText(text));
  note.className = `note ${tone ? `is-${tone}` : ''}`;
}

// Runs a settings action with its button busy and the rest of the section locked.
async function busy(buttonEl, noteId, action) {
  const section = buttonEl.closest('.setting-group');
  const controls = section ? [...section.querySelectorAll('button, input')] : [buttonEl];
  for (const control of controls) control.disabled = true;
  setIconBusy(buttonEl, true);
  try {
    await action();
  } catch (error) {
    setNote(noteId, messageOf(error), 'error');
  } finally {
    setIconBusy(buttonEl, false);
    for (const control of controls) control.disabled = false;
  }
}

async function chooseEngine() {
  await busy($('engine-choose'), 'engine-note', async () => {
    const info = await studio.chooseEngine();
    if (!info) return;
    engineUpdate = null;
    setEngine({ status: 'ready', version: info.version, path: info.path });
    setNote('engine-note', `Using NuSMV ${info.version}.`, 'good');
  });
}

async function checkEngineUpdate() {
  await busy($('engine-check'), 'engine-note', async () => {
    setNote('engine-note', 'Checking for a newer NuSMV…');
    engineUpdate = await studio.engineUpdate();
    renderEngine();
    setNote('engine-note', engineUpdate.details || (engineUpdate.available ? `NuSMV ${engineUpdate.version} is available.` : 'NuSMV is up to date.'), engineUpdate.available ? '' : 'good');
  });
}

async function installEngine() {
  openSettings();
  await busy($('engine-install'), 'engine-note', async () => {
    setNote('engine-note', 'Downloading and installing NuSMV…');
    const info = await studio.installEngine();
    engineUpdate = null;
    setEngine({ status: 'ready', version: info.version, path: info.path });
    setNote('engine-note', `NuSMV ${info.version} is installed.`, 'good');
  });
}

$('engine-choose').addEventListener('click', chooseEngine);
$('engine-check').addEventListener('click', checkEngineUpdate);
$('engine-install').addEventListener('click', installEngine);
function renderAppUpdate(state) {
  setIconBusy($('app-check'), state.phase === 'checking');
  setIconBusy($('app-download'), state.phase === 'downloading');
  $('update-download').checked = state.autoDownload;
  $('update-install').checked = state.autoInstall;
  $('app-check').disabled = ['checking','downloading','ready','installing'].includes(state.phase);
  $('app-download').hidden = state.phase !== 'available';
  $('app-install').hidden = state.phase !== 'ready';
  $('app-release').hidden = !['available','downloading','ready','error'].includes(state.phase);
  setNote('app-note', state.message, state.phase === 'error' ? 'error' : '');
}
const updateError = error => setNote('app-note', messageOf(error), 'error');
studio.onUpdateStatus(renderAppUpdate);
studio.updateStatus().then(renderAppUpdate).catch(updateError);
$('app-check').onclick = () => studio.appUpdate().catch(updateError);
$('app-download').onclick = () => studio.downloadAppUpdate().catch(updateError);
$('app-install').onclick = () => studio.installAppUpdate().catch(updateError);
$('app-release').onclick = () => studio.openRelease().catch(updateError);
setLabel($('app-version'), 'Studio ' + APP_VERSION);
for (const [id, pref] of [['update-download','autoDownload'], ['update-install','autoInstall']]) {
  $(id).onchange = async event => {
    try { await studio.updatePreferences({ [pref]: event.target.checked }); }
    catch (error) { renderAppUpdate(await studio.updateStatus()); updateError(error); }
  };
}

function openSettings() {
  const dialog = $('settings-dialog');
  if (!dialog.open) dialog.showModal();
}

$('settings-dialog').addEventListener('close', () => editor.focus());
$('settings-dialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});

// ---------------------------------------------------------------- Layout

function splitter(handle, { panel, property, key, axis, min, max, direction = -1, percentOf, neighbor }) {
  const root = document.documentElement;
  const horizontal = axis === 'x';
  const size = () => panel.getBoundingClientRect()[horizontal ? 'width' : 'height'];
  const position = event => horizontal ? event.clientX : event.clientY;
  const apply = requested => {
    const bounded = Math.round(Math.min(max(), Math.max(min(), requested)));
    root.style.setProperty(property, percentOf ? (100 * bounded / percentOf()) + '%' : bounded + 'px');
  };
  const persist = () => {
    try { localStorage.setItem(key, root.style.getPropertyValue(property).replace(/(?:px|%)$/, '')); } catch {}
  };
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved > 0) root.style.setProperty(property, saved + (percentOf ? '%' : 'px'));
  } catch {}

  let drag;
  handle.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    drag = { id: event.pointerId, start: position(event), size: size() };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    document.body.classList.add(horizontal ? 'is-resizing-col' : 'is-resizing-row');
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) apply(drag.size + direction * (position(event) - drag.start));
  });
  handle.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    handle.classList.remove('is-dragging');
    document.body.classList.remove(horizontal ? 'is-resizing-col' : 'is-resizing-row');
    persist();
  });
  handle.addEventListener('keydown', event => {
    const decrease = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const increase = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== decrease && event.key !== increase) return;
    event.preventDefault();
    apply(size() + (event.key === increase ? 24 : -24) * direction);
    persist();
  });

  // CSS handles viewport constraints. Resizing the window must never rewrite
  // the user's preferred size with a temporarily constrained measurement.
  const boundsObserver = new ResizeObserver(() => {
    if (!handle.getClientRects().length) return;
    handle.setAttribute('aria-valuemin', Math.round(Math.min(min(), max())));
    handle.setAttribute('aria-valuemax', Math.round(max()));
    handle.setAttribute('aria-valuenow', Math.round(size()));
    handle.setAttribute('aria-valuetext', Math.round(size()) + ' pixels');
  });
  boundsObserver.observe(panel);
  boundsObserver.observe(panel.parentElement);
  if (neighbor) boundsObserver.observe(neighbor);
}

const explorerPanel = $('explorer');
splitter($('split-explorer'), {
  panel: explorerPanel, property: '--preferred-explorer-width', key: 'nusmv-studio.explorer-width',
  axis: 'x', direction: 1,
  min: () => parseFloat(getComputedStyle(explorerPanel).minWidth),
  max: () => parseFloat(getComputedStyle(explorerPanel).maxWidth),
});
splitter($('split-side'), {
  panel: document.querySelector('.graph-panel'), property: '--side-width', key: 'nusmv-studio.side-width',
  axis: 'x', min: () => 260, max: () => $('workbench').clientWidth - 380,
});
splitter($('split-results'), {
  panel: document.querySelector('.results-panel'), property: '--results-height', key: 'nusmv-studio.results-height',
  axis: 'y', min: () => 110, max: () => $('workbench').clientHeight - 140,
});

const inspectorPanel = $('state-inspector');
splitter($('split-inspector'), {
  panel: inspectorPanel, property: '--inspector-height', key: 'nusmv-studio.inspector-height',
  axis: 'y', min: () => 64, max: () => inspectorPanel.parentElement.clientHeight - 152,
});
const inspectorWidth = () => inspectorPanel.clientWidth;
const columnMin = () => Math.min(68, (inspectorWidth() - 2) / 3);
for (const [column, other, direction] of [['incoming', 'values', 1], ['values', 'incoming', -1]]) {
  const neighbor = $('state-' + other).closest('section');
  splitter($('split-' + column), {
    panel: $('state-' + column).closest('section'), neighbor,
    property: '--' + column + '-share', key: 'nusmv-studio.' + column + '-share',
    axis: 'x', direction, percentOf: inspectorWidth, min: columnMin,
    max: () => inspectorWidth() - neighbor.getBoundingClientRect().width - columnMin() - 2,
  });
}

// ---------------------------------------------------------------- Commands

// Document commands run one at a time so a menu command that arrives while a
// dialog is open waits for it instead of interleaving.
let documentQueue = Promise.resolve();
function serial(task) {
  const run = documentQueue.then(task);
  documentQueue = run.catch(() => {});
  return run;
}

function reportWorkspaceError(error) { notify(messageOf(error)); }
function newFile(project, relative) {
  return serial(() => openDocument(() => studio.newDocument(project, relative)));
}
async function changeEntry(request) {
  const dirtyIds = [...documents.values()].filter(file => isDirty(file)).map(file => file.id);
  const blockEdits = request.action === 'trash';
  if (blockEdits) editor.updateOptions({readOnly: true});
  try {
    const result = await studio.changeEntry(request, dirtyIds);
    if (!result) return null;
    for (const change of result.changed) Object.assign(documents.get(change.id), change);
    if (result.closed.length) await removeTabs(result.closed, result.activeId);
    else if (result.changed.length) syncDirty({force: true});
    return {project: result.project, relative: result.relative};
  } finally {
    if (blockEdits) editor.updateOptions({readOnly: false});
  }
}
function editorCommand(action) {
  if (!doc || document.querySelector('dialog[open]') || document.activeElement.closest('#explorer, input:not(.inputarea)')) return;
  editor.focus();
  editor.trigger('menu', action, {});
}
const explorer = createExplorer({
  studio, icon, report: reportWorkspaceError, newFile,
  changeEntry: request => serial(() => changeEntry(request)),
  openFile: (project,relative) => serial(() => openDocument(() => studio.openProjectFile(project,relative))).catch(reportWorkspaceError)
});
const commands = {
  toggleExplorer: () => { if (!document.querySelector('dialog[open]')) $('toggle-explorer').click(); },
  toggleResults: () => { if (!document.querySelector('dialog[open]')) setResultsVisible(resultsPanel.hidden); },
  new: () => newFile(),
  createProject: () => serial(explorer.createProject),
  createWorkspace: () => serial(() => explorer.setWorkspace('create')),
  openWorkspace: () => serial(() => explorer.setWorkspace('open')),
  chooseWorkspace: () => serial(() => explorer.setWorkspace('choose')),
  addProject: () => serial(explorer.addProject),
  open: () => serial(() => openDocument(() => studio.open())),
  externalOpen: () => serial(() => openDocument(() => studio.externalDocument())),
  closeTab: () => serial(() => closeTab(doc)),
  save: () => serial(() => save(false)),
  saveAs: () => serial(() => save(true)),
  check: () => runCheck(),
  references: () => editorCommand('editor.action.referenceSearch.trigger'),
  renameSymbol: () => editorCommand('editor.action.rename'),
  format: () => editorCommand('editor.action.formatDocument'),
  settings: () => openSettings(),
  suggest: () => { editor.focus(); editor.trigger('menu', 'editor.action.triggerSuggest', {}); },
};

const vimEditing = connectVim(editor, {
  ...commands,
  writeQuit: () => serial(async () => {
    const file = doc;
    if (await save(false, file) && !isDirty(file)) await closeTab(file);
  }),
  cycle: offset => serial(() => {
    const files = [...documents.values()];
    return selectDocument(files[(files.indexOf(doc) + files.length + offset) % files.length]);
  }),
}, notify);

function dispatch(name) {
  const command = commands[name];
  if (!command) return;
  Promise.resolve()
    .then(command)
    .catch((error) => notify(messageOf(error)));
}

for (const element of document.querySelectorAll('[data-command]')) {
  element.addEventListener('click', () => dispatch(element.dataset.command));
}
$('run').addEventListener('click', () => (check.status === 'running' ? stopCheck() : dispatch('check')));

window.addEventListener('keydown', event => {
  if (!(event.ctrlKey && event.key === 'Tab') || documents.size < 2 || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  serial(() => {
    const files = [...documents.values()];
    const index = files.indexOf(doc) + (event.shiftKey ? -1 : 1);
    return selectDocument(files[(index + files.length) % files.length]);
  }).catch(reportWorkspaceError);
}, true);

// ---------------------------------------------------------------- Start

renderEngine();
studio.onCommand(dispatch);
serial(async () => {
  let active;
  try {
    const restored = await studio.restoreDocuments();
    for (const handle of restored.documents) registerDocument(handle);
    const recovered = restored.documents.filter(handle => handle.draft !== undefined).length;
    if (recovered) notify(labelText('Recovered ', String(recovered), recovered === 1 ? ' unsaved tab' : ' unsaved tabs'), 'success');
    for (const skipped of restored.unavailable) notify(labelText('Could not reopen ', skipped.path, ': ', skipped.message));
    active = documents.get(restored.activeId);
    let external;
    while ((external = await studio.externalDocument())) active = registerDocument(external);
  } catch (error) { reportWorkspaceError(error); }
  active ??= documents.values().next().value ?? registerDocument(await studio.newDocument());
  await selectDocument(active);
});
refreshEngine();

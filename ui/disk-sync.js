import { labelText, setLabel } from './labels.js';
import * as monaco from 'monaco-editor/editor/editor.api.js';

const $ = id => document.getElementById(id);
const warnings = { changed: 'File changed', missing: 'File deleted', unavailable: 'File unavailable' };
const textOf = file => (file.bom ? '\uFEFF' : '') + file.model.getValue();

// Compare snapshots. Do not attach either pane to the editor's live model,
// undo stack, diagnostics, or recovery journal.
function compareVersions(disk, edits) {
  const original = monaco.editor.createModel(disk, 'nusmv');
  const modified = monaco.editor.createModel(edits, 'nusmv');
  let diff, view;
  function dispose() {
    diff?.dispose();
    // Cancel any outstanding worker comparison before removing its inputs.
    view?.dispose();
    $('conflict-diff').replaceChildren();
    original.dispose();
    modified.dispose();
  }
  try {
    const lines = Math.max(original.getLineCount(), modified.getLineCount());
    $('conflict-diff').style.setProperty('--compare-height', Math.min(440, 20 * lines + 36) + 'px');
    diff = monaco.editor.createDiffEditor($('conflict-diff'), {
      automaticLayout: true, readOnly: true, originalEditable: false, domReadOnly: true,
      renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, enableSplitViewResizing: false,
      ignoreTrimWhitespace: false, renderOverviewRuler: false, renderMarginRevertIcon: false,
      minimap: {enabled: false}, contextmenu: false, scrollBeyondLastLine: false,
      lineNumbersMinChars: 3, fontSize: 13, lineHeight: 20, tabSize: 2, detectIndentation: false,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--code-font'),
      originalAriaLabel: $('conflict-compare').querySelector('span').textContent,
      modifiedAriaLabel: $('conflict-compare').querySelector('span + span').textContent,
    });
    view = diff.createViewModel({original, modified});
    diff.setModel(view);
    diff.revealFirstDiff();
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

// All renderer document commands (including watch notifications) are ordered
// with tab switches. Keystrokes can still occur while a disk read is pending.
export function connectDisk({studio, documents, current, editor, serial, isDirty, syncDirty, save, notify, messageOf}) {
  const pending = new Set();
  const warn = message => notify(labelText('Could not update recovery copy. ', message));
  studio.onDraftError(warn);

  function writeDraft(file) {
    clearTimeout(file.pendingCopy);
    file.pendingCopy = null;
    if (documents.get(file.id) !== file) return;
    const dirty = isDirty(file);
    if (!dirty && !file.hasCopy) return;
    file.hasCopy = dirty;
    studio.draft(file.id, dirty ? textOf(file) : null).then(() => {
      file.copyFailed = false;
    }, error => {
      if (!file.copyFailed) warn(messageOf(error));
      file.copyFailed = true;
    });
  }

  function observe(file, handle) {
    file.bom = handle.text.startsWith('\uFEFF');
    if (handle.draft !== undefined) {
      file.hasCopy = true;
      file.external = handle.external;
      file.bom = handle.draft.startsWith('\uFEFF');
      file.model.setValue(handle.draft);
    }
    file.model.onDidChangeContent(() => queueMicrotask(() => {
      if (!documents.has(file.id)) return;
      if (!isDirty(file)) writeDraft(file);
      // Throttle rather than restarting the timer on every keystroke.
      else file.pendingCopy ??= setTimeout(() => writeDraft(file), 300);
    }));
    file.model.onWillDispose(() => clearTimeout(file.pendingCopy));
  }

  function updateWarning(file) {
    const button = $('disk-warning');
    button.hidden = !file.external;
    if (file.external) setLabel($('disk-warning-label'), warnings[file.external]);
  }

  function saveFinished(file) {
    file.external = null;
    file.hasCopy = false;
    writeDraft(file);
    syncDirty({force: true});
  }

  function note(file, kind) {
    file.external = kind === 'same' ? null : kind;
    writeDraft(file);
    syncDirty({force: true});
  }

  async function reload(file, state) {
    const model = file.model;
    const version = model.getVersionId();
    if (!await studio.acceptDisk(file.id, state.revision)) {
      request(file.id);
      return false;
    }
    file.bom = state.text.startsWith('\uFEFF');
    file.savedText = state.text.replace(/^\uFEFF/, '');
    if (version === model.getVersionId()) {
      const view = current() === file ? editor.saveViewState() : null;
      // Keep an undo boundary so a manual reload is reversible.
      model.pushStackElement();
      model.pushEditOperations([], [{range: model.getFullModelRange(), text: file.savedText}], () => null);
      const eol = file.savedText.includes('\r\n') ? 1 : 0;
      if (model.getEOL() !== (eol ? '\r\n' : '\n')) model.pushEOL(eol);
      model.pushStackElement();
      file.savedVersion = model.getAlternativeVersionId();
      file.savedText = model.getValue();
      if (view) editor.restoreViewState(view);
      else {
        file.graph = {status: 'loading', graph: null};
        file.trace = null;
        file.nodeId = null;
        file.history = {visits: [{}], index: 0};
      }
    } else {
      // User kept typing while the accepted disk revision was rechecked.
      file.savedVersion = -1;
    }
    saveFinished(file);
    return !isDirty(file);
  }

  async function inspect(file, prompt = false) {
    if (!file?.path || !documents.has(file.id)) return false;
    const state = await studio.diskState(file.id);
    if (state.kind === 'same') {
      if (file.external) note(file, 'same');
      return prompt ? save(false, file) : true;
    }
    const clean = file.model.getAlternativeVersionId() === file.savedVersion;
    if (!prompt && state.kind === 'changed' && (clean || state.text === textOf(file))) return reload(file, state);
    note(file, state.kind);
    if (!prompt) return false;

    const dialog = $('conflict-dialog');
    setLabel($('conflict-title'), '', file.name, state.kind === 'missing' ? ' was deleted' :
      state.kind === 'changed' ? ' changed on disk' : ' could not be read');
    if (state.kind === 'unavailable') setLabel($('conflict-body'), '', state.message, ' Save your edits to a different file.');
    else setLabel($('conflict-body'), state.kind === 'missing' ?
      'Recreate the file here or save your edits to a different file.' :
      'Reload replaces your edits with the disk copy. Overwrite replaces the disk copy with your edits.');
    $('reload-file').hidden = state.kind !== 'changed';
    $('overwrite-file').hidden = state.kind === 'unavailable';
    setLabel($('overwrite-file'), state.kind === 'missing' ? 'Recreate' : 'Overwrite');
    dialog.returnValue = '';
    const compare = $('conflict-compare');
    compare.hidden = state.kind !== 'changed';
    dialog.showModal();
    let dispose;
    if (!compare.hidden) {
      try { dispose = compareVersions(state.text, textOf(file)); }
      catch (error) {
        compare.hidden = true;
        notify(labelText('Could not compare the two versions. ', messageOf(error)));
      }
    }
    await new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
    dispose?.();
    if (dialog.returnValue === 'reload') return reload(file, state);
    if (dialog.returnValue === 'copy') return save(true, file);
    if (dialog.returnValue === 'overwrite') return save(false, file, {revision: state.revision});
    return false;
  }

  function request(id) {
    if (pending.has(id)) return;
    pending.add(id);
    serial(() => {
      pending.delete(id);
      return inspect(documents.get(id));
    }).catch(error => notify(messageOf(error)));
  }
  studio.onDiskChange(request);
  window.addEventListener('focus', () => {
    for (const file of documents.values()) if (file.path) request(file.id);
  });
  window.addEventListener('blur', () => {
    for (const file of documents.values()) if (file.pendingCopy || file.copyFailed) writeDraft(file);
  });
  $('disk-warning').onclick = () => serial(() => inspect(current(), true)).catch(error => notify(messageOf(error)));
  return {observe, updateWarning, saveFinished, conflict: file => inspect(file, true), textOf};
}

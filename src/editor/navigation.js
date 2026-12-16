import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js';
import 'monaco-editor/editor/standalone/browser/referenceSearch/standaloneReferenceSearch.js';
import 'monaco-editor/editor/contrib/rename/browser/rename.js';
import 'monaco-editor/editor/contrib/format/browser/formatActions.js';
import './navigation.css';

export function registerNavigation(monaco, service, notify) {
  function range({ start, end }) {
    return new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1);
  }

  async function locate(model, position, token) {
    const link = await service.declaration(model, position, token);
    if (link) return [{
      uri: model.uri, originSelectionRange: range(link.origin),
      range: range(link.declaration), targetSelectionRange: range(link.name),
    }];
  }

  monaco.languages.registerDefinitionProvider('nusmv', { provideDefinition: locate });
  monaco.languages.registerDeclarationProvider('nusmv', { provideDeclaration: locate });
  monaco.languages.registerReferenceProvider('nusmv', {
    async provideReferences(model, position, context, token) {
      const result = await service.references(model, position, context.includeDeclaration, token);
      return result?.ranges?.map(location => ({ uri: model.uri, range: range(location) }));
    },
  });
  monaco.languages.registerDocumentHighlightProvider('nusmv', {
    async provideDocumentHighlights(model, position, token) {
      const result = await service.references(model, position, true, token);
      return result?.ranges?.map(location => ({ range: range(location) }));
    },
  });
  monaco.languages.registerRenameProvider('nusmv', {
    async resolveRenameLocation(model, position, token) {
      const result = await service.prepareRename(model, position, token);
      if (!result) return;
      if (!result.range) return { rejectReason: result.rejectReason ?? 'Cannot resolve this symbol.' };
      return { range: range(result.range), text: result.text };
    },
    async provideRenameEdits(model, position, newName, token) {
      const versionId = model.getVersionId();
      const result = await service.rename(model, position, newName, token);
      if (!result) return;
      if (!result.ranges) {
        const rejectReason = result.rejectReason ?? 'Cannot rename this symbol.';
        notify(rejectReason);
        return { edits: [], rejectReason };
      }
      return { edits: result.ranges.map(location => ({
        resource: model.uri, versionId, textEdit: { range: range(location), text: newName },
      })) };
    },
  });
  monaco.languages.registerDocumentFormattingEditProvider('nusmv', {
    async provideDocumentFormattingEdits(model, options, token) {
      const result = await service.format(model, options, token);
      if (result?.rejectReason || result?.error) notify(result.rejectReason ?? 'Cannot format this model.');
      return result?.text === undefined ? [] : [{ range: model.getFullModelRange(), text: result.text }];
    },
  });

  const { KeyMod, KeyCode } = monaco;
  monaco.editor.addKeybindingRules([
    { keybinding: KeyMod.Shift | KeyCode.F12, command: 'editor.action.referenceSearch.trigger',
      when: 'editorTextFocus && editorLangId == nusmv && !inReferenceSearchEditor' },
    { keybinding: KeyMod.Shift | KeyMod.Alt | KeyCode.KeyF, command: 'editor.action.formatDocument',
      when: 'editorTextFocus && editorLangId == nusmv && !editorReadonly' },
  ]);
}

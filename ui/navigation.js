import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js';

export function registerNavigation(monaco, service) {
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
}

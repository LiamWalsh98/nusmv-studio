import { CompletionItemKind as ProtocolKind } from 'vscode-languageserver-types';

const templates = [
  [
    'MODULE',
    'Module declaration',
    'MODULE ${1:name}(${2:parameter})\nVAR\n  ${3:flag} : boolean;\n$0',
  ],
  ['VAR', 'Variable declaration', 'VAR\n  ${1:flag} : ${2:boolean};$0'],
  [
    'DEFINE',
    'Define an expression',
    'DEFINE\n  ${1:name} := ${2:expression};$0',
  ],
  [
    'ASSIGN',
    'Initial and next assignments',
    'ASSIGN\n  init(${1:state}) := ${2:initial};\n  next(${1:state}) := ${3:expression};$0',
  ],
  [
    'case',
    'Case expression',
    'case\n  ${1:condition} : ${2:value};\n  TRUE : ${3:otherwise};\nesac$0',
  ],
  ['CTLSPEC', 'CTL reachability', 'CTLSPEC EF (${1:condition})$0'],
  ['LTLSPEC', 'LTL response', 'LTLSPEC G (${1:request} -> F ${2:response})$0'],
  ['INVARSPEC', 'Invariant property', 'INVARSPEC ${1:condition}$0'],
];

export function registerCompletions(monaco, languageService) {
  const { CompletionItemKind: Kind, CompletionItemInsertTextRule } =
    monaco.languages;
  const kinds = new Map(
    Object.entries(ProtocolKind).map(([name, value]) => [value, Kind[name]]),
  );
  return monaco.languages.registerCompletionItemProvider('nusmv', {
    triggerCharacters: ['.', '=', '(', ':', ' '],
    async provideCompletionItems(model, position, context, token) {
      const before = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1);
      if (token.isCancellationRequested) return;
      if (
        context.triggerCharacter === ' ' &&
        !/(?:[:=(,]|\b(?:SPEC|CTLSPEC|LTLSPEC|INVARSPEC|INIT|INVAR|TRANS|process|of|AG|AF|AX|EF|EX|EG|G|F|X))\s+$/.test(
          before,
        )
      )
        return;
      const word = model.getWordAtPosition(position);
      const range = new monaco.Range(
        position.lineNumber,
        word?.startColumn ?? position.column,
        position.lineNumber,
        word?.endColumn ?? position.column,
      );
      const version = model.getVersionId();
      const items = await languageService.complete(model, position, token);
      if (
        token.isCancellationRequested ||
        model.isDisposed() ||
        version !== model.getVersionId()
      )
        return;
      const suggestions = items.map((item) => ({
        label: item.label,
        detail: item.detail,
        documentation: item.documentation,
        insertText: item.textEdit?.newText ?? item.insertText ?? item.label,
        kind: kinds.get(item.kind) ?? Kind.Text,
        range,
        filterText: item.filterText,
        insertTextRules:
          item.insertTextFormat === 2
            ? CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
        sortText: (item.sortText ?? '2') + item.label,
      }));
      const keywords = new Set(
        items
          .filter((i) => i.kind === ProtocolKind.Keyword)
          .map((i) => i.label),
      );
      for (const [keyword, detail, insertText] of templates) {
        if (keywords.has(keyword))
          suggestions.push({
            label: keyword + ' …',
            detail,
            insertText,
            range,
            filterText: keyword,
            sortText: '3' + keyword,
            kind: Kind.Snippet,
            insertTextRules: CompletionItemInsertTextRule.InsertAsSnippet,
          });
      }
      return { suggestions };
    },
  });
}

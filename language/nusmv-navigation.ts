import { AstUtils, CstUtils, GrammarUtils, type AstNode, type LangiumParser, type LangiumDocument } from 'langium';
import type { Position, Range } from 'vscode-languageserver-types';
import { isVarBody, isDefineBody, isEnumType, isFormalParameter, type NuSmvModel, type VariablePath } from './generated/ast.js';
import { enumOf, resolveNamedReference, resolvePath } from './nusmv-types.js';

function declarationName(document: LangiumDocument, target?: AstNode) {
  if (target?.$cstNode && AstUtils.getDocument(target) === document)
    return GrammarUtils.findNodeForProperty(target.$cstNode, 'name');
}

// Engine fields are instance paths rooted in main, even when the editor cursor
// is in another module. Parse indices and member names with the editor grammar.
export function graphDeclarations(document: LangiumDocument, fields: string[], parser: LangiumParser) {
  const main = (document.parseResult.value as NuSmvModel).modules.find(mod => mod.name === 'main');
  const declarations = new Map<string, Range>();
  if (!main) return declarations;
  for (const field of fields) {
    const {value: path, lexerErrors, parserErrors} = parser.parse<VariablePath>(field, {rule: 'VariablePath'});
    if (lexerErrors.length || parserErrors.length) continue;
    const {symbol, type} = resolvePath(path, path.segments.length, main);
    if (!isVarBody(symbol) && !isDefineBody(symbol) && !isFormalParameter(symbol)) continue;
    const name = declarationName(document, symbol);
    if (name?.length) declarations.set(field, name.range);

    const domain = isDefineBody(symbol) ? enumOf(symbol.assignment) : type;
    if (isEnumType(domain)) {
      for (const member of domain.values) {
        const literal = declarationName(document, member);
        if (literal?.length) declarations.set(field + ' = ' + member.name, literal.range);
      }
    }
  }
  return declarations;
}

// Like the VS Code plugin, return the declaration's full extent for previews
// and the exact name range for the actual jump.
export function declarationAt(document: LangiumDocument, position: Position) {
  const source = CstUtils.findDeclarationNodeAtOffset(document.parseResult.value.$cstNode,
    document.textDocument.offsetAt(position), /[A-Za-z0-9_$#-]/);
  if (!source || source.hidden) return;
  const node = source.astNode;
  const property = GrammarUtils.findAssignment(source)?.feature;
  const ref = property === 'name' ? undefined : resolveNamedReference(node);
  const target = property === 'name' ? node : ref && ref.property === property ? ref.symbol : undefined;
  const name = declarationName(document, target);
  if (name?.length && target?.$cstNode) return {
    origin: source.range, declaration: target.$cstNode.range, name: name.range,
  };
}

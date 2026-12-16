import { AstUtils, CstUtils, GrammarUtils, type AstNode, type LangiumParser, type LangiumDocument, type LeafCstNode } from 'langium';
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

function binding(source: LeafCstNode) {
  const node = source.astNode;
  const property = GrammarUtils.findAssignment(source)?.feature;
  if (property === 'name') return node;
  const ref = resolveNamedReference(node);
  if (ref && ref.property === property) return ref.symbol;
}

export function symbolAt(document: LangiumDocument, position: Position) {
  const source = CstUtils.findDeclarationNodeAtOffset(document.parseResult.value.$cstNode,
    document.textDocument.offsetAt(position), /[A-Za-z0-9_$#"-]/);
  if (source?.tokenType.name !== 'ID') return;
  const target = binding(source);
  const name = declarationName(document, target);
  if (name?.length && target?.$cstNode) return { source, target, name };
}

export function* identifiers(document: LangiumDocument, spelling?: string) {
  const root = document.parseResult.value.$cstNode;
  if (!root) return;
  for (const leaf of CstUtils.flattenCst(root)) {
    if (leaf.tokenType.name === 'ID' && (!spelling || leaf.text === spelling)) yield { leaf, target: binding(leaf) };
  }
}

export function referencesAt(document: LangiumDocument, position: Position, includeDeclaration: boolean) {
  const symbol = symbolAt(document, position);
  const ranges: Range[] = [];
  if (symbol) {
    for (const { leaf, target } of identifiers(document, symbol.name.text)) {
      if (target === symbol.target && (includeDeclaration || leaf.offset !== symbol.name.offset)) ranges.push(leaf.range);
    }
  }
  return ranges;
}

// Return the declaration's full extent for previews and the exact name range for the jump.
export function declarationAt(document: LangiumDocument, position: Position) {
  const symbol = symbolAt(document, position);
  if (symbol) return {
    origin: symbol.source.range, declaration: symbol.target.$cstNode!.range, name: symbol.name.range,
  };
}

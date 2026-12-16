import { DocumentState, type AstNode, type LangiumDocument } from 'langium';
import type { Position } from 'vscode-languageserver-types';
import { isConstantSymbol, isDotSegment, isEnumValue, isModule } from './generated/ast.js';
import type { NuSMVServices } from './nusmv-module.js';
import { identifiers, symbolAt } from './nusmv-navigation.js';
import { collectDeclaredModules, collectModuleScope } from './nusmv-symbols.js';

// NuSMV also reserves these outside the editor grammar and uses two implicit process symbols.
const reserved = new Set([
  'abs', 'count', 'extend', 'resize', 'sizeof', 'swconst', 'typeof', 'uwconst',
  'BU', 'CONSTARRAY', 'FUN', 'READ', 'WRITE', 'running', '_process_selector_',
]);

function hasSyntaxErrors({ parseResult }: LangiumDocument) {
  return parseResult.lexerErrors.length || parseResult.parserErrors.length;
}

function isFileConstant(node: AstNode) {
  return isConstantSymbol(node) || isEnumValue(node);
}

function conflicts(target: AstNode, oldName: string, newName: string) {
  const modules = collectDeclaredModules(target);
  if (isModule(target))
    return modules.some(other => other !== target && (other.name === newName || other.name === oldName));

  for (const owner of modules) {
    const scope = collectModuleScope(owner);
    const local = scope.some(symbol => symbol === target);
    for (const symbol of scope) {
      if (symbol === target) continue;
      if (local && symbol.name === oldName) return true;
      if (symbol.name === newName && (local || isFileConstant(target) || isFileConstant(symbol))) return true;
    }
    if (target.$type.endsWith('Specification')
        && owner.elements.some(item => item !== target && 'name' in item && item.name === newName)) return true;
  }
  return false;
}

function prepare(document: LangiumDocument, position: Position) {
  if (hasSyntaxErrors(document)) return { rejectReason: 'Cannot rename safely. Check for incomplete or unsupported syntax.' };
  const symbol = symbolAt(document, position);
  if (!symbol) return { rejectReason: 'Place the cursor on a declared NuSMV symbol or one of its uses.' };
  if (isModule(symbol.target) && symbol.name.text === 'main')
    return { rejectReason: 'NuSMV requires the entry module to be named main.' };
  return { symbol };
}

export function prepareRename(document: LangiumDocument, position: Position) {
  const { symbol, rejectReason } = prepare(document, position);
  return symbol ? { range: symbol.source.range, text: symbol.source.text } : { rejectReason };
}

export async function renameSymbol(document: LangiumDocument, position: Position, newName: string, services: NuSMVServices) {
  const { symbol, rejectReason } = prepare(document, position);
  if (!symbol) return { rejectReason };
  const { target, name } = symbol;
  const { tokens } = services.parser.Lexer.tokenize(newName);
  if (tokens.length !== 1 || tokens[0].tokenType.name !== 'ID' || tokens[0].image !== newName
      || reserved.has(newName) || (isModule(target) && newName === 'main'))
    return { rejectReason: 'Enter a NuSMV identifier that is not a reserved word.' };
  if (newName === name.text) return { ranges: [] };
  if (conflicts(target, name.text, newName)) return { rejectReason: `'${newName}' would conflict with another declaration.` };

  const source = document.textDocument.getText();
  const before = [...identifiers(document)];
  const ranges = [];
  let text = '', offset = 0;
  for (const { leaf, target: binding } of before) {
    if (!binding && isDotSegment(leaf.astNode) && (leaf.text === name.text || leaf.text === newName))
      return { rejectReason: `Cannot determine which declaration '.${leaf.text}' refers to.` };
    if (binding !== target) continue;
    ranges.push(leaf.range);
    text += source.slice(offset, leaf.offset) + newName;
    offset = leaf.end;
  }

  // Compare the declaration paths of every identifier, including previously
  // unresolved references. Keep the proposed revision out of the live workspace.
  const candidate = services.shared.workspace.LangiumDocumentFactory.fromString(text + source.slice(offset), document.uri);
  if (hasSyntaxErrors(candidate)) return { rejectReason: 'That name would change the syntax of the model.' };
  candidate.localSymbols = await services.references.ScopeComputation.collectLocalSymbols(candidate);
  candidate.state = DocumentState.ComputedScopes;
  const path = (node?: AstNode) => node && services.workspace.AstNodeLocator.getAstNodePath(node);
  const after = [...identifiers(candidate)];
  if (after.length !== before.length || before.some(({ target }, i) => path(target) !== path(after[i].target)))
    return { rejectReason: `'${newName}' would change the meaning of another reference.` };
  return { ranges };
}

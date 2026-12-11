// Adapted from the NuSMV VS Code extension's grammar and scope completion provider.
import {
  AstUtils,
  CstUtils,
  type AstNode,
  type LeafCstNode,
  type LangiumDocument,
  type ReferenceInfo,
} from 'langium';
import { DefaultCompletionProvider } from 'langium/lsp';
import {
  CompletionItemKind as Kind,
  CompletionList,
  type CompletionParams,
  type CompletionItem,
} from 'vscode-languageserver';
import {
  isBinaryExpression,
  isConstantSymbol,
  isDefineBody,
  isDotSegment,
  isEnumType,
  isEnumValue,
  isCaseBranch, isSetExpression, isGroupedExpression, isNextCallExpression,
  isAssignConstraint, isFrozenVariableDeclaration, isIVariableDeclaration,
  isFormalParameter,
  isInitBody,
  isModule,
  isNextBody,
  isReferenceExpression,
  isVarBody,
  isVarBodyAssign,
  isVariablePath,
  type Module,
} from './generated/ast.js';
import {
  collectDeclaredModules,
  collectVisibleModuleSymbols,
  findContainingModule,
  type NuSMVSymbol,
} from './nusmv-symbols.js';
import { enumOf, expectedEnum, resolvePath } from './nusmv-types.js';

function describe(symbol: NuSMVSymbol): CompletionItem {
  const kind = isModule(symbol)
    ? Kind.Module
    : isDefineBody(symbol)
      ? Kind.Function
      : isConstantSymbol(symbol)
        ? Kind.Constant
        : isEnumValue(symbol)
          ? Kind.EnumMember
          : Kind.Variable;
  const detail = isModule(symbol)
    ? `MODULE ${symbol.name}(${symbol.params.map((p) => p.name).join(', ')})`
    : isVarBody(symbol)
      ? (symbol.type?.$cstNode?.text ?? 'Variable')
      : isFormalParameter(symbol)
        ? 'Module parameter'
        : isDefineBody(symbol)
          ? 'DEFINE'
          : isEnumValue(symbol)
            ? 'Enum value'
            : 'CONSTANTS';
  return {
    label: symbol.name,
    kind,
    detail,
    sortText: '1',
    documentation: symbol.$cstNode?.text.slice(0, 300),
  };
}

type AssignmentTarget = 'initial' | 'next' | 'direct';

function assignmentTarget(node: AstNode | undefined): AssignmentTarget | undefined {
  if (isInitBody(node)) return 'initial';
  if (isNextBody(node)) return 'next';
  if (isVarBodyAssign(node) || isAssignConstraint(node)) return 'direct';
}

function visibleItems(owner: Module, target?: AssignmentTarget) {
  return collectVisibleModuleSymbols(owner).filter(symbol => {
    if (!target || isFormalParameter(symbol)) return true;
    if (!isVarBody(symbol) || isIVariableDeclaration(symbol.$container)) return false;
    return target === 'initial' || !isFrozenVariableDeclaration(symbol.$container);
  }).map(describe);
}

function enumAtCursor(leaf: LeafCstNode, typed: AstNode | undefined, unparsed: string) {
  const node = leaf.astNode;
  if (isVariablePath(typed) && isReferenceExpression(typed.$container)) {
    const type = expectedEnum(typed.$container);
    if (type) return type;
  }
  // Langium can drop an unfinished comparison from the CST until its RHS
  // parses. The last parsed expression still identifies the enum domain.
  if (/^\s*(?:!?=|in\b)\s*(?:\(\s*)*(?:\{\s*(?:[\w$#-]+\s*,\s*)*)?$/.test(unparsed)) {
    const operand = isGroupedExpression(node) || isNextCallExpression(node)
      ? node : AstUtils.getContainerOfType(node, isReferenceExpression);
    return enumOf(operand);
  }
  if (unparsed.trim()) return;
  if (isBinaryExpression(node) && ['=', '!=', 'in'].includes(leaf.text)) return enumOf(node.left);
  if ((isInitBody(node) || isNextBody(node) || isVarBodyAssign(node)) && leaf.text === ':=')
    return node.var && resolvePath(node.var).type;
  if (isCaseBranch(node) && leaf.text === ':') return expectedEnum(node.$container);
  if (isSetExpression(node) || isGroupedExpression(node) || isNextCallExpression(node))
    return expectedEnum(node);
}

export class NuSMVCompletionProvider extends DefaultCompletionProvider {
  protected override getReferenceCandidates(
    refInfo: ReferenceInfo,
    context: Parameters<DefaultCompletionProvider['getReferenceCandidates']>[1],
  ) {
    const candidates = super.getReferenceCandidates(refInfo, context);
    return this.astReflection.getReferenceType(refInfo) === 'Module'
      ? candidates.filter((candidate) => candidate.type === 'Module')
      : candidates;
  }

  override async getCompletion(
    document: LangiumDocument,
    params: CompletionParams,
  ) {
    const doc = document.textDocument;
    const offset = doc.offsetAt(params.position);
    const prefix = doc.getText().slice(0, offset);
    const word = /[A-Za-z_][A-Za-z0-9_$#-]*$/.exec(prefix)?.[0] ?? '';
    const start = offset - word.length;
    const before = prefix.slice(0, start);
    const root = document.parseResult.value;
    const cst = root.$cstNode;
    const cursorLeaf = cst && offset > 0 ? CstUtils.findLeafNodeAtOffset(cst, offset - 1) : undefined;
    if (cursorLeaf?.tokenType.name === 'SL_COMMENT') return CompletionList.create([], false);
    let leaf = cst && start > 0 ? CstUtils.findLeafNodeBeforeOffset(cst, start - 1) : undefined;
    while (cst && leaf?.hidden)
      leaf = leaf.offset ? CstUtils.findLeafNodeBeforeOffset(cst, leaf.offset - 1) : undefined;
    const node = leaf?.astNode;
    const module = node && findContainingModule(node);
    const unparsed = leaf ? before.slice(leaf.end).replace(/--[^\r\n]*/g, '') : '';
    if (leaf?.text === '.' && !unparsed.trim() && isDotSegment(node)) {
      const path = node.$container;
      const owner = resolvePath(path, path.segments.indexOf(node)).owner;
      const target = path.$containerProperty === 'var' ? assignmentTarget(path.$container) : undefined;
      return CompletionList.create(owner ? visibleItems(owner, target) : [], false);
    }

    // Ask for grammar features at the start of the token. Monaco filters them as the user types.
    const position = doc.positionAt(start);
    const grammar = await super.getCompletion(document, {
      ...params,
      position,
    });
    const items = new Map<string, CompletionItem>();
    for (const item of grammar?.items ?? [])
      items.set(item.label, {
        ...item,
        sortText: item.kind === Kind.Keyword ? '2' : '1',
      });
    const labels = new Set(items.keys());
    if (module && node) {
      const expression = labels.has('TRUE');
      const typeContext = labels.has('boolean') || leaf?.text === 'ISA' || leaf?.text === 'process';
      // 'self' is also a path head in array bounds, indices and assignment targets.
      if (expression || (labels.has('self') && !typeContext)) {
        const target = !expression && labels.has('init') ? 'direct' :
          !expression && leaf?.text === '(' ? assignmentTarget(node) : undefined;
        for (const item of visibleItems(module, target)) items.set(item.label, item);
      }
      if (expression && leaf) {
        const type = enumAtCursor(leaf, word ? cursorLeaf?.astNode : undefined, unparsed);
        if (isEnumType(type)) {
          for (const value of type.values) items.set(value.name, { ...describe(value), sortText: '0' });
        }
      }
      if (typeContext) {
        for (const candidate of collectDeclaredModules(root)) {
          items.set(candidate.name, describe(candidate));
          if (candidate.params.length && leaf?.text !== 'ISA') {
            const args = candidate.params.map(
              (p, index) =>
                '$' +
                '{' +
                (index + 1) +
                ':' +
                p.name.replace(/[$}\\]/g, '\\$&') +
                '}',
            );
            const label = candidate.name + '(…)';
            items.set(label, {
              label,
              filterText: candidate.name,
              kind: Kind.Snippet,
              detail: describe(candidate).detail,
              insertText: candidate.name + '(' + args.join(', ') + ')$0',
              insertTextFormat: 2,
              sortText: '3',
            });
          }
        }
      }
    }
    return CompletionList.create([...items.values()], false);
  }
}

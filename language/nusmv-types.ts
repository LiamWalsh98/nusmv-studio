import { AstUtils, type AstNode } from 'langium';
import {
  isArrayType, isBinaryExpression, isCaseBranch, isDotSegment, isEnumType,
  isGroupedExpression, isInitBody, isIsaDeclaration, isNextBody, isNextCallExpression,
  isReferenceExpression, isSetExpression, isVarBodyAssign, isVariablePath,
  isAsyncProcessType, isDefineBody, isEnumValue, isConstantSymbol, isNuSmvModel,
  isSyncProcessType, isFormalParameter,
  isVarBody,
  type EnumType,
  type Expression,
  type FormalParameter,
  type Module,
  type Type,
  type VariablePath,
} from './generated/ast.js';
import {
  collectDeclaredModules, collectModuleSymbols, collectVisibleModuleSymbols,
  findContainingModule,
  type NuSMVSymbol,
} from './nusmv-symbols.js';

function moduleFromType(type: Type | undefined) {
  return isAsyncProcessType(type) || isSyncProcessType(type)
    ? type.module?.ref
    : undefined;
}

// Modules belong to an immutable parse revision. Old indexes can be collected
// as soon as the worker drops that revision, including when a tab closes.
const memberIndexes = new WeakMap<Module, Map<string, NuSMVSymbol>>();
function member(owner: Module, name: string) {
  let index = memberIndexes.get(owner);
  if (!index) {
    index = new Map(collectVisibleModuleSymbols(owner).map(symbol => [symbol.name, symbol]));
    memberIndexes.set(owner, index);
  }
  return index.get(name);
}

const instanceArguments = new WeakMap<Module, Expression[][]>();
function argumentsOf(declaration: Module) {
  if (!instanceArguments.has(declaration)) {
    const model = declaration.$container;
    for (const module of model.modules) instanceArguments.set(module, []);
    for (const instance of AstUtils.streamAllContents(model)) {
      if (!isSyncProcessType(instance) && !isAsyncProcessType(instance)) continue;
      const target = instance.module?.ref;
      if (target) instanceArguments.get(target)?.push(instance.params);
    }
  }
  return instanceArguments.get(declaration)!;
}

// A parameter can stand for different modules in different instances. Only a
// unanimous target is safe for navigation and edits in the shared module body.
const parameterModules = new WeakMap<FormalParameter, Module | undefined>();
function parameterModule(parameter: FormalParameter): Module | undefined {
  if (parameterModules.has(parameter)) return parameterModules.get(parameter);
  parameterModules.set(parameter, undefined);
  const declaration = parameter.$container;
  const index = declaration.params.indexOf(parameter);
  let owner: Module | undefined;
  for (const args of argumentsOf(declaration)) {
    let argument: AstNode | undefined = args[index];
    while (isGroupedExpression(argument)) argument = argument.expression;
    if (!isReferenceExpression(argument) || !argument.path) return;
    const candidate = resolvePath(argument.path).owner;
    if (!candidate || (owner && owner !== candidate)) return;
    owner = candidate;
  }
  parameterModules.set(parameter, owner);
  return owner;
}

export function resolvePath(
  path: VariablePath,
  segmentCount = path.segments.length,
  owner = findContainingModule(path),
) {
  let symbol: NuSMVSymbol | undefined;
  let type: Type | undefined;
  function select(name: string) {
    symbol = owner && member(owner, name);
    type = isVarBody(symbol) ? symbol.type : undefined;
    owner = isFormalParameter(symbol) ? parameterModule(symbol) : moduleFromType(type);
  }
  if (path.head !== 'self') select(path.head);
  for (const segment of path.segments.slice(0, segmentCount)) {
    if (segment.$type === 'DotSegment') select(segment.symbol);
    else {
      type =
        segment.$type === 'IndexSegment' && isArrayType(type)
          ? type.type
          : undefined;
      owner = moduleFromType(type);
    }
  }
  return { owner, type, symbol };
}

// Follow aliases by declaration identity. Different modules may reuse the same name.
export function enumOf(expression: AstNode | undefined, seen = new Set<AstNode>()): EnumType | undefined {
  while (isGroupedExpression(expression) || isNextCallExpression(expression)) expression = expression.expression;
  if (!isReferenceExpression(expression) || !expression.path) return;
  const { type, symbol } = resolvePath(expression.path);
  if (isEnumType(type)) return type;
  if (isDefineBody(symbol) && !seen.has(symbol)) {
    seen.add(symbol);
    return enumOf(symbol.assignment, seen);
  }
}

export function expectedEnum(value: AstNode) {
  while (value.$container) {
    const parent = value.$container;
    if (isGroupedExpression(parent) || isNextCallExpression(parent) || isSetExpression(parent)) {
      value = parent;
      continue;
    }
    if (isCaseBranch(parent) && parent.value === value) {
      value = parent.$container;
      continue;
    }
    let type;
    if (isBinaryExpression(parent) && ['=', '!=', 'in'].includes(parent.operator)) {
      type = enumOf(parent.left === value ? parent.right : parent.left);
    } else if (isInitBody(parent) || isNextBody(parent) || isVarBodyAssign(parent)) {
      type = parent.var && resolvePath(parent.var).type;
    }
    return isEnumType(type) ? type : undefined;
  }
}

function contextualEnum(path: VariablePath) {
  if (!path.segments.length && isReferenceExpression(path.$container))
    return expectedEnum(path.$container)?.values.find(member => member.name === path.head);
}

// Symbolic constants are also visible to other modules in the same model.
const fileConstants = new WeakMap<AstNode, Map<string, NuSMVSymbol>>();
function fileConstant(path: VariablePath) {
  if (path.segments.length) return;
  const root = findContainingModule(path)?.$container;
  if (!isNuSmvModel(root)) return;
  let index = fileConstants.get(root);
  if (!index) {
    index = new Map();
    for (const module of root.modules) {
      for (const symbol of collectModuleSymbols(module)) {
        if ((isEnumValue(symbol) || isConstantSymbol(symbol)) && !index.has(symbol.name)) index.set(symbol.name, symbol);
      }
    }
    fileConstants.set(root, index);
  }
  return index.get(path.head);
}

// The token painter and both navigation commands use the same symbol lookup.
export function resolveNamedReference(node: AstNode) {
  if (isVariablePath(node) && node.head !== 'self') {
    return { property: 'head', symbol: resolvePath(node, 0).symbol ?? contextualEnum(node) ?? fileConstant(node) };
  }
  if (isDotSegment(node)) {
    const path = node.$container;
    return { property: 'symbol', symbol: resolvePath(path, path.segments.indexOf(node) + 1).symbol };
  }
  if (isAsyncProcessType(node) || isSyncProcessType(node)) {
    return { property: 'module', symbol: node.module?.ref };
  }
  if (isIsaDeclaration(node)) {
    return { property: 'id', symbol: collectDeclaredModules(node).find(module => module.name === node.id) };
  }
}

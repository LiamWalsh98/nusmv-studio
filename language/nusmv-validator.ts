import type { AstNode, ValidationAcceptor, ValidationChecks } from 'langium';
import type { LangiumServices } from 'langium/lsp';
import {
  isAsyncProcessType, isCaseExpression, isConstantSymbol, isDefineBody, isEnumType,
  isEnumValue, isFormalParameter, isGroupedExpression, isNextCallExpression,
  isReferenceExpression, isSetExpression, isSyncProcessType, type BinaryExpression,
  type NuSMVAstType, type UnaryExpression, type VariablePath,
} from './generated/ast.js';
import { compatible, declaredType, describe, infer } from './nusmv-expression-types.js';
import { resolveNamedReference, resolvePath } from './nusmv-types.js';

function checkPath(path: VariablePath, accept: ValidationAcceptor) {
  if (path.head !== 'self' && path.head !== 'running' && !resolveNamedReference(path)?.symbol) {
    accept('error', `Unknown symbol '${path.head}'.`, { node: path, property: 'head' });
    return;
  }
  for (const [index, segment] of path.segments.entries()) {
    if (segment.$type !== 'DotSegment') continue;
    const parent = resolvePath(path, index);
    // Formal arguments and aliases can denote different modules at each instance.
    // An unresolved module type already has a diagnostic on its declaration.
    if (!parent.owner && (isFormalParameter(parent.symbol) || isDefineBody(parent.symbol)
      || isAsyncProcessType(parent.type) || isSyncProcessType(parent.type))) return;
    if (parent.owner && segment.symbol === 'running' && index === path.segments.length - 1) return;
    if (!resolveNamedReference(segment)?.symbol) {
      accept('error', `Unknown member '${segment.symbol}'.`, { node: segment, property: 'symbol' });
      return;
    }
  }
}

function requireBoolean(node: AstNode, label: string, accept: ValidationAcceptor) {
  const { type } = infer(node);
  if (type !== 'unknown' && type !== 'boolean')
    accept('error', `${label} must be boolean, found ${describe(type)}.`, { node });
}

function checkOperator(node: BinaryExpression | UnaryExpression, accept: ValidationAcceptor) {
  const { error } = infer(node);
  if (error) accept('error', error, { node, property: 'operator' });
}

function checkAssignment(path: VariablePath, expression: AstNode, label: string, accept: ValidationAcceptor) {
  const { type } = resolvePath(path);
  if (!type) return;
  const target = declaredType(type);
  function checkValue(value: AstNode): void {
    if (isGroupedExpression(value) || isNextCallExpression(value)) return checkValue(value.expression);
    if (isCaseExpression(value)) {
      for (const branch of value.branches) checkValue(branch.value);
      return;
    }
    if (isSetExpression(value)) {
      for (const item of value.elements) checkValue(item);
      return;
    }
    const actual = infer(value).type;
    if (!compatible(target, actual)) {
      accept('error', `Invalid ${label}: cannot assign ${describe(actual)} to ${target}.`, { node: value });
      return;
    }
    if (isEnumType(type) && isReferenceExpression(value)) {
      const source = resolvePath(value.path).type;
      const members = type.values.map(member => member.name);
      if (isEnumType(source) && !source.values.some(member => members.includes(member.name))) {
        accept('error', `Invalid ${label}: the two enums have no values in common.`, { node: value });
      } else if (!value.path.segments.length) {
        const symbol = resolveNamedReference(value.path)?.symbol;
        if ((isEnumValue(symbol) || isConstantSymbol(symbol)) && !members.includes(symbol.name))
          accept('error', `'${symbol.name}' is outside the declared enum { ${members.join(', ')} }.`, { node: value });
      }
    }
  }
  checkValue(expression);
}

export function registerValidationChecks(services: LangiumServices) {
  const constraint = (node: { expression: AstNode }, accept: ValidationAcceptor) =>
    requireBoolean(node.expression, 'Constraint expression', accept);
  const specification = (node: { expression: AstNode }, accept: ValidationAcceptor) =>
    requireBoolean(node.expression, 'Specification expression', accept);
  const checks: ValidationChecks<NuSMVAstType> = {
    VariablePath: checkPath,
    IsaDeclaration: (node, accept) => {
      if (!resolveNamedReference(node)?.symbol)
        accept('error', `Unknown module '${node.id}'.`, { node, property: 'id' });
    },
    BinaryExpression: checkOperator,
    UnaryExpression: checkOperator,
    CaseBranch: (node, accept) => requireBoolean(node.condition, 'Case condition', accept),
    InitBody: (node, accept) => checkAssignment(node.var, node.initial, 'initial assignment', accept),
    NextBody: (node, accept) => checkAssignment(node.var, node.next, 'next assignment', accept),
    VarBodyAssign: (node, accept) => checkAssignment(node.var, node.assignment, 'assignment', accept),
    InitConstraint: constraint, InvarConstraint: constraint, TransConstraint: constraint,
    FairnessExpression: constraint, JusticeExpression: constraint,
    CompassionExpression: (node, accept) => {
      requireBoolean(node.first, 'Constraint expression', accept);
      requireBoolean(node.second, 'Constraint expression', accept);
    },
    CtlSpecification: specification, InvarSpecification: specification,
    LtlSpecification: specification, PslSpecification: specification,
  };
  services.validation.ValidationRegistry.register(checks);
}

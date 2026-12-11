import type { AstNode } from 'langium';
import {
  isBinaryExpression, isCaseExpression, isConstantSymbol, isDefineBody, isEnumValue,
  isFunctionCallExpression, isGroupedExpression, isIntervalLiteral, isLiteralExpression,
  isNextCallExpression, isReferenceExpression, isSetExpression, isUnaryExpression,
  isUntilCtlExpression, isWordLiteral, type Type, type VariablePath,
} from './generated/ast.js';
import { resolveNamedReference, resolvePath } from './nusmv-types.js';

type Scalar = 'boolean' | 'integer' | 'word' | 'enum' | 'array' | 'module' | 'unknown';
type ValueType = Scalar | { element: Scalar };
type Inference = { type: ValueType; error?: string };

export function describe(type: ValueType): string {
  return typeof type === 'string' ? type : `set of ${type.element}`;
}
function element(type: ValueType): Scalar {
  return typeof type === 'string' ? type : type.element;
}
export function compatible(a: ValueType, b: ValueType): boolean {
  const left = element(a), right = element(b);
  return left === 'unknown' || right === 'unknown' || left === right;
}

export function declaredType(type?: Type): Scalar {
  switch (type?.$type) {
    case 'BooleanType': return 'boolean';
    case 'IntervalType': return 'integer';
    case 'WordType': case 'SignedWordType': case 'UnsignedWordType': return 'word';
    case 'EnumType': return 'enum';
    case 'ArrayType': return 'array';
    case 'AsyncProcessType': case 'SyncProcessType': return 'module';
    default: return 'unknown';
  }
}

function referenceType(path: VariablePath): ValueType {
  const { type, symbol } = resolvePath(path);
  if (type) return declaredType(type);
  if (!path.segments.length && path.head === 'self') return 'module';
  const last = path.segments.at(-1);
  const name = last?.$type === 'DotSegment' ? last.symbol : path.head;
  if (!symbol && name === 'running') return 'boolean';
  if (last?.$type === 'SliceSegment') return 'word';
  if (last && last.$type !== 'DotSegment') return 'unknown';
  const target = symbol ?? (!last ? resolveNamedReference(path)?.symbol : undefined);
  if (isDefineBody(target)) return infer(target.assignment).type;
  if (isEnumValue(target) || isConstantSymbol(target)) return 'enum';
  return 'unknown';
}

function combined(types: ValueType[], set = false): ValueType {
  const first = types.length ? element(types[0]) : 'unknown';
  const common = types.every(type => element(type) === first) ? first : 'unknown';
  return set || types.some(type => typeof type !== 'string') ? { element: common } : common;
}

function binary(operator: string, left: ValueType, right: ValueType): Inference {
  const invalid = (requirement: string): Inference => ({
    type: 'unknown',
    error: `Operator '${operator}' ${requirement}, found ${describe(left)} and ${describe(right)}.`,
  });
  const scalarPair = (a: Scalar, b: Scalar) => (left === a || left === 'unknown') && (right === b || right === 'unknown');
  switch (operator) {
    case 'U': case 'V': case 'S': case 'T':
      return scalarPair('boolean', 'boolean') ? { type: 'boolean' } : invalid('requires boolean operands');
    case '&': case '|': case 'xor': case 'xnor': case '->': case '<->':
      if (left === 'unknown' && right === 'unknown') return { type: 'unknown' };
      if (scalarPair('boolean', 'boolean')) return { type: 'boolean' };
      if (scalarPair('word', 'word')) return { type: 'word' };
      return invalid('requires two booleans or two words');
    case '+': case '-': case '*': case '/': case 'mod':
    case '<': case '<=': case '>': case '>=': {
      const comparison = ['<', '<=', '>', '>='].includes(operator);
      if (!comparison && left === 'unknown' && right === 'unknown') return { type: 'unknown' };
      if (scalarPair('integer', 'integer')) return { type: comparison ? 'boolean' : 'integer' };
      if (scalarPair('word', 'word')) return { type: comparison ? 'boolean' : 'word' };
      return invalid('requires two integers or two words');
    }
    case '=': case '!=': case 'in':
      return compatible(left, right) ? { type: 'boolean' } : invalid('requires compatible operands');
    case 'union': return { type: combined([left, right], true) };
    case '::': case '<<': case '>>': return { type: 'word' };
    default: return { type: 'unknown' };
  }
}

function inferUncached(node: AstNode): Inference {
  if (isBinaryExpression(node)) return binary(node.operator, infer(node.left).type, infer(node.right).type);
  if (isUnaryExpression(node)) {
    const operand = infer(node.operand).type;
    const { operator } = node;
    const arithmetic = operator === '+' || operator === '-';
    const required = arithmetic ? 'integer' : 'boolean';
    if (operand === 'unknown' || operand === required) return { type: operand };
    const allowsWord = arithmetic || operator === '!';
    if (allowsWord && operand === 'word') return { type: 'word' };
    const expected = arithmetic ? 'an integer or word' : allowsWord ? 'a boolean or word' : 'a boolean';
    return { type: 'unknown', error: `Operator '${operator}' requires ${expected} operand, found ${describe(operand)}.` };
  }
  if (isGroupedExpression(node) || isNextCallExpression(node)) return { type: infer(node.expression).type };
  if (isCaseExpression(node)) return { type: combined(node.branches.map(branch => infer(branch.value).type)) };
  if (isSetExpression(node)) return { type: combined(node.elements.map(item => infer(item).type), true) };
  if (isIntervalLiteral(node)) return { type: { element: 'integer' } };
  if (isUntilCtlExpression(node)) return { type: 'boolean' };
  if (isFunctionCallExpression(node)) {
    const casts = { bool: 'boolean', toint: 'integer', word1: 'word' } as const;
    return { type: casts[node.function] };
  }
  if (isWordLiteral(node)) return { type: 'word' };
  if (isLiteralExpression(node)) return { type: node.number !== undefined ? 'integer' : 'boolean' };
  if (isReferenceExpression(node)) return { type: referenceType(node.path) };
  return { type: 'unknown' };
}

// Nodes belong to one immutable revision. Seeding the cache also breaks cycles
// in DEFINE expressions while the user edits them.
const types = new WeakMap<AstNode, Inference>();
export function infer(node: AstNode): Inference {
  const cached = types.get(node);
  if (cached) return cached;
  types.set(node, { type: 'unknown' });
  const result = inferUncached(node);
  types.set(node, result);
  return result;
}

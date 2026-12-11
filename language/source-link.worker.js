import { AstUtils, GrammarUtils } from 'langium';
import { createCompletionServices } from './nusmv-module.ts';

const parser = createCompletionServices().parser.LangiumParser;
const textOf = (node) => node?.$cstNode?.text.replace(/\s+/g, '') ?? '';

function references(text, fields) {
  const root = parser.parse(text).value;
  const modules = new Map(root.modules.map((m) => [m.name, m]));
  const names = new Set(fields);
  const records = [];
  const modulesSeen = new Map();
  function visit(mod, prefix, parameters, ancestors) {
    if (!mod || ancestors.has(mod)) return;
    const path = (name) => {
      const clean = name.replace(/^self\./, '');
      const head = clean.match(/^[\w$#-]+/)?.[0];
      return parameters.has(head) ? parameters.get(head) + clean.slice(head.length) : prefix + clean;
    };
    function record(name, range, value = null) {
      const field = path(name);
      if (!names.has(field) || !range) return;
      records.push({ field, start: range.offset, end: range.end, value });
    }
    function rhs(name, expr) {
      if (!expr) return;
      if (expr.$type === 'CaseExpression') {
        for (const branch of expr.branches) rhs(name, branch.value);
      } else if (expr.$type === 'SetExpression') {
        for (const item of expr.elements) rhs(name, item);
      } else if (['ReferenceExpression', 'LiteralExpression', 'WordLiteral'].includes(expr.$type)) {
        const value = textOf(expr);
        if (!names.has(path(value))) record(name, expr.$cstNode, value);
      }
    }
    if (!modulesSeen.has(mod)) modulesSeen.set(mod, [...AstUtils.streamAllContents(mod)]);
    for (const n of modulesSeen.get(mod)) {
      if (n.$type === 'VarBody') {
        record(n.name, GrammarUtils.findNodeForProperty(n.$cstNode, 'name'));
        if (n.type?.$type === 'EnumType') for (const v of n.type.values) record(n.name, v.$cstNode, v.name);
        const child = modules.get(n.type?.module?.$refText);
        const childPrefix = prefix + n.name + '.';
        if (child && fields.some((f) => f.startsWith(childPrefix))) {
          const aliases = new Map();
          child.params.forEach((formal, i) => {
            const actual = n.type.params[i];
            if (actual?.$type === 'ReferenceExpression') aliases.set(formal.name, path(textOf(actual)));
          });
          visit(child, childPrefix, aliases, new Set([...ancestors, mod]));
        }
      } else if (n.$type === 'BinaryExpression' && n.operator === '=') {
        for (const [variable, literal] of [
          [n.left, n.right],
          [n.right, n.left],
        ]) {
          if (variable?.$type !== 'ReferenceExpression' || !literal || names.has(path(textOf(literal))))
            continue;
          if (['LiteralExpression', 'ReferenceExpression', 'WordLiteral'].includes(literal.$type))
            record(textOf(variable), n.$cstNode, textOf(literal));
        }
      } else if (['InitBody', 'NextBody', 'VarBodyAssign'].includes(n.$type)) {
        rhs(textOf(n.var), n.initial ?? n.next ?? n.assignment);
      } else if (n.$type === 'VariablePath') {
        record(textOf(n), n.$cstNode);
      }
    }
  }
  visit(modules.get('main'), '', new Map(), new Set());
  return records;
}
self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, records: references(data.text, data.fields) });
  } catch (error) {
    self.postMessage({ id: data.id, records: [], error: String(error) });
  }
};

import { AstUtils, CstUtils, type LangiumDocument, type LangiumParser, type LeafCstNode } from 'langium';
import { isCaseBranch, isModule } from './generated/ast.js';

type Options = { tabSize: number; insertSpaces: boolean };

function separator(left: LeafCstNode, right: LeafCstNode) {
  const a = left.text, b = right.text;
  if (right.hidden) return ' ';
  if ([')', ']', '}', ',', ';', '.', '..'].includes(b) || ['(', '[', '{', '.', '..'].includes(a)) return '';
  if (b === '(' && (left.tokenType.name === 'ID' || ['init', 'next', 'bool', 'word1', 'toint'].includes(a))) return '';
  if (b === '[' && !['A', 'E', 'MIN', 'MAX'].includes(a)) return '';
  if ((a === ':' && left.astNode.$type === 'SliceSegment') || (b === ':' && right.astNode.$type === 'SliceSegment')) return '';
  if (a === '!' || (['+', '-'].includes(a) && left.astNode.$type !== 'BinaryExpression' && b !== '-')) return '';
  return ' ';
}

export function formatDocument(document: LangiumDocument, parser: LangiumParser,
    options: Options = { tabSize: 2, insertSpaces: true }) {
  const source = document.textDocument.getText();
  const parse = document.parseResult;
  const rejectReason = 'Cannot format this model safely. Check for incomplete or unsupported syntax.';
  if (parse.lexerErrors.length || parse.parserErrors.length) return { rejectReason };

  const breaks = new Map<number, 'section' | 'body' | 'branch'>();
  for (const node of AstUtils.streamAllContents(parse.value)) {
    const offset = node.$cstNode?.offset;
    if (offset === undefined) continue;
    if (isModule(node) || (isModule(node.$container) && node.$containerProperty === 'elements')) breaks.set(offset, 'section');
    if (['vars', 'defineBodies', 'bodies'].includes(node.$containerProperty ?? '')) breaks.set(offset, 'body');
    if (isCaseBranch(node)) breaks.set(offset, 'branch');
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const unit = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
  let text = '', base = 0, lineIndent = 0;
  let previous: LeafCstNode | undefined;
  const cases: number[] = [];
  const comments: LeafCstNode[] = [];
  function write(token: LeafCstNode, indent: number, newLine: boolean) {
    const lines = previous ? token.range.start.line - previous.range.end.line : 0;
    if (!previous || lines || newLine) {
      if (previous) text += eol.repeat(lines > 1 || token.text === 'MODULE' && !previous.hidden ? 2 : 1);
      text += unit.repeat(indent);
      lineIndent = indent;
    } else {
      text += separator(previous, token);
    }
    text += token.text;
    previous = token;
  }

  const tokens = [...CstUtils.flattenCst(parse.value.$cstNode!)];
  for (const token of tokens) {
    if (token.hidden) {
      if (previous && previous.range.end.line === token.range.start.line) write(token, 0, false);
      else comments.push(token);
      continue;
    }
    const kind = breaks.get(token.offset);
    if (kind === 'section') base = 0;
    if (kind === 'body') base = 1;
    if (kind === 'branch') base = cases.at(-1)! + 1;
    if (token.text === 'esac') base = cases.pop()!;
    const newLine = !!kind || token.text === 'esac';
    const indent = newLine ? base : base + 1;
    for (const comment of comments) write(comment, indent, true);
    comments.length = 0;
    write(token, indent, newLine);
    if (token.text === 'case') cases.push(lineIndent);
  }
  for (const comment of comments) write(comment, 0, true);
  if (source.endsWith('\n')) text += eol;
  if (!tokens.length || source === text) return {};

  const check = parser.parse(text);
  const formatted = [...CstUtils.flattenCst(check.value.$cstNode!)];
  if (check.lexerErrors.length || check.parserErrors.length || formatted.length !== tokens.length
      || formatted.some((token, i) => token.text !== tokens[i].text || token.tokenType !== tokens[i].tokenType))
    return { rejectReason };
  return { text };
}

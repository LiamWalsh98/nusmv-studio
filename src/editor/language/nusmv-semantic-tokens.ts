import { AstUtils, GrammarUtils, type AstNode } from 'langium';
import { SemanticTokensBuilder } from 'langium/lsp';
import { isFunctionCallExpression, type NuSmvModel } from './generated/ast.js';
import type { NuSMVSymbol } from './nusmv-symbols.js';
import { resolveNamedReference } from './nusmv-types.js';
import { referenceLegend } from './semantic-legend.js';

const symbolKinds: Record<NuSMVSymbol['$type'], string> = {
  VarBody: 'property', DefineBody: 'function', FormalParameter: 'parameter',
  EnumValue: 'enumMember', ConstantSymbol: 'enumMember', Module: 'type',
};

export function referenceTokens(root: NuSmvModel): Uint32Array {
  const result = new SemanticTokensBuilder();
  function mark(node: AstNode, property: string, kind: string) {
    const leaf = GrammarUtils.findNodeForProperty(node.$cstNode, property);
    if (!leaf?.length) return;
    const { line, character } = leaf.range.start;
    result.push(line, character, leaf.length, referenceLegend.tokenTypes.indexOf(kind), 0);
  }

  for (const node of AstUtils.streamAllContents(root)) {
    if (isFunctionCallExpression(node)) {
      mark(node, 'function', 'function');
    } else {
      const ref = resolveNamedReference(node);
      if (ref?.symbol) mark(node, ref.property, symbolKinds[ref.symbol.$type]);
    }
  }
  return Uint32Array.from(result.build().data);
}

// Monaco counterpart to the VS Code extension's NuSMV TextMate declaration
// scopes. Section state carries across lines, including comments and blanks.
const enter = (token, section) => ({ token, switchTo: '@' + section });
const name = (token, section) => [/@identifier/, {
  cases: { '@keywords': 'keyword', '@default': enter(token, section) },
}];
// Recover at the next section when a user is halfway through a case or argument list.
const recoverSection = [/@sectionKeyword@endName/, { token: '@rematch', next: '@popall' }];
const common = { include: '@common' };
const section = { include: '@section' };
const trivia = { include: '@trivia' };

export default {
  keywords: [
    'A','ABF','ABG','AF','AG','ASSIGN','AX','COMPASSION','COMPUTE','CONSTANTS','CTLSPEC','DEFINE','E','EBF','EBG','EF','EG','EX','F','FAIRNESS','FALSE','FROZENVAR','G','H','INIT','INVAR','INVARSPEC','ISA','IVAR','JUSTICE','LTLSPEC','MAX','MIN','MODULE','NAME','O','PSLSPEC','S','SPEC','T','TRANS','TRUE','U','V','VAR','X','Y','Z','array','bool','boolean','case','esac','in','init','mod','next','of','process','self','signed','toint','union','unsigned','word','word1','xnor','xor',
  ],
  booleans: ['TRUE', 'FALSE'],
  identifier: /[A-Za-z_][A-Za-z0-9_$#-]*/,
  // A word boundary alone would split a legal name such as MODULE_flag$1 or VAR-name.
  endName: /(?![A-Za-z0-9_$#-])/,
  sectionKeyword: /(?:MODULE|IVAR|FROZENVAR|VAR|DEFINE|CONSTANTS|CTLSPEC|LTLSPEC|INVARSPEC|PSLSPEC|SPEC|COMPUTE|ISA|ASSIGN|TRANS|INIT|INVAR|FAIRNESS|JUSTICE|COMPASSION)/,
  specKeywords: ['CTLSPEC', 'LTLSPEC', 'INVARSPEC', 'PSLSPEC', 'SPEC', 'COMPUTE'],
  tokenizer: {
    root: [section, common],
    section: [[/@sectionKeyword@endName/, { cases: {
      MODULE: enter('keyword', 'moduleName'),
      IVAR: enter('keyword', 'variableName'), FROZENVAR: enter('keyword', 'variableName'), VAR: enter('keyword', 'variableName'),
      DEFINE: enter('keyword', 'defineName'), CONSTANTS: enter('keyword', 'constants'),
      ISA: enter('keyword', 'moduleReference'),
      '@specKeywords': enter('keyword', 'specification'), '@default': enter('keyword', 'root'),
    } }]],
    trivia: [
      [/\s+/, 'white'],
      [/--[^\n\r]*/, 'comment'],
      [/"(?:\\.|[^"\\])*"?/, 'string'],
    ],
    common: [
      trivia,
      [/0(?:u|s)?(?:b|B|o|O|_|d|D|h|H)\d*_[A-Fa-f0-9]+/, 'WORD'],
      [/@identifier/, { cases: { '@booleans': 'boolean', '@keywords': 'keyword', '@default': 'ID' } }],
      [/\d+/, 'number'],
      [/<->|->|:=|!=|<=|>=|<<|>>|::|\.\.|[!&*+,./:;<=>|-]/, 'operator'],
      [/[(){}\[\]]/, ''],
    ],

    moduleName: [section, name('type.declaration', 'afterModule'), common],
    afterModule: [section, trivia, [/\(/, enter('', 'parameters')], [/./, enter('@rematch', 'root')]],
    parameters: [section, [/\)/, enter('', 'root')], name('parameter.declaration', 'parameters'), common],
    moduleReference: [section, name('type', 'root'), common],

    variableName: [section, name('property.declaration', 'variableType'), common],
    variableType: [
      section,
      [/;/, enter('operator', 'variableName')],
      [/\{/, enter('', 'enumeration')],
      [/:/, enter('operator', 'typeStart')], [/of@endName/, enter('keyword', 'typeStart')],
      [/\(/, { token: '', next: '@arguments' }],
      [/@identifier(?=\s*:(?!=))/, { cases: { '@keywords': 'keyword', '@default': 'property.declaration' } }],
      common,
    ],
    typeStart: [
      section, trivia, [/process@endName/, enter('keyword', 'instanceType')],
      [/@identifier(?=\s*[;(])/, { cases: {
        '@keywords': enter('keyword', 'variableType'), '@default': enter('type', 'variableType'),
      } }],
      [/./, enter('@rematch', 'variableType')],
    ],
    instanceType: [section, name('type', 'variableType'), common],
    arguments: [
      recoverSection,
      [/\(/, { token: '', next: '@push' }], [/\)/, { token: '', next: '@pop' }], common,
    ],
    enumeration: [
      section, [/\}/, enter('', 'variableType')],
      [/"(?:\\.|[^"\\])*"/, 'enumMember.declaration'],
      name('enumMember.declaration', 'enumeration'), common,
    ],
    constants: [
      section, [/;/, enter('operator', 'root')],
      [/"(?:\\.|[^"\\])*"/, 'constant.declaration'],
      name('constant.declaration', 'constants'), common,
    ],

    defineName: [section, name('function.declaration', 'defineExpression'), common],
    defineExpression: [
      section, [/;/, enter('operator', 'defineName')],
      [/case@endName/, { token: 'keyword', next: '@caseExpression' }],
      [/@identifier(?=\s*:=)/, { cases: { '@keywords': 'keyword', '@default': 'function.declaration' } }],
      common,
    ],
    caseExpression: [
      recoverSection,
      [/case@endName/, { token: 'keyword', next: '@push' }],
      [/esac@endName/, { token: 'keyword', next: '@pop' }], common,
    ],
    specification: [
      section, trivia, [/NAME@endName/, enter('keyword', 'specName')],
      [/@identifier(?=\s*:=)/, enter('specification.declaration', 'root')], [/./, enter('@rematch', 'root')],
    ],
    specName: [section, name('specification.declaration', 'root'), common],
  },
};

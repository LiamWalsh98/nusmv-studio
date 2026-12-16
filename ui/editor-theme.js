// Keep NuSMV roles stable across presets. Monarch's dotted token names inherit
// their parent ink, so a declaration can add weight without changing its hue.
export function editorTheme(mode, palette, { cursor, selection, inactiveSelection, border, strong, error, classic }) {
  const { base16: c, chrome } = palette;
  const token = (name, color, fontStyle = '') => ({ token: name, foreground: color.slice(1), fontStyle });
  return {
    base: mode === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      token('', c.base05),
      token('ID', c.base05),
      token('comment', c.base03, 'italic'),
      token('keyword', c.base0E, classic ? '' : 'bold'),
      token('type', c.base0C),
      token('property', c.base0D),
      token('parameter', c.base08, 'italic'),
      token('function', c.base0A),
      token('specification', c.base0F),
      ...['enumMember', 'constant.declaration', 'string'].map(name => token(name, c.base0B)),
      ...['number', 'WORD', 'boolean'].map(name => token(name, c.base09)),
      token('operator', c.base0C),
      token('delimiter', c.base04),
      ...['type', 'function', 'specification'].map(name => ({ token: name + '.declaration', fontStyle: 'bold' })),
    ],
    colors: {
      'editor.background': c.base00, 'editor.foreground': c.base05,
      'editor.lineHighlightBackground': c.base01, 'editor.lineHighlightBorder': c.base01,
      'editor.selectionBackground': selection, 'editor.inactiveSelectionBackground': inactiveSelection,
      'editorLineNumber.foreground': c.base03, 'editorLineNumber.activeForeground': c.base06,
      'editorIndentGuide.background1': border, 'editorIndentGuide.activeBackground1': strong,
      'editorWidget.background': chrome, 'editorWidget.foreground': c.base05, 'editorWidget.border': strong,
      'editorHoverWidget.background': chrome, 'editorHoverWidget.border': strong,
      'editorSuggestWidget.background': chrome, 'editorSuggestWidget.selectedBackground': selection,
      'editorSuggestWidget.selectedForeground': c.base07,
      'input.background': c.base00, 'input.foreground': c.base05, 'input.border': strong,
      'peekView.border': cursor, 'peekViewTitle.background': chrome, 'peekViewTitleLabel.foreground': c.base05,
      'peekViewEditor.background': c.base00, 'peekViewEditor.matchHighlightBackground': cursor + '45',
      'peekViewResult.background': chrome, 'peekViewResult.lineForeground': c.base05,
      'peekViewResult.fileForeground': c.base07, 'peekViewResult.matchHighlightBackground': cursor + '45',
      'peekViewResult.selectionBackground': selection, 'peekViewResult.selectionForeground': c.base07,
      'editorBracketMatch.background': selection + '55', 'editorBracketMatch.border': cursor + '80',
      'editorCursor.foreground': cursor, 'editorError.foreground': error, focusBorder: cursor,
    },
  };
}

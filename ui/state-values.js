// NuSMV's full graph joins assignments with commas. A quoted SMV symbol can
// itself contain punctuation, so only split separators outside quoted strings.
export function stateValues(node) {
  if (node.values) return node.values;
  const parts = node.label.match(/(?:"(?:\\.|[^"\\])*"|[^,"]+)+/g) ?? [];
  return parts.flatMap((part) => {
    const at = part.indexOf(' = ');
    return at < 0
      ? []
      : [[part.slice(0, at).trim(), part.slice(at + 3).trim()]];
  });
}

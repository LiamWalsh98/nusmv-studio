export function allowsConeReduction(source) {
  return !/\bCOMPUTE\b/.test(source.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ''));
}

// NuSMV can return different quantitative path lengths on a projected model.
export function allowsConeReduction(source) {
  return !/\bCOMPUTE\b/.test(source.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ''));
}

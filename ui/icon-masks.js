import artwork from 'studio-icon-data';

// One mask per icon, shared by the initial markup and controls created later.
// Only the animated state needs a live SVG in the DOM.
export function installIconMasks(toSvg = svg => svg) {
  const style = document.createElement('style');
  const rules = [];
  for (const [name, icon] of Object.entries(artwork)) {
    const svg = encodeURIComponent(toSvg(icon));
    const variable = '--icon-' + name;
    rules.push(`:root { ${variable}: url("data:image/svg+xml,${svg}"); }`,
      `[data-icon="${name}"] { --icon: var(${variable}); }`);
  }
  style.textContent = rules.join('\n');
  document.head.append(style);
}

import artwork from 'studio-icon-data';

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

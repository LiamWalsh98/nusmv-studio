// Render a stationary overview. Camera transforms, hovered elements, editor
// links, and offscreen terminals from a focused walk do not belong in a file.
const xml = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function graphDOT({nodes, edges}) {
  const quote = value => JSON.stringify(String(value));
  const keys = new Map(nodes.map(({id}, index) => [id, 'node' + index]));
  const lines = ['digraph "NuSMV" {', '  rankdir=LR;', '  node [shape=ellipse];'];
  for (const node of nodes) {
    const key = keys.get(node.id);
    lines.push('  ' + key + ' [label=' + quote(node.detail || node.label) + (node.terminal ? ', peripheries=2' : '') + '];');
    if (node.initial) {
      lines.push('  start' + key + ' [shape=point, label=""];', '  start' + key + ' -> ' + key + ';');
    }
  }
  for (const edge of edges) {
    lines.push('  ' + keys.get(edge.from) + ' -> ' + keys.get(edge.to) +
      (edge.label ? ' [label=' + quote(edge.label) + ']' : '') + ';');
  }
  return [...lines, '}', ''].join('\n');
}

export function graphSVG({bounds, nodes, edges}, palette) {
  const {paper, ink, muted, fill, stroke, edge, accent, glow, pattern, initial} = palette;
  const x = Math.floor(bounds.left) - 22, y = Math.floor(bounds.top) - 22;
  const width = Math.ceil(bounds.right) + 22 - x, height = Math.ceil(bounds.bottom) + 22 - y;
  const rect = `x="${x}" y="${y}" width="${width}" height="${height}"`;
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}" role="img">`,
    `<title>NuSMV · ${nodes.length} states · ${edges.length} transitions</title>`,
    '<defs>',
    `<marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="${edge}"/></marker>`,
    glow ? `<radialGradient id="bloom"><stop stop-color="${accent}" stop-opacity=".42"/><stop offset=".52" stop-color="${accent}" stop-opacity=".32"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>` : '',
    pattern, '</defs>', `<rect ${rect} fill="${paper}"/>`,
    pattern ? `<rect ${rect} fill="url(#p)" opacity=".1"/>` : '',
    `<g stroke="${edge}" stroke-width="1.5" marker-end="url(#arrow)" fill="none">`,
  ];
  for (const {d, label} of edges)
    lines.push(`<path d="${xml(d)}"><title>${xml(label || '')}</title></path>`);
  lines.push('</g>', `<g text-anchor="middle" font-family="monospace" font-size="10" fill="${muted}" stroke="${paper}" stroke-width="4" paint-order="stroke">`);
  for (const {placement: p} of edges)
    if (p) lines.push(`<text x="${p.x}" y="${p.y}" dominant-baseline="middle">${xml(p.text)}</text>`);
  lines.push('</g>', `<g text-anchor="middle" font-family="monospace" font-size="11" fill="${ink}">`);
  for (const node of nodes) {
    lines.push(`<g transform="translate(${node.x} ${node.y})"><title>${xml(node.detail || node.label)}</title>`);
    if (node.initial) {
      lines.push(`<g transform="rotate(${node.initialAngle})"><circle cx="-51" r="3.5"/><path d="M-51 0H-19" stroke="${edge}" stroke-width="1.6" marker-end="url(#arrow)"/></g>`,
        `<text x="-42" y="${node.initialAngle ? -32 : -9}" font-size="10" font-family="sans-serif">${xml(initial)}</text>`);
    }
    if (glow) lines.push('<circle r="34" fill="url(#bloom)"/>');
    lines.push(`<circle r="18" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`);
    if (node.terminal) lines.push(`<circle r="14" fill="none" stroke="${stroke}" stroke-width="1.4"/>`);
    node.captions.forEach((line, i) => lines.push(
      `<text x="0" y="${33 + i * 13}" stroke="${paper}" stroke-width="3" paint-order="stroke">${xml(line)}</text>`));
    lines.push('</g>');
  }
  return {text: [...lines, '</g>', '</svg>', ''].join('\n'), width, height};
}

export async function graphPNG({text, width, height}) {
  const factor = Math.min(3, 8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width * factor));
  canvas.height = Math.max(1, Math.floor(height * factor));
  const source = new Image();
  source.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  await source.decode();
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!result) throw Error('Image too large. Export as SVG instead.');
  return new Uint8Array(await result.arrayBuffer());
}

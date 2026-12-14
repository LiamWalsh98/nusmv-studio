// Work in graph coordinates once per layout, never per animation frame.
// The full explanation remains available on hover and in the walker.
export function transitionPositions({ edges, target, metrics }, selected) {
  const positions = new Map();
  if (!selected && edges.length > 24) return positions;
  const candidates = [];
  edges.forEach((edge, i) => {
    if (!edge.caption || edge.kind === 'loop' || target.paths[i][6] !== 1) return;
    if (selected && edge.from !== selected.id && edge.to !== selected.id) return;
    if (!selected && edges.length > 8 && edge.kind === 'change') return;
    candidates.push(i);
  });
  if (candidates.length > 16) return positions;

  const boxes = [];
  for (const [id, [x, y, visible]] of target.nodes) {
    if (!visible) continue;
    const { halfWidth, lines, initial, loop } = metrics.get(id);
    boxes.push([x, y, 25, 23], [x, y + 31 + (lines - 1) * 6.5, halfWidth + 3, lines * 6.5 + 2]);
    if (initial) boxes.push([x - 41, y - 15, 21, 23]);
    if (loop) boxes.push([x, y - 30, 19, 12]);
  }

  for (const i of candidates) {
    const { caption, from, to } = edges[i];
    const [x, y, cx, cy, u, v] = target.paths[i];
    const loop = from === to;
    const side = cy > (y + v) / 2 ? 1 : -1;
    const offsets = loop ? [0] : [side * 10, 0, -side * 10];
    const lengths = [22, 16, 12, 9, 7];
    place: for (const limit of lengths) {
      const text = caption.length > limit ? caption.slice(0, limit - 1).trimEnd() + '…' : caption;
      const width = text.length * 3.3 + 4;
      for (const offset of offsets) {
        for (const t of [.5, .4, .6]) {
          const s = 1 - t;
          const a = loop ? x : s * s * x + 2 * s * t * cx + t * t * u;
          const b = loop ? y - 52 : s * s * y + 2 * s * t * cy + t * t * v + offset;
          if (boxes.some(([px, py, w, h]) => Math.abs(px - a) < w + width && Math.abs(py - b) < h + 8)) continue;
          boxes.push([a, b, width, 8]);
          positions.set(i, { x: a, y: b, width, text });
          break place;
        }
      }
    }
  }
  return positions;
}

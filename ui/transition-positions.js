// Buckets roughly one caption wide keep collision checks local, even for
// graphs with thousands of transitions. A box spans every bucket it touches.
function occupancy() {
  const cells = new Map();
  function visit(x, y, w, h, add) {
    const box = add ? {x, y, w, h} : null;
    for (let a = Math.floor((x - w) / 128); a <= Math.floor((x + w) / 128); a++) {
      for (let b = Math.floor((y - h) / 64); b <= Math.floor((y + h) / 64); b++) {
        const key = a + ',' + b;
        const neighbors = cells.get(key);
        if (box) {
          if (neighbors) neighbors.push(box);
          else cells.set(key, [box]);
        } else if (neighbors) {
          for (const other of neighbors)
            if (Math.abs(other.x - x) < other.w + w && Math.abs(other.y - y) < other.h + h) return true;
        }
      }
    }
    return false;
  }
  return {add: (x, y, w, h) => visit(x, y, w, h, true), overlaps: visit};
}

// Work in graph coordinates once per layout, never per animation frame.
// The full explanation remains available on hover and in the walker.
export function transitionPositions({ edges, target, metrics }, selected) {
  const positions = new Map();
  const candidates = [];
  edges.forEach((edge, i) => {
    if (!edge.caption || edge.kind === 'loop' || target.paths[i][6] !== 1) return;
    if (selected && edge.from !== selected.id && edge.to !== selected.id) return;
    candidates.push(i);
  });
  // Give guards the first choice of space, then inputs, then value changes.
  const priority = {guard: 0, input: 1, change: 2};
  candidates.sort((a, b) => priority[edges[a].kind] - priority[edges[b].kind]);

  const boxes = occupancy();
  for (const [id, [x, y, visible]] of target.nodes) {
    if (!visible) continue;
    const { halfWidth, lines, initial, loop } = metrics.get(id);
    boxes.add(x, y, 25, 23);
    boxes.add(x, y + 31 + (lines - 1) * 6.5, halfWidth + 3, lines * 6.5 + 2);
    if (initial) boxes.add(x - 41, y - 15, 21, 23);
    if (loop) boxes.add(x, y - 30, 19, 12);
  }

  for (const i of candidates) {
    const { caption, from, to } = edges[i];
    const [x, y, cx, cy, u, v] = target.paths[i];
    const loop = from === to;
    const side = cy > (y + v) / 2 ? 1 : -1;
    const offsets = loop ? [0] : [side * 10, 0, -side * 10];
    const lengths = [22, 16, 12, 9, 7];
    place: for (const limit of lengths) {
      if (limit < 22 && caption.length <= limit) continue;
      if (limit < 9 && edges[i].kind === 'input') continue;
      const text = caption.length > limit ? caption.slice(0, limit - 1).trimEnd() + '…' : caption;
      const width = text.length * 3.3 + 4;
      for (const offset of offsets) {
        for (const t of loop ? [.5] : [.5, .4, .6]) {
          const s = 1 - t;
          const a = loop ? x : s * s * x + 2 * s * t * cx + t * t * u;
          const b = loop ? y - 52 : s * s * y + 2 * s * t * cy + t * t * v + offset;
          if (boxes.overlaps(a, b, width, 8)) continue;
          boxes.add(a, b, width, 8);
          positions.set(i, { x: a, y: b, width, text });
          break place;
        }
      }
    }
  }
  return positions;
}

// Coordinates in a focused layout are relative to the selected state.
// Boundary transitions keep their directed endpoints but project the distant end outside the stage.
export function focusedLayout({ id, initial, edges, home, captions, previous, width, height, route, showIncoming = true, showOutgoing = true }) {
  const incoming = new Set(),
    outgoing = new Set();
  let labelWidth = 0;
  for (const edge of edges) {
    if (showIncoming && edge.to === id && edge.from !== id) incoming.add(edge.from);
    if (showOutgoing && edge.from === id && edge.to !== id) outgoing.add(edge.to);
    if ((edge.kind === 'guard' || edge.kind === 'input') && edge.from !== edge.to &&
        ((showIncoming && edge.to === id) || (showOutgoing && edge.from === id)))
      labelWidth = Math.max(labelWidth, Math.min(edge.caption.length, 16) * 6.6 + 60);
  }
  const left = [...incoming].filter((n) => !outgoing.has(n));
  const right = [...outgoing].filter((n) => !incoming.has(n));
  for (const n of incoming) {
    if (!outgoing.has(n)) continue;
    const previousSide = previous && n === previous.id ? previous.approach : 0;
    const preferRight = initial && labelWidth && left.length === right.length;
    (previousSide ? (previousSide > 0 ? left : right) : !preferRight && left.length <= right.length ? left : right).push(n);
  }
  const visible = new Map([[id, { x: 0, y: 0 }]]);
  const neighbors = [id, ...left, ...right];
  const lines = Math.max(...neighbors.map((n) => captions.get(n).length));
  const nodeWidth = Math.max(
    112,
    ...neighbors.flatMap((n) => captions.get(n).map((t) => Math.min(t.length, 22) * 6.7 + 28)),
  );
  const colWidth = neighbors.length <= 7 ? Math.max(nodeWidth, labelWidth) : nodeWidth;
  const rowHeight = 94 + 13 * (lines - 1);
  for (const [group, sign] of [
    [left, -1],
    [right, 1],
  ]) {
    const rows = group.length <= 6 ? group.length : Math.ceil(Math.sqrt(group.length * 1.8));
    group.forEach((n, index) => {
      const col = Math.floor(index / rows);
      const count = Math.min(rows, group.length - col * rows);
      visible.set(n, { x: sign * (col + 1) * colWidth, y: ((index % rows) - (count - 1) / 2) * rowHeight });
    });
  }
  const spanX = Math.max(...[...visible.values()].map((p) => Math.abs(p.x))) + nodeWidth / 2;
  const spanY = Math.max(...[...visible.values()].map((p) => Math.abs(p.y))) + Math.max(53, 38 + lines * 13);
  const scale = Math.max(0.015, Math.min(1.45, (width - 24) / (2 * spanX), (height - 24) / (2 * spanY)));
  const outerX = width / (2 * scale) + colWidth,
    outerY = height / (2 * scale) + rowHeight;
  const outsideVisit = edge => edge.from !== edge.to &&
    ((!showIncoming && edge.to === id) || (!showOutgoing && edge.from === id));
  const boundary = new Map();
  edges.forEach((edge, i) => {
    if (outsideVisit(edge) || visible.has(edge.from) === visible.has(edge.to)) return;
    const near = visible.has(edge.from) ? edge.from : edge.to;
    if (!boundary.has(near)) boundary.set(near, []);
    boundary.get(near).push(i);
  });
  const ports = new Map(),
    parking = new Map();
  for (const [near, indices] of boundary) {
    const p = visible.get(near);
    indices.forEach((i, j) => {
      const edge = edges[i];
      const far = edge.from === near ? edge.to : edge.from;
      const spread = indices.length === 1 ? 0 : (2 * j) / (indices.length - 1) - 1;
      const port = { x: Math.sign(p.x) * outerX, y: p.y + spread * (outerX - Math.abs(p.x)) * 0.42 };
      ports.set(i, port);
      if (!parking.has(far)) parking.set(far, port);
    });
  }
  const nodes = new Map();
  const origin = home.get(id);
  for (const [n, point] of home) {
    let p = visible.get(n) ?? parking.get(n);
    if (!p) {
      const dx = point.x - origin.x,
        dy = point.y - origin.y;
      const factor = 1 / Math.max(Math.abs(dx) / outerX, Math.abs(dy) / outerY);
      p = { x: dx * factor, y: dy * factor };
    }
    nodes.set(n, [p.x, p.y, Number(visible.has(n))]);
  }
  const paths = edges.map((edge, i) => {
    const a = visible.get(edge.from),
      b = visible.get(edge.to);
    const port = ports.get(i);
    if (outsideVisit(edge) || (!a && !b)) {
      const [x, y] = nodes.get(edge.from),
        [u, v] = nodes.get(edge.to);
      return [x, y, (x + u) / 2, (y + v) / 2, u, v, 0, 0];
    }
    return route(edge, a ?? port, b ?? port, port ? [] : visible.values(), port ? 0.65 : 1, Number(!b));
  });
  return { nodes, paths, scale };
}

// A walk starts from the frame currently on screen, including an interrupted
// step. Only glyphs entering or leaving the neighborhood need an offscreen pose.
export function walkMotion(from, to, edges, { previous, selected, direction, left, right, halfWidth, velocities }) {
  const start = new Map(from.nodes);
  const end = new Map(to.nodes);
  const entry = direction > 0 ? right + 120 : left - 120;
  const exit = -direction * (halfWidth + 120);
  for (const [id, target] of to.nodes) {
    const current = from.nodes.get(id);
    if (!current[2] && target[2]) start.set(id, [entry, target[1], 0]);
    if (current[2] && !target[2]) {
      // An interrupted entrance may still be entirely outside the stage.
      // Leave it there instead of dragging it across the viewport to its exit.
      const outside = current[0] < left - 68 || current[0] > right + 68;
      end.set(id, [outside ? current[0] : exit, current[1], 0]);
    }
  }
  // The boundary edge of the center being approached is the natural entry lane.
  // A remote node may also have a port on the opposite side for a different edge.
  edges.forEach(({ from: a, to: b }, i) => {
    if (a === selected || b === selected) {
      const id = a === selected ? b : a;
      const offset = a === selected ? 4 : 0, path = from.paths[i];
      if (!from.nodes.get(id)[2] && to.nodes.get(id)[2] && path[6] &&
          (direction > 0 ? path[offset] > right : path[offset] < left))
        start.set(id, [path[offset], path[offset + 1], 0]);
    }
    if (a === previous || b === previous) {
      const id = a === previous ? b : a;
      const offset = a === previous ? 4 : 0, path = to.paths[i];
      if (from.nodes.get(id)[2] && !to.nodes.get(id)[2] && path[6] &&
          -direction * path[offset] > halfWidth && -direction * end.get(id)[0] > 0)
        end.set(id, [path[offset], path[offset + 1], 0]);
    }
  });

  // An absent stroke has no meaningful geometry. Collapse it onto its incident
  // glyphs at their entry/exit poses instead of interpolating from remote nodes.
  function collapsed(edge, attached, poses) {
    const a = poses.get(attached[0] ? edge.from : edge.to);
    const b = poses.get(attached[1] ? edge.to : edge.from);
    return [a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, b[0], b[1], 0, 0];
  }
  function attachment(nodes, edge, path) {
    return [edge.from, edge.to].map((id, j) => {
      const p = nodes.get(id);
      return Boolean(p[2] && Math.abs(p[0] - path[4*j]) < 0.001 && Math.abs(p[1] - path[4*j+1]) < 0.001);
    });
  }
  const paths = [], tails = [];
  edges.forEach((edge, i) => {
    const a = from.paths[i], b = to.paths[i];
    const attachedA = attachment(from.nodes, edge, a);
    const attachedB = attachment(to.nodes, edge, b);
    function retire(path, attached) {
      // At an interruption, a partially joined port may still be outside the
      // stage. It can retract toward the nearer of the two moving glyphs.
      if (!attached.some(Boolean)) {
        const src = start.get(edge.from), dst = start.get(edge.to);
        const nearSrc = Math.hypot(src[0] - path[0], src[1] - path[1]);
        const nearDst = Math.hypot(dst[0] - path[4], dst[1] - path[5]);
        attached = [nearSrc <= nearDst, nearDst < nearSrc];
      }
      tails.push({ i, a: path, b: collapsed(edge, attached, end) });
    }
    for (const tail of from.tails?.get(i) ?? []) retire(tail, attachment(from.nodes, edge, tail));
    if (!a[6] && !b[6]) return;
    if (!b[6]) {
      paths[i] = [a, collapsed(edge, attachedA, end)];
      return;
    }
    let split = false;
    if (a[6]) {
      for (const j of [0, 1]) {
        const k = j * 4;
        if (attachedA[j] && attachedB[j]) continue;
        const id = j ? edge.to : edge.from;
        const near = 4 - k;
        if (attachedB[j]) split ||= (start.get(id)[0] - a[near]) * (a[k] - a[near]) < 0;
        else if (attachedA[j]) split ||= (end.get(id)[0] - b[near]) * (b[k] - b[near]) < 0;
        else split ||= (a[k] - a[near]) * (b[k] - b[near]) < 0;
      }
    }
    if (split) retire(a, attachedA);
    const seed = !a[6] || split ? collapsed(edge, attachedB, start) : a;
    paths[i] = [seed, b, split || !a[6] ? attachedB : [
      attachedA[0] || attachedB[0], attachedA[1] || attachedB[1],
    ]];
  });

  return (t, clipLeft, clipRight, coastTime = 0) => {
    const nodes = new Map();
    for (const [id, p] of end) {
      const q = start.get(id);
      nodes.set(id, p[2] || q[2] ? tween(q, p, t) : p);
    }
    const strokes = to.paths.slice();
    paths.forEach(([a, b, joins], i) => {
      const path = tween(a, b, t);
      // Join coincident ports to the actual glyph by the time it reaches the
      // clip boundary. Outside that boundary every edge keeps its own lane.
      joins?.forEach((join, j) => {
        if (!join) return;
        const [x, y] = nodes.get(j ? edges[i].to : edges[i].from);
        const outside = Math.max(clipLeft - x, x - clipRight);
        const weight = Math.max(0, Math.min(1, 1 - (outside - 20) / 48));
        const k = j * 4;
        const dx = (x - path[k]) * weight, dy = (y - path[k + 1]) * weight;
        path[k] += dx;
        path[k+1] += dy;
        path[2] += dx / 2;
        path[3] += dy / 2;
      });
      strokes[i] = path;
    });
    const branches = new Map();
    for (const { i, a, b } of tails) {
      if (!branches.has(i)) branches.set(i, []);
      branches.get(i).push(tween(a, b, t));
    }
    // Carry visible glyphs along their incoming velocity. Apply the same
    // displacement to attached endpoints and half of it to the Bézier handle.
    // An offscreen port belonging to the same state stays in its own lane.
    if (coastTime && velocities?.size) {
      const offsets = new Map();
      for (const [id, [vx, vy]] of velocities) {
        const [x, y, alpha] = nodes.get(id);
        if (!alpha) continue;
        const speed = Math.hypot(vx, vy);
        const distance = 24 * Math.tanh(speed * coastTime / 24);
        const dx = vx * distance / speed, dy = vy * distance / speed;
        offsets.set(id, { x, y, dx, dy });
        nodes.set(id, [x + dx, y + dy, alpha]);
      }
      function carry(path, offset, endpoint) {
        if (!offset) return;
        const separation = Math.hypot(path[endpoint] - offset.x, path[endpoint + 1] - offset.y);
        const weight = Math.max(0, 1 - separation / 48);
        const dx = offset.dx * weight, dy = offset.dy * weight;
        path[endpoint] += dx;
        path[endpoint + 1] += dy;
        path[2] += dx / 2;
        path[3] += dy / 2;
      }
      for (let i = 0; i < edges.length; i++) {
        const a = offsets.get(edges[i].from), b = offsets.get(edges[i].to);
        if (!a && !b) continue;
        if (strokes[i][6]) {
          carry(strokes[i], a, 0);
          carry(strokes[i], b, 4);
        }
        for (const tail of branches.get(i) ?? []) {
          carry(tail, a, 0);
          carry(tail, b, 4);
        }
      }
    }
    return { nodes, paths: strokes, tails: branches, local: true };
  };
}

function tween(a, b, t) {
  return b.map((v, i) => a[i] + (v - a[i]) * t);
}

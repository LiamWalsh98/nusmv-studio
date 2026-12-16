import { labelAttribute, setLabel } from './labels.js';
import { focusedLayout, walkMotion } from './focus-layout.js';
import { stateValues } from './state-values.js';
import { edgeLabelParts, recordedTransition } from '../transition-labels.mjs';
import { transitionPositions } from './transition-positions.js';

const SVG = 'http://www.w3.org/2000/svg';
const RADIUS = 18;
const MIN_ZOOM = 0.015;
const MAX_ZOOM = 4;
const STEP_MS = 250;
const MAX_STRETCH = Math.log(1.08);
const ARRIVAL_SQUASH = Math.log(0.96);
const OVERVIEW_MS = 210;
const LABEL_MIN_ZOOM = 0.3;

export function createGraphView(host, onBrowse = () => {}, onActivate, onHover = () => {}, onDeclaration = () => {}) {
  const svg = element('svg', {
    class: 'graph-canvas',
    role: 'group',
  });
  labelAttribute(svg, 'aria-label', 'State graph. Use arrow keys to browse states and Enter to inspect a state.');
  const viewport = element('g');
  const defs = element('defs');
  const arrow = element('marker', {
    id: 'graph-arrow',
    viewBox: '0 0 10 10',
    refX: 10,
    refY: 5,
    markerWidth: 8,
    markerHeight: 8,
    orient: 'auto',
    markerUnits: 'userSpaceOnUse',
  });
  arrow.append(element('path', { d: 'M0 0 L10 5 L0 10 z', fill: 'context-stroke' }));
  const bloom = element('radialGradient', { id: 'node-bloom' });
  for (const [offset, opacity] of [['0%', .42], ['52%', .32], ['76%', .11], ['100%', 0]]) {
    bloom.append(element('stop', { offset, 'stop-color': 'var(--accent-fill, var(--accent))', 'stop-opacity': opacity }));
  }
  const entryArrow = element('marker', {
    id: 'initial-arrow', viewBox: '0 0 8 8', refX: 8, refY: 4,
    markerWidth: 7, markerHeight: 7, orient: 'auto', markerUnits: 'userSpaceOnUse',
  });
  entryArrow.append(element('path', { d: 'M0 0 L8 4 L0 8 z', fill: 'context-stroke' }));
  defs.append(arrow, entryArrow, bloom);
  svg.append(defs, viewport);
  const tooltip = document.createElement('div');
  tooltip.className = 'graph-state-tooltip';
  tooltip.hidden = true;
  tooltip.setAttribute('aria-hidden', 'true');
  host.append(svg, tooltip);

  let graph = null;
  let byId = new Map();
  let edges = [];
  let positions = new Map();
  let signature = '';
  let selected = null;
  let captionsById = new Map();
  let declarationTargets = new Set();
  let hoveredId = null;
  let hoveredEdge = null;
  let scene = null;
  let bounds = null;
  let view = { x: 0, y: 0, k: 1 };
  let fitView = true;
  let animation = 0;
  let destination = null;
  let lastSample = null;
  let fittedSize = '';
  let tabId;
  let drag = null;
  let suppressClick = false;

  function identity(node) {
    return node.detail ?? node.label;
  }

  function render(next) {
    const compatible = graph && graph.kind === next.kind;
    const oldKey = compatible && selected ? identity(selected) : null;
    graph = next;
    byId = new Map(graph.nodes.map((node) => [node.id, node]));
    selected = oldKey === null ? null : (graph.nodes.find((node) => identity(node) === oldKey) ?? null);
    if (!compatible || (oldKey !== null && !selected)) fitView = true;
    edges = mergeEdges(graph.edges, byId);
    captionsById = stateCaptions(graph.nodes);
    const guarded = edges.some(edge => edge.kind === 'guard' || edge.kind === 'input');
    const topology = JSON.stringify([
      graph.kind,
      graph.nodes.map((node) => [node.id, identity(node), node.initial]),
      guarded,
      edges.map((e) => [e.from, e.to]),
    ]);
    if (topology !== signature) {
      positions = overviewLayout(graph.nodes, edges, compatible ? positions : new Map(), identity, guarded);
      signature = topology;
    }
    paint(guarded);
    updateSelection();
    if (fitView) fit();
    else {
      drawFrame(scene.target);
      apply();
    }
  }

  function select(id, focus = true, { showIncoming = true, showOutgoing = true } = {}) {
    const node = byId.get(id);
    if (!node || (node === selected && scene.showIncoming === showIncoming && scene.showOutgoing === showOutgoing)) return;
    scene.showIncoming = showIncoming;
    scene.showOutgoing = showOutgoing;
    const start = { ...view };
    const previous = selected && {
      id: selected.id,
      approach: scene.target.nodes.get(id)[0] - scene.target.nodes.get(selected.id)[0],
    };
    svg.setAttribute('data-moving', '');
    selected = node;
    updateSelection(previous);
    fit(start, previous ? STEP_MS : OVERVIEW_MS, previous);
    if (focus) scene.nodeElements.get(id).focus({ preventScroll: true });
  }

  function overview(restoreFocus = false) {
    if (!selected) return;
    stopCamera();
    tabId = selected.id;
    selected = null;
    svg.setAttribute('data-moving', '');
    updateSelection();
    fit(view, OVERVIEW_MS);
    if (restoreFocus) scene.nodeElements.get(tabId).focus({ preventScroll: true });
  }

  function updateSelection(previous) {
    const incoming = [],
      outgoing = [];
    for (const edge of edges) {
      if (edge.from === selected?.id) outgoing.push(byId.get(edge.to));
      if (edge.to === selected?.id) incoming.push(byId.get(edge.from));
    }
    tabId = selected?.id ?? tabId;
    const transition = (from, to) => scene.pairs.get(pairKey(from, to));
    onBrowse({ graph, selected, incoming, outgoing, captions: captionsById, transition });
    scene.previous = previous;
    prepareLayout();

    svg.dataset.mode = selected ? 'neighborhood' : 'overview';
    for (const [id, node] of scene.nodeElements) {
      const hidden = !scene.target.nodes.get(id)[2];
      // The same labels stay readable when the camera returns to the overview.
      if (selected) node.classList.toggle('in-neighborhood', !hidden);
      node.setAttribute('aria-hidden', String(hidden));
      node.style.pointerEvents = hidden ? 'none' : '';
      node.setAttribute('aria-pressed', String(id === selected?.id));
      node.setAttribute('tabindex', id === tabId ? 0 : -1);
    }
    for (const [i, edge] of edges.entries()) {
      scene.edgeElements[i].classList.toggle('is-outgoing', edge.from === selected?.id);
      scene.edgeElements[i].style.pointerEvents = scene.target.paths[i][6] < 1 ? 'none' : '';
    }
    highlight(null);
  }

  function paint(guarded) {
    stopCamera();
    hoveredEdge = null;
    tooltip.hidden = true;
    // Keep a single SVG element per state and per directed transition in every layout.
    const points = new Map(
      graph.nodes.map((node) => {
        const p = positions.get(identity(node));
        return [node.id, { x: p.x * (guarded ? 4.2 : 3.4), y: p.y * (guarded ? 3.4 : 2.5) }];
      }),
    );
    scene = {
      positions: points,
      nodeElements: new Map(),
      glyphs: new Map(),
      edges,
      edgeElements: [],
      metrics: new Map(),
      labels: new Map(),
      recorded: new Map(),
      showIncoming: true, showOutgoing: true,
      dense: edges.length > points.size * 4,
    };
    const edgeLayer = element('g', { class: 'graph-edges' });
    const nodeLayer = element('g', { class: 'graph-nodes' });
    svg.classList.toggle('is-dense', scene.dense);
    const pairs = new Map(edges.map((e) => [pairKey(e.from, e.to), e]));
    scene.pairs = pairs;
    scene.route = (edge, a, b, obstacles, alpha, outside) =>
      edgeGeometry(a, b, pairs.has(pairKey(edge.to, edge.from)), obstacles, alpha, outside);
    scene.home = { nodes: new Map([...points].map(([id, p]) => [id, [p.x, p.y, 1]])), paths: [] };
    scene.frame = scene.target = scene.home;
    scene.strokes = [];
    scene.chevrons = [];
    const hasIncoming = new Set(edges.filter(edge => edge.from !== edge.to).map(edge => edge.to));
    if (!points.has(tabId)) tabId = selected?.id ?? points.keys().next().value;
    bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    function include(x, y) {
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.bottom = Math.max(bounds.bottom, y);
    }

    for (const edge of edges) {
      const a = points.get(edge.from),
        b = points.get(edge.to);
      const geometry = scene.route(edge, a, b, points.values(), 1, 0);
      scene.home.paths.push(geometry);
      include(geometry[2], geometry[3]);
      if (edge.from === edge.to) include(a.x, a.y - 47);
      const g = element('g', { class: 'graph-edge', 'data-from': edge.from, 'data-to': edge.to });
      const title = element('title');
      setLabel(title, ...transitionTitle(edge));
      const path = element('path', {
        d: edgePath(geometry, edge.from === edge.to),
        'marker-end': 'url(#graph-arrow)',
        'vector-effect': 'non-scaling-stroke',
      });
      const chevron = element('path', {
        class: 'boundary-direction',
        d: 'M-3 -3 L0 0 L-3 3',
        visibility: 'hidden',
      });
      scene.strokes.push(path);
      scene.chevrons.push(chevron);
      g.append(title, path, chevron);
      edgeLayer.append(g);
      scene.edgeElements.push(g);
    }

    for (const [id, point] of points) {
      const node = byId.get(id);
      const g = element('g', {
        class: 'graph-node',
        role: 'button',
        'aria-pressed': false,
        'aria-label': node.detail ?? node.label,
        tabindex: id === tabId ? 0 : -1,
        'data-id': id,
        transform: `translate(${point.x} ${point.y})`,
      });
      g.style.cursor = 'pointer';
      const title = element('title');
      const roles = [node.initial && 'Initial state', node.terminal && 'Terminal state (no enabled successor)'].filter(Boolean);
      setLabel(title, '', node.detail ?? node.label, roles.length ? ' · ' + roles.join(' · ') : '');
      if (roles.length) labelAttribute(g, 'aria-description', roles.join('. '));
      const hit = element('circle', { class: 'graph-hit', r: RADIUS + 3, fill: 'transparent' });
      const dot = element('circle', {
        class: 'graph-dot',
        r: RADIUS,
        fill: 'var(--node-fill)',
        stroke: 'var(--node-stroke)',
        'stroke-width': 1.6,
        'vector-effect': 'non-scaling-stroke',
      });
      const glyph = element('g');
      scene.glyphs.set(id, glyph);
      glyph.append(
        element('circle', { class: 'node-bloom', r: RADIUS * 1.9, fill: 'url(#node-bloom)', 'pointer-events': 'none' }),
        dot,
      );
      if (node.terminal) glyph.append(element('circle', {
        class: 'terminal-ring', r: RADIUS - 4, fill: 'none',
        stroke: 'var(--node-stroke)', 'stroke-width': 1.4, 'pointer-events': 'none',
      }));
      g.append(title, hit);
      const angle = hasIncoming.has(id) ? 28 : 0;
      if (node.initial) {
        // Approach at an angle when this state also has real incoming edges.
        const entry = element('g', { class: 'initial-marker', 'aria-hidden': true, 'pointer-events': 'none' });
        const leader = element('g', { transform: `rotate(${angle})` });
        leader.append(
          element('path', { d: `M-51 0 H-${RADIUS + 1}`, fill: 'none', stroke: 'var(--text-muted)',
            'stroke-width': 1.6, 'marker-end': 'url(#initial-arrow)' }),
          element('circle', { cx: -51, r: 3.5, fill: 'var(--text)' }),
        );
        const label = element('text', { class: 'initial-label', x: -42, y: angle ? -32 : -9 });
        setLabel(label, 'Initial');
        entry.append(leader, label);
        g.append(entry);
        include(point.x - 60, point.y - (angle ? 43 : 22));
      }
      g.append(glyph);
      include(point.x - RADIUS - 4, point.y - RADIUS - 4);
      include(point.x + RADIUS + 4, point.y + RADIUS + 4);
      const caption = element('text', { class: 'node-caption', y: RADIUS + 15 });
      let halfWidth = 0;
      const lines = captionsById.get(id);
      lines.forEach((line, i) => {
        const span = element('tspan', { x: 0, dy: i ? 13 : 0 });
        const separator = line.indexOf(' = ');
        if (separator > 0) {
          const field = line.slice(0, separator), value = line.slice(separator + 3);
          const label = compactCaption(field, Math.max(10, 19 - value.length));
          const name = element('tspan', { class: 'graph-variable', 'data-declaration': field });
          const literal = element('tspan', { class: 'graph-value', 'data-declaration': line });
          name.textContent = label;
          literal.textContent = compactCaption(value, 19 - label.length);
          span.append(name, ' = ', literal);
          markDeclaration(name);
          markDeclaration(literal);
        } else span.textContent = compactCaption(line);
        halfWidth = Math.max(halfWidth, span.textContent.length * 3.3);
        caption.append(span);
      });
      g.append(caption);
      scene.metrics.set(id, {
        halfWidth, lines: lines.length, initial: node.initial, loop: pairs.has(pairKey(id, id)),
        initialAngle: angle,
        captions: Array.from(caption.children, line => line.textContent),
      });
      include(point.x - halfWidth, point.y + RADIUS + 20 + (lines.length - 1) * 13);
      include(point.x + halfWidth, point.y + RADIUS + 20 + (lines.length - 1) * 13);
      g.addEventListener('pointerenter', () => highlight(id));
      g.addEventListener('pointerleave', () => highlight(null));
      g.addEventListener('focus', () => {
        tabId = id;
        highlight(id);
      });
      g.addEventListener('blur', () => highlight(null));
      g.addEventListener('click', (event) => {
        if (event.detail !== 0 && suppressClick) return;
        const link = event.target.closest('[data-declaration][role=link]');
        if (link) onDeclaration(link.dataset.declaration);
        else (onActivate ?? select)(id);
      });
      g.addEventListener('contextmenu', event => {
        const link = event.target.closest('[data-declaration][role=link]');
        if (!link) return;
        event.preventDefault();
        onDeclaration(link.dataset.declaration, true);
      });
      // Tab through the declarations of the focused state, including multi-line labels.
      g.addEventListener('focusin', () => {
        for (const link of g.querySelectorAll('[data-declaration][role=link]')) link.setAttribute('tabindex', '0');
      });
      g.addEventListener('focusout', event => {
        if (!g.contains(event.relatedTarget))
          for (const link of g.querySelectorAll('[data-declaration]')) link.removeAttribute('tabindex');
      });
      g.addEventListener('keydown', (event) => {
        const link = event.target.closest('[data-declaration][role=link]');
        if (link && ['Enter', 'F12', ' '].includes(event.key)) {
          event.preventDefault();
          onDeclaration(link.dataset.declaration);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          (onActivate ?? select)(id);
        } else if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const ids = [...scene.target.nodes].filter(([, p]) => p[2]).map(([key]) => key);
          let index =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? ids.length - 1
                : (ids.indexOf(id) + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + ids.length) %
                  ids.length;
          scene.nodeElements.get(id).setAttribute('tabindex', '-1');
          const next = scene.nodeElements.get(ids[index]);
          next.setAttribute('tabindex', '0');
          next.focus({ preventScroll: true });
        }
      });
      scene.nodeElements.set(id, g);
      nodeLayer.append(g);
    }
    scene.homeLabels = transitionPositions(scene, null);
    for (const { x, y, width } of scene.homeLabels.values()) {
      include(x - width, y - 8);
      include(x + width, y + 8);
    }
    viewport.replaceChildren(edgeLayer, nodeLayer);
  }

  function overviewGeometry() {
    if (!graph?.nodes.length) return null;
    return {
      bounds: { ...bounds },
      nodes: graph.nodes.map(node => {
        const { x, y } = scene.positions.get(node.id);
        const { captions, initialAngle } = scene.metrics.get(node.id);
        return { ...node, x, y, captions, fullCaptions: captionsById.get(node.id), initialAngle };
      }),
      edges: edges.map((edge, i) => ({
        ...edge, d: edgePath(scene.home.paths[i], edge.from === edge.to), placement: scene.homeLabels.get(i),
      })),
    };
  }

  function markDeclaration(label) {
    if (declarationTargets.has(label.dataset.declaration)) {
      label.setAttribute('role', 'link');
      const [field, value] = label.dataset.declaration.split(' = ');
      labelAttribute(label, 'aria-label', 'Go to declaration of ', ...(value ? [value, ' for ', field] : [field]));
      if (label.closest('.graph-node')?.contains(document.activeElement)) label.setAttribute('tabindex', '0');
    } else {
      label.removeAttribute('role');
      label.removeAttribute('aria-label');
      label.removeAttribute('tabindex');
    }
  }

  function highlight(id) {
    if (!scene) return;
    if (hoveredId !== id) onHover(byId.get(id), captionsById.get(id));
    hoveredId = id;
    hoveredEdge = null;
    tooltip.removeAttribute('data-transition');
    tooltip.hidden = id === null || Boolean(selected);
    if (!tooltip.hidden) {
      const node = byId.get(id);
      setLabel(tooltip, '', captionsById.get(id).join(', '), (node.initial ? ' · Initial' : '') + (node.terminal ? ' · Terminal' : ''));
      positionTooltip();
    }
    svg.classList.toggle('is-focused', id !== null);
    const linked = new Set([id]);
    scene.edges.forEach((edge, index) => {
      const active = edge.from === id || edge.to === id;
      const g = scene.edgeElements[index];
      g.classList.toggle('is-hot', active);
      scene.labels.get(index)?.classList.toggle('is-hot', active);
      if (active) {
        linked.add(edge.from);
        linked.add(edge.to);
      }
    });
    for (const [key, g] of scene.nodeElements) g.classList.toggle('is-hot', linked.has(key));
  }

  function transitionTitle(edge) {
    const route = [captionsById.get(edge.from).join(', '), captionsById.get(edge.to).join(', ')].join(' → ');
    return edge.label ? ['', route + '\n', ...edgeLabelParts(edge)] : ['', route];
  }

  function showTransition(event) {
    const group = !svg.hasAttribute('data-moving') && event.target.closest('.graph-edge');
    const key = group && pairKey(group.dataset.from, group.dataset.to);
    const edge = group && (scene.recorded.get(key) ?? scene.pairs.get(key));
    if (hoveredEdge === edge) return;
    if (hoveredEdge) {
      tooltip.removeAttribute('data-transition');
      tooltip.hidden = true;
    }
    hoveredEdge = edge;
    if (!edge) return;
    setLabel(tooltip, ...transitionTitle(edge));
    tooltip.setAttribute('data-transition', '');
    tooltip.hidden = false;
    const box = host.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    tooltip.style.left = clamp(x - w / 2, 6, box.width - w - 6) + 'px';
    const below = y < h + 16 || (y > box.height / 2 && y + h + 25 < box.height);
    tooltip.style.top = clamp(below ? y + 20 : y - h - 16, 6, box.height - h - 6) + 'px';
  }

  function positionTooltip() {
    if (hoveredEdge || tooltip.hidden || !scene?.positions.has(hoveredId)) return;
    const [px, py] = scene.frame.nodes.get(hoveredId);
    const x = view.x + px * view.k,
      y = view.y + py * view.k;
    const gap = Math.max(6, RADIUS * view.k) + 5;
    const w = tooltip.offsetWidth,
      h = tooltip.offsetHeight;
    tooltip.style.left = clamp(x - w / 2, 6, host.clientWidth - w - 6) + 'px';
    tooltip.style.top = clamp(y - gap - h >= 6 ? y - gap - h : y + gap, 6, host.clientHeight - h - 6) + 'px';
  }

  function prepareLayout() {
    const { width, height } = host.getBoundingClientRect();
    fittedSize = width + '/' + height;
    scene.target = selected
      ? focusedLayout({
          id: selected.id,
          initial: selected.initial,
          edges,
          home: scene.positions,
          captions: captionsById,
          previous: scene.previous,
          showIncoming: scene.showIncoming, showOutgoing: scene.showOutgoing,
          width,
          height,
          route: scene.route,
        })
      : scene.home;
    paintEdgeLabels();
  }

  function paintEdgeLabels() {
    for (const label of scene.labels.values()) label.remove();
    scene.labels.clear();
    const visible = scene.recorded.size ? edges.map(edge => scene.recorded.get(pairKey(edge.from, edge.to)) ?? edge) : edges;
    const positions = selected ? transitionPositions({ ...scene, edges: visible }, selected) : scene.homeLabels;
    for (const [i, { x, y, text }] of positions) {
      const group = scene.edgeElements[i];
      const label = element('text', { class: 'graph-edge-label', x, y, 'dominant-baseline': 'middle' });
      if (visible[i].kind === 'input') setLabel(label, 'Input', text.slice(5));
      else label.textContent = text;
      group.insertBefore(label, group.children[3] ?? null);
      scene.labels.set(i, label);
    }
  }

  function fit(anchor, duration = STEP_MS, previous) {
    fitView = true;
    const { width, height } = host.getBoundingClientRect();
    if (!Number.isFinite(bounds?.left) || !width || !height) return;
    fittedSize = width + '/' + height;
    const center = selected
      ? { x: 0, y: 0 }
      : { x: (bounds.right + bounds.left) / 2, y: (bounds.bottom + bounds.top) / 2 };
    let k;
    if (selected) {
      k = scene.target.scale;
    } else {
      k = clamp(
        Math.min((width - 30) / (bounds.right - bounds.left), (height - 30) / (bounds.bottom - bounds.top)),
        MIN_ZOOM,
        1.2,
      );
    }
    const target = {
      k,
      x: width / 2 - center.x * k,
      y: height / 2 - center.y * k,
    };
    moveCamera(target, anchor, duration, previous);
  }

  function stopCamera() {
    cancelAnimationFrame(animation);
    if (hoveredEdge) {
      hoveredEdge = null;
      tooltip.removeAttribute('data-transition');
      tooltip.hidden = true;
    }
    svg.removeAttribute('data-changing-layout');
    destination = null;
    lastSample = null;
  }

  function moveCamera(target, anchor, duration, previous) {
    const velocities = new Map();
    if (previous && lastSample && performance.now() - lastSample.time < 80) {
      for (const [id, p] of scene.frame.nodes) {
        const old = lastSample.frame.nodes.get(id);
        if (!p[2] || !old[2]) continue;
        const [vx, vy] = screenVelocity(old, lastSample.view, p, view, lastSample.dt);
        if (vx || vy) velocities.set(id, [vx / view.k, vy / view.k]);
      }
    }
    const interruptedSample = lastSample;
    stopCamera();
    if (!anchor || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      svg.removeAttribute('data-moving');
      view = target;
      if (scene && scene.frame !== scene.target) drawFrame(scene.target);
      apply();
      return;
    }
    svg.setAttribute('data-moving', '');
    destination = target;
    const from = scene?.frame,
      to = scene?.target;
    svg.toggleAttribute('data-changing-layout', from !== to);
    const width = host.clientWidth, height = host.clientHeight;
    const walk = previous && walkMotion(from, to, edges, {
      previous: previous.id, selected: selected.id, direction: Math.sign(previous.approach) || 1,
      left: -anchor.x / anchor.k, right: (width - anchor.x) / anchor.k,
      halfWidth: width / (2 * target.k), velocities,
    });
    const overviewScale = selected ? anchor.k : target.k;
    svg.toggleAttribute('data-distant-labels-hidden', !walk && from !== to && overviewScale <= LABEL_MIN_ZOOM);
    const start = performance.now();
    let lastTime = start;
    if (walk) lastSample = interruptedSample;
    const tick = (now) => {
      const progress = clamp((now - start) / duration, 0, 1);
      const t = progress * progress * (3 - 2 * progress);
      const priorView = view;
      view = {
        x: anchor.x + (target.x - anchor.x) * t,
        y: anchor.y + (target.y - anchor.y) * t,
        k: anchor.k + (target.k - anchor.k) * t,
      };
      if (t && from && from !== to) {
        // Interpolate in screen space while the camera itself is changing scale.
        const weight = (t * target.k) / view.k;
        // This tangent starts at the measured velocity and decays to zero at
        // arrival. A second click can redirect a glyph before the first settles.
        const coastTime = duration * progress * (1 - progress) ** 3;
        const frame = t === 1 ? to
          : walk ? walk(weight, -view.x / view.k, (width - view.x) / view.k, coastTime)
          : {
              nodes: new Map([...to.nodes].map(([id, p]) => [id, mix(from.nodes.get(id), p, weight)])),
              paths: to.paths.map((path, i) => mix(from.paths[i], path, weight)),
              tails: from.tails && new Map([...from.tails].map(([i, tails]) =>
                [i, tails.map(path => mix(path, [...to.paths[i].slice(0, 6), 0, 0], weight))])),
            };
        const dt = now - lastTime;
        if (t < 1 && dt > 0) {
          if (walk) lastSample = { frame: scene.frame, view: priorView, dt, time: now };
          const shapes = new Map();
          for (const [id, shape] of from.shapes ?? []) {
            shapes.set(id, { ...shape, scale: 1 + (shape.scale - 1) * (1 - t) });
          }
          if (walk) {
            // Lengthen along travel, then compress briefly as the node arrives.
            const arrival = 0.65;
            const strain = progress < arrival
              ? MAX_STRETCH * Math.sin(Math.PI * progress / arrival)
              : ARRIVAL_SQUASH * Math.sin(Math.PI * (progress - arrival) / (1 - arrival));
            for (const [id, point] of frame.nodes) {
              if (!point[2]) continue;
              const [vx, vy] = screenVelocity(scene.frame.nodes.get(id), priorView, point, view, dt);
              const speed = Math.hypot(vx, vy);
              if (!speed) continue;
              const angle = Math.atan2(vy, vx);
              // Relative speed in on-screen node diameters per second keeps
              // equivalent motion consistent across graph densities and zoom.
              const diametersPerSecond = speed * 1000 / (2 * RADIUS * view.k);
              const amount = strain * Math.min(1, diametersPerSecond / 12);
              // Blend axes in double-angle space: an ellipse facing left and
              // one facing right have the same shape when a step is reversed.
              const prior = shapes.get(id);
              const residual = prior ? Math.log(prior.scale) * (1 - Math.min(1, Math.abs(amount) / MAX_STRETCH)) : 0;
              const axis = 2 * (prior?.angle ?? 0);
              const x = amount * Math.cos(2 * angle) + residual * Math.cos(axis);
              const y = amount * Math.sin(2 * angle) + residual * Math.sin(axis);
              shapes.set(id, { angle: Math.atan2(y, x) / 2, scale: Math.exp(Math.hypot(x, y)) });
            }
          }
          if (shapes.size) frame.shapes = shapes;
        }
        lastTime = now;
        drawFrame(frame, width, height);
      }
      apply();
      if (t < 1) animation = requestAnimationFrame(tick);
      else {
        destination = null;
        lastSample = null;
        svg.removeAttribute('data-moving');
        svg.removeAttribute('data-changing-layout');
      }
    };
    tick(start);
  }

  function drawFrame(frame, width = host.clientWidth, height = host.clientHeight) {
    const lastFrame = scene.frame;
    scene.frame = frame;
    for (const id of lastFrame.shapes?.keys() ?? []) {
      if (!frame.shapes?.has(id)) scene.glyphs.get(id).removeAttribute('transform');
    }
    for (const [id, { angle, scale }] of frame.shapes ?? []) {
      const degrees = angle * 180 / Math.PI;
      scene.glyphs.get(id).setAttribute('transform',
        `rotate(${degrees}) scale(${scale} ${1 / scale}) rotate(${-degrees})`);
    }
    // A remote state can have several boundary ports. Keep paths physically attached
    // to its glyph until it clears the viewport, then separate the offscreen ends.
    const attach = (id, x, y) => {
      const [nx, ny, alpha] = frame.nodes.get(id);
      if (!alpha || (nx === x && ny === y)) return [x, y];
      const sx = nx * view.k + view.x,
        sy = ny * view.k + view.y;
      const outside = Math.max(-sx, sx - width, -sy, sy - height);
      const blend = clamp((outside / view.k - RADIUS) / 48, 0, 1);
      return [nx + (x - nx) * blend, ny + (y - ny) * blend];
    };
    for (const [id, [x, y, alpha]] of frame.nodes) {
      if (frame !== scene.target && alpha === 0 && lastFrame.nodes.get(id)[2] === 0) continue;
      const node = scene.nodeElements.get(id);
      node.setAttribute('transform', `translate(${x} ${y})`);
      if (Boolean(alpha) !== Boolean(lastFrame.nodes.get(id)[2]))
        node.setAttribute('visibility', alpha ? 'visible' : 'hidden');
    }
    frame.paths.forEach((path, i) => {
      const tails = frame.tails?.get(i) ?? [];
      if (!path[6] && !lastFrame.paths[i][6] && !tails.length && !lastFrame.tails?.has(i)) return;
      const group = scene.edgeElements[i], edge = edges[i];
      if (Boolean(path[6] || tails.length) !== Boolean(lastFrame.paths[i][6] || lastFrame.tails?.has(i)))
        group.setAttribute('visibility', path[6] || tails.length ? 'visible' : 'hidden');
      let geometry = path;
      if (!frame.local && path[6]) {
        const [x, y] = attach(edge.from, path[0], path[1]);
        const [u, v] = attach(edge.to, path[4], path[5]);
        geometry = [x, y, path[2] + (x - path[0] + u - path[4]) / 2,
          path[3] + (y - path[1] + v - path[5]) / 2, u, v, path[6], path[7]];
      }
      paintStroke(scene.strokes[i], scene.chevrons[i], geometry, edge);
      // An incompatible port can have two local branches during a walk.
      // Reuse the old branch if a second click arrives before it finishes.
      if (tails.length || lastFrame.tails?.has(i)) {
        const offset = scene.labels.has(i) ? 4 : 3;
        while (group.children.length > offset + tails.length) group.lastElementChild.remove();
        tails.forEach((tail, j) => {
          let branch = group.children[j + offset];
          if (!branch) {
            branch = element('g', { 'aria-hidden': true, 'pointer-events': 'none' });
            branch.append(scene.strokes[i].cloneNode(false), scene.chevrons[i].cloneNode(false));
            group.append(branch);
          }
          paintStroke(branch.firstElementChild, branch.lastElementChild, tail, edge);
        });
      }
    });
  }

  function paintStroke(stroke, arrow, path, edge) {
    const alpha = path[6], direction = path[7];
    if (alpha) stroke.setAttribute('d', edgePath(path, edge.from === edge.to,
      scene.frame.shapes?.get(edge.from), scene.frame.shapes?.get(edge.to)));
    stroke.style.strokeOpacity = alpha;
    const dx = path[2] - path[0], dy = path[3] - path[1];
    const length = direction && alpha ? Math.hypot(dx, dy) : 0;
    arrow.setAttribute('visibility', length > RADIUS + 3 ? 'visible' : 'hidden');
    if (length > RADIUS + 3) {
      const fraction = Math.min(1, 36 / length);
      arrow.setAttribute('transform',
        `translate(${path[0] + dx * fraction} ${path[1] + dy * fraction}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`);
      arrow.style.strokeOpacity = direction * alpha;
    }
  }

  function apply() {
    viewport.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
    if (!scene) return;
    // Size the shared marker in screen pixels at overview scale. Cap its
    // size relative to a node so very dense graphs still show the edge shaft.
    const arrowSize = selected ? 8 : clamp(10 / view.k, 12, RADIUS * 1.65);
    if (scene.arrowSize !== arrowSize) {
      scene.arrowSize = arrowSize;
      arrow.setAttribute('markerWidth', arrowSize);
      arrow.setAttribute('markerHeight', arrowSize);
    }
    const captionOpacity = selected ? 1 : clamp((view.k - LABEL_MIN_ZOOM) / 0.43, 0, 1);
    svg.toggleAttribute('data-captions-hidden', captionOpacity === 0);
    viewport.style.setProperty('--caption-opacity', captionOpacity);
    // Reserve a visible target for small states in the overview.
    const radius = clamp(3 / view.k, RADIUS, RADIUS + 3);
    if (scene.radius !== radius) {
      scene.radius = radius;
      for (const dot of viewport.querySelectorAll('.graph-dot')) dot.setAttribute('r', radius);
      for (const ring of viewport.querySelectorAll('.terminal-ring')) ring.setAttribute('r', radius - 4);
      for (const hit of viewport.querySelectorAll('.graph-hit'))
        hit.setAttribute('r', clamp(6 / view.k, radius + 2, 24));
    }
    positionTooltip();
  }

  function pan(target) {
    fitView = false;
    moveCamera(target, scene?.frame !== scene?.target ? target : null, STEP_MS);
  }

  function zoomAt(factor, x, y, duration) {
    if (selected) return;
    const base = duration ? (destination ?? view) : view;
    const k = clamp(base.k * factor, MIN_ZOOM, MAX_ZOOM);
    const target = { k, x: x - ((x - base.x) * k) / base.k, y: y - ((y - base.y) * k) / base.k };
    fitView = false;
    moveCamera(target, duration ? view : null, duration);
  }
  function zoomBy(factor) {
    zoomAt(factor, host.clientWidth / 2, host.clientHeight / 2, 160);
  }

  function clear() {
    stopCamera();
    viewport.replaceChildren();
    svg.classList.remove('is-focused', 'has-trace');
    svg.dataset.mode = 'overview';
    if (hoveredId !== null) onHover(null);
    graph = selected = scene = bounds = hoveredId = hoveredEdge = null;
    svg.removeAttribute('data-moving');
    tooltip.hidden = true;
    captionsById.clear();
    byId.clear();
    edges = [];
    positions.clear();
    signature = '';
    fitView = true;
    tabId = undefined;
    onBrowse({ graph: null, selected: null, incoming: [], outgoing: [] });
  }

  svg.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      if (selected) return;
      if (event.ctrlKey || event.metaKey) {
        const rect = svg.getBoundingClientRect();
        zoomAt(Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top, 85);
      } else {
        pan({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
      }
    },
    { passive: false },
  );
  svg.addEventListener('pointerdown', (event) => {
    suppressClick = false;
    if (selected || !event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, view };
  });
  svg.addEventListener('pointermove', (event) => {
    if (!drag) showTransition(event);
    if (!drag || drag.id !== event.pointerId) return;
    if (!event.buttons) {
      drag = null;
      return;
    }
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y;
    if (!suppressClick && Math.hypot(dx, dy) < 5) return;
    suppressClick = true;
    svg.setPointerCapture(event.pointerId);
    svg.classList.add('is-panning');
    pan({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
  });
  svg.addEventListener('pointerleave', showTransition);
  function endDrag() {
    drag = null;
    svg.classList.remove('is-panning');
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('dblclick', (event) => {
    if (!selected && !event.target.closest('.graph-node')) fit(view);
  });
  new ResizeObserver(() => {
    const { width, height } = host.getBoundingClientRect();
    if (scene && fitView && fittedSize !== width + '/' + height) {
      prepareLayout();
      fit();
    }
  }).observe(host);
  return {
    render,
    clear,
    fit: () => {
      if (!selected) fit(view);
    },
    zoomBy,
    overview,
    overviewGeometry,
    select,
    markTrace(walk, from, to, index) {
      if (!scene) return;
      svg.classList.toggle('has-trace', Boolean(walk));
      if (scene.walk !== walk) {
        for (const [id, node] of scene.nodeElements)
          node.classList.toggle('outside-trace', Boolean(walk && !walk.valuesByNode.has(id)));
        edges.forEach((edge, i) => scene.edgeElements[i].classList.toggle(
          'outside-trace', Boolean(walk && !walk.hasTransition(edge.from, edge.to)),
        ));
        scene.walk = walk;
      }
      const recorded = new Map();
      function observe(a, b, input) {
        const key = pairKey(a, b);
        if (input?.length && scene.pairs.has(key) && !recorded.has(key))
          recorded.set(key, recordedTransition(scene.pairs.get(key), input));
      }
      if (walk && index != null) {
        const input = walk.inputValues[index];
        observe(from, to, input ?? walk.inputValues[index - 1]);
        const next = index + (input ? 2 : 1);
        observe(to, walk.nodeIds[next], walk.inputValues[next]);
      }
      edges.forEach((edge, i) => {
        const group = scene.edgeElements[i];
        group.classList.toggle('trace-transition', edge.from === from && edge.to === to);
        const key = pairKey(edge.from, edge.to);
        if (recorded.has(key) || scene.recorded.has(key))
          setLabel(group.firstElementChild, ...transitionTitle(recorded.get(key) ?? edge));
      });
      if (recorded.size || scene.recorded.size) {
        scene.recorded = recorded;
        paintEdgeLabels();
      }
    },
    setDeclarationTargets(fields) {
      declarationTargets = fields;
      for (const label of viewport.querySelectorAll('[data-declaration]')) markDeclaration(label);
    },
    markMatches(ids) {
      const matches = new Set(ids);
      svg.classList.toggle('has-code-matches', matches.size > 0);
      if (scene) for (const [id, node] of scene.nodeElements) node.classList.toggle('code-match', matches.has(id));
    },
  };
}

function compactCaption(text, limit = 22) {
  if (text.length <= limit) return text;
  if (limit <= 1) return '…';
  const start = Math.floor((limit - 1) / 2);
  return text.slice(0, start) + '…' + text.slice(text.length - (limit - start - 1));
}

function stateCaptions(nodes) {
  const frequency = new Map();
  const fields = nodes.map((node) => {
    const values = stateValues(node).map((entry) => entry.join(' = '));
    for (const value of values) frequency.set(value, (frequency.get(value) ?? 0) + 1);
    return new Set(values);
  });
  return new Map(
    nodes.map((node, i) => {
      const caption = [];
      let peers = fields.filter((_, j) => j !== i);
      for (const value of [...fields[i]].sort((a, b) => frequency.get(a) - frequency.get(b))) {
        const matching = peers.filter((other) => other.has(value));
        if (!caption.length || matching.length < peers.length) caption.push(value);
        peers = matching;
        if (!peers.length) break;
      }
      return [node.id, caption.length ? caption : [node.label]];
    }),
  );
}

function mergeEdges(edges, known) {
  const merged = new Map();
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    const key = pairKey(edge.from, edge.to);
    const item = merged.get(key) ?? { ...edge, labels: new Set() };
    if (edge.label) item.labels.add(edge.label);
    merged.set(key, item);
  }
  return [...merged.values()].map(({ labels, ...edge }) => ({ ...edge, label: [...labels].join(', ') }));
}

function overviewLayout(nodes, edges, previous, identity, guarded) {
  const count = nodes.length;
  if (count === 2 && guarded) {
    const [left, right] = nodes[1].initial ? [nodes[1], nodes[0]] : nodes;
    return new Map([[identity(left), { x: -25, y: 0 }], [identity(right), { x: 25, y: 0 }]]);
  }
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const links = edges
    .filter((edge) => edge.from !== edge.to)
    .map((edge) => [index.get(edge.from), index.get(edge.to)]);
  const spacing = count <= 4 ? 105 : 62;
  const points = nodes.map((node, i) => {
    const known = previous.get(identity(node));
    if (known) return { ...known };
    const angle = i * 2.399963229728653;
    const radius = spacing * Math.sqrt(i);
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  });
  for (let step = 0, iterations = count > 150 ? 52 : 125; step < iterations && count > 1; step++) {
    const shifts = points.map((p) => ({ x: -p.x * 0.085, y: -p.y * 0.085 }));
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = points[i].x - points[j].x,
          dy = points[i].y - points[j].y;
        const force = (spacing * spacing) / Math.max(1, dx * dx + dy * dy);
        shifts[i].x += dx * force;
        shifts[i].y += dy * force;
        shifts[j].x -= dx * force;
        shifts[j].y -= dy * force;
      }
    }
    for (const [i, j] of links) {
      const dx = points[i].x - points[j].x,
        dy = points[i].y - points[j].y;
      const force = Math.hypot(dx, dy) / spacing;
      shifts[i].x -= dx * force;
      shifts[i].y -= dy * force;
      shifts[j].x += dx * force;
      shifts[j].y += dy * force;
    }
    const temperature = spacing * 0.55 * (1 - step / iterations);
    for (let i = 0; i < count; i++) {
      const shift = shifts[i],
        ratio = Math.min(1, temperature / Math.max(1, Math.hypot(shift.x, shift.y)));
      points[i].x += shift.x * ratio;
      points[i].y += shift.y * ratio;
    }
  }
  // Dense transitions pull the force layout together. Reserve a distinct hit area
  // for every state; dense regions settle into a compact triangular grid.
  const distance = 50;
  const cells = new Set();
  const rowHeight = (Math.sqrt(3) * distance) / 2;
  for (let i = 0; i < points.length; i++) {
    // Pack the force layout before snapping. Captions set the final cell size.
    const ideal = { x: points[i].x * 0.5, y: points[i].y * 0.5 };
    const row = Math.round(ideal.y / rowHeight);
    const col = Math.round(ideal.x / distance - row / 2);
    let best;
    for (let ring = 0; !best; ring++) {
      for (let dr = -ring; dr <= ring; dr++) {
        const lo = Math.max(-ring, -dr - ring),
          hi = Math.min(ring, -dr + ring);
        for (let dc = lo; dc <= hi; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc), Math.abs(dc + dr)) !== ring) continue;
          const r = row + dr,
            c = col + dc,
            key = r + ',' + c;
          if (cells.has(key)) continue;
          const x = (c + r / 2) * distance,
            y = r * rowHeight;
          const cost = (ideal.x - x) ** 2 + (ideal.y - y) ** 2;
          if (!best || cost < best.cost) best = { x, y, key, cost };
        }
      }
    }
    cells.add(best.key);
    points[i] = { x: best.x, y: best.y };
  }
  return new Map(nodes.map((node, i) => [identity(node), points[i]]));
}

function mix(a, b, t) {
  return b.map((v, i) => a[i] + (v - a[i]) * t);
}

// Each edge retains its directed endpoints, quadratic control point and opacities.
function edgeGeometry(a, b, reverse, obstacles, alpha, outside) {
  if (a === b) return [a.x, a.y, a.x, a.y, a.x, a.y, alpha, outside];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / length,
    ny = dx / length;
  // A straight edge through an intervening state would imply a different transition.
  // Score quadratic arcs at each intervening center's projection onto the chord.
  const projected = [];
  for (const p of obstacles) {
    if (p === a || p === b) continue;
    const px = p.x - a.x,
      py = p.y - a.y;
    const t = (px * dx + py * dy) / (length * length);
    const offset = px * nx + py * ny;
    if (t > 0 && t < 1 && Math.abs(offset) < 130) projected.push({ weight: 2 * t * (1 - t), offset });
  }
  // Reciprocal transitions bow to opposite sides in their respective directions.
  const bends = reverse ? [24, 64, 112, 192] : [0, 64, -64, 112, -112, 192, -192];
  let bend = bends[0],
    best = Infinity;
  for (const candidate of bends) {
    let collisions = 0;
    for (const { weight, offset } of projected)
      if (Math.abs(offset - candidate * weight) < RADIUS + 8) collisions++;
    if (collisions < best) {
      best = collisions;
      bend = candidate;
    }
    if (!best) break;
  }
  const c = { x: (a.x + b.x) / 2 + nx * bend, y: (a.y + b.y) / 2 + ny * bend };
  return [a.x, a.y, c.x, c.y, b.x, b.y, alpha, outside];
}

function screenVelocity(a, oldView, b, view, dt) {
  return [(b[0] * view.k + view.x - a[0] * oldView.k - oldView.x) / dt,
    (b[1] * view.k + view.y - a[1] * oldView.k - oldView.y) / dt];
}

// Distance to an area-preserving ellipse along the edge's tangent.
function rimFactor(shape, dx, dy) {
  if (!shape) return 1;
  const angle = Math.atan2(dy, dx) - shape.angle;
  return 1 / Math.hypot(Math.cos(angle) / shape.scale, Math.sin(angle) * shape.scale);
}
function edgePath([ax, ay, cx, cy, bx, by], self, fromShape, toShape) {
  if (self) {
    const a = rimFactor(fromShape, -10, -15), b = rimFactor(toShape, 10, -16);
    return `M${ax - 10*a} ${ay - 15*a} C${ax - 27} ${ay - 47} ${ax + 27} ${ay - 47} ${ax + 10*b} ${ay - 16*b}`;
  }
  const a = { x: ax, y: ay },
    b = { x: bx, y: by },
    c = { x: cx, y: cy };
  function toward(p, r, shape) {
    const vx = c.x - p.x,
      vy = c.y - p.y,
      s = Math.min(1, r * rimFactor(shape, vx, vy) / Math.max(1, Math.hypot(vx, vy)));
    return { x: p.x + vx * s, y: p.y + vy * s };
  }
  const start = toward(a, RADIUS + 1, fromShape),
    end = toward(b, RADIUS + 2, toShape);
  return `M${start.x} ${start.y} Q${c.x} ${c.y} ${end.x} ${end.y}`;
}

function pairKey(a, b) {
  return a + '\0' + b;
}
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
function element(name, attrs = {}) {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

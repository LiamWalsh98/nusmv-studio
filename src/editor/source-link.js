import { MouseTargetType } from 'monaco-editor/editor/common/standalone/standaloneEnums.js';
import { stateValues } from '../graph/state-values.js';

export function createSourceLink(editor, graphView, languageService) {
  let graph = null,
    selected = null,
    worker,
    request = 0;
  let records = [],
    states = new Map(),
    hover,
    caret,
    caption = [],
    hoveredNode = null,
    hoveredCaption = [];
  const selectedMarks = editor.createDecorationsCollection();
  const hoverMarks = editor.createDecorationsCollection();
  const active = () => graph && graph.kind !== 'structure';
  let targets;
  function clear() {
    targets = undefined;
    graphView.setDeclarationTargets(new Set());
    records = [];
    hover = undefined;
    caret = editor.getPosition();
    graphView.markMatches([]);
    selectedMarks.clear();
    hoverMarks.clear();
    hoveredNode = null;
    hoveredCaption = [];
    request++;
  }
  function decorate(collection, node, fields, inlineClassName) {
    const values = active() && node && states.get(node.id);
    if (!values) {
      collection.clear();
      return;
    }
    const exact = records.filter((r) => r.value !== null && values.get(r.field) === r.value);
    const ranges = new Map();
    const model = editor.getModel();
    const distinguishing = exact.filter((r) => fields.includes(r.field + ' = ' + r.value));
    const references = distinguishing.length
      ? distinguishing
      : exact.length
        ? exact
        : records.filter((r) => r.value === null && values.has(r.field));
    for (const r of references) {
      const a = model.getPositionAt(r.start),
        b = model.getPositionAt(r.end);
      ranges.set(r.start + ':' + r.end, {
        range: {
          startLineNumber: a.lineNumber,
          startColumn: a.column,
          endLineNumber: b.lineNumber,
          endColumn: b.column,
        },
        options: { inlineClassName },
      });
    }
    collection.set([...ranges.values()]);
  }
  function highlightSelected() {
    decorate(selectedMarks, selected, caption, 'linked-valuation');
  }
  function underlineHovered() {
    decorate(hoverMarks, hoveredNode, hoveredCaption, 'hovered-valuation');
  }
  function match(position) {
    if (!active() || !position) {
      graphView.markMatches([]);
      return;
    }
    const offset = editor.getModel().getOffsetAt(position);
    const hits = records.filter((r) => r.start <= offset && offset < r.end);
    const predicates = hits.some((r) => r.value !== null) ? hits.filter((r) => r.value !== null) : hits;
    const ids = [];
    if (predicates.length)
      for (const [id, values] of states) {
        if (
          predicates.some((r) => (r.value === null ? values.has(r.field) : values.get(r.field) === r.value))
        )
          ids.push(id);
      }
    graphView.markMatches(ids);
  }
  function index() {
    clear();
    if (!active()) return;
    if (!worker) {
      worker = new Worker('source-link.worker.js', { name: 'NuSMV source links' });
      worker.onmessage = ({ data }) => {
        if (data.id !== request || !active()) return;
        records = data.records;
        highlightSelected();
        underlineHovered();
        match(hover ?? caret);
      };
    }
    states = new Map(graph.nodes.map((n) => [n.id, new Map(stateValues(n))]));
    const fields = new Set();
    for (const values of states.values()) for (const field of values.keys()) fields.add(field);
    const model = editor.getModel();
    const version = model.getVersionId();
    const ticket = request;
    const names = [...fields];
    worker.postMessage({ id: ticket, text: model.getValue(), fields: names });
    languageService.graphDeclarations(model, names).then(ranges => {
      if (ticket !== request || editor.getModel() !== model || model.getVersionId() !== version) return;
      targets = { model, version, ranges };
      graphView.setDeclarationTargets(new Set(ranges.keys()));
    });
  }
  editor.onMouseMove((event) => {
    const pos = event.target.type === MouseTargetType.CONTENT_TEXT ? event.target.position : null;
    if (pos && hover && pos.equals(hover)) return;
    hover = pos;
    if (active()) match(hover ?? caret);
  });
  editor.onMouseLeave(() => {
    hover = undefined;
    if (active()) match(caret);
  });
  editor.onDidChangeCursorPosition(({ position }) => {
    caret = position;
    if (active()) match(position);
  });
  return {
    async goToDeclaration(key, contextMenu) {
      const snapshot = targets;
      const target = snapshot?.ranges.get(key);
      if (!target || (contextMenu && !(await contextMenu()))) return;
      const {model, version} = snapshot;
      if (snapshot !== targets || model !== editor.getModel() || version !== model.getVersionId()) return;
      const range = { startLineNumber: target.start.line + 1, startColumn: target.start.character + 1,
        endLineNumber: target.end.line + 1, endColumn: target.end.character + 1 };
      editor.setSelection(range);
      editor.revealRangeInCenterIfOutsideViewport(range);
      editor.focus();
    },
    setGraph(next) {
      if (graph === next) return;
      graph = next;
      states.clear();
      index();
    },
    select(node, fields = []) {
      caption = fields;
      selected = node;
      graphView.markMatches([]);
      highlightSelected();
    },
    hover(node, fields = []) {
      hoveredNode = node;
      hoveredCaption = fields;
      underlineHovered();
    },
  };
}

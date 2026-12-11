// Each open model owns its idle timer. Explicit completion shares the same
// parsed revision and can run before that timer fires.
export const EDIT_IDLE_MS = 600;

export function createLanguageService(reportDiagnostics, makeWorker = () =>
  new Worker('completion.worker.js', { name: 'NuSMV language service' })) {
  let worker;
  let sequence = 0;
  const requests = new Map();
  const analyses = new WeakMap();

  function finish(id, result) {
    const pending = requests.get(id);
    if (!pending) return;
    requests.delete(id);
    pending.subscription?.dispose();
    pending.resolve(result);
  }

  function request(model, operation, payload, token) {
    if (!worker) {
      worker = makeWorker();
      worker.onmessage = ({ data }) => {
        if (data.error) console.error('NuSMV language service:', data.error);
        finish(data.id, data);
      };
      worker.onerror = (event) => {
        console.error('NuSMV language worker:', event.message);
        worker.terminate();
        worker = undefined;
        for (const id of requests.keys()) finish(id);
      };
    }
    const uri = model.uri.toString();
    const id = ++sequence;
    return new Promise((resolve) => {
      requests.set(id, { uri, resolve, subscription: token?.onCancellationRequested(() => finish(id)) });
      worker.postMessage({ id, operation, uri, revision: model.getVersionId(), text: model.getValue(), ...payload });
    });
  }

  function observe(model) {
    let timer;
    function schedule() {
      clearTimeout(timer);
      analyses.get(model)?.resolve();
      const pending = Promise.withResolvers();
      analyses.set(model, pending);
      const revision = model.getVersionId();
      timer = setTimeout(async () => {
        let tokens;
        try {
          const result = await request(model, 'analyze');
          if (!model.isDisposed() && model.getVersionId() === revision) {
            if (result?.diagnostics) reportDiagnostics(model, result.diagnostics);
            tokens = result?.tokens;
          }
        } finally {
          pending.resolve(tokens);
        }
      }, EDIT_IDLE_MS);
    }
    schedule();
    model.onDidChangeContent(schedule);
    model.onWillDispose(() => {
      clearTimeout(timer);
      analyses.get(model)?.resolve();
      analyses.delete(model);
      const uri = model.uri.toString();
      for (const [id, pending] of requests) if (pending.uri === uri) finish(id);
      worker?.postMessage({ operation: 'close', uri });
    });
  }

  function requestAt(model, operation, position, token) {
    return request(model, operation, { position: { line: position.lineNumber - 1, character: position.column - 1 } }, token);
  }

  async function complete(model, position, token) {
    const result = await requestAt(model, 'complete', position, token);
    return result?.items ?? [];
  }

  async function declaration(model, position, token) {
    if (token.isCancellationRequested) return;
    const revision = model.getVersionId();
    const result = await requestAt(model, 'declaration', position, token);
    if (!token.isCancellationRequested && !model.isDisposed() && model.getVersionId() === revision)
      return result?.location;
  }

  async function graphDeclarations(model, fields) {
    return (await request(model, 'graphDeclarations', {fields}))?.declarations ?? new Map();
  }

  return { observe, complete, declaration, graphDeclarations, referenceTokens: model => analyses.get(model)?.promise };
}

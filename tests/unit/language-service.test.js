import test from 'node:test';
import assert from 'node:assert/strict';
import { createLanguageService } from '../../src/editor/language-service.js';

function fakeModel(uri) {
  let text = '';
  let revision = 1;
  let disposed = false;
  let changed, close;
  return {
    uri, getVersionId: () => revision, getValue: () => text, isDisposed: () => disposed,
    onDidChangeContent(listener) { changed = listener; },
    onWillDispose(listener) { close = listener; },
    edit(value) { text = value; revision++; changed(); },
    dispose() { close(); disposed = true; },
  };
}

test('edits debounce per tab, explicit completion is immediate, and stale replies stay out of the editor', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = [];
  const diagnostics = [];
  const worker = { postMessage: message => messages.push(message) };
  const service = createLanguageService((m, d) => diagnostics.push([m.uri, d]), () => worker);
  const a = fakeModel('inmemory://models/a');
  const b = fakeModel('inmemory://models/b');
  service.observe(a);
  service.observe(b);
  a.edit('MODULE m');
  t.mock.timers.tick(400);
  a.edit('MODULE main');
  t.mock.timers.tick(199);
  assert.equal(messages.length, 0);
  const completion = service.complete(a, { lineNumber: 1, column: 12 });
  assert.equal(messages[0].operation, 'complete');
  worker.onmessage({ data: { id: messages[0].id, items: [{ label: 'main' }] } });
  assert.deepEqual(await completion, [{ label: 'main' }]);
  t.mock.timers.tick(1);
  assert.equal(messages[1].uri, b.uri);
  t.mock.timers.tick(399);
  assert.equal(messages.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual([messages[2].uri, messages[2].text], [a.uri, 'MODULE main']);
  a.edit('MODULE main\n');
  worker.onmessage({ data: { id: messages[2].id, diagnostics: ['outdated'] } });
  worker.onmessage({ data: { id: messages[1].id, diagnostics: ['current'] } });
  await Promise.resolve();
  assert.deepEqual(diagnostics, [[b.uri, ['current']]]);
  t.mock.timers.tick(600);
  const last = messages.at(-1);
  assert.equal(last.text, 'MODULE main\n');
  a.dispose();
  assert.deepEqual(messages.at(-1), { uri: a.uri, operation: 'close' });
  worker.onmessage({ data: { id: last.id, diagnostics: ['after close'] } });
  b.edit('discarded');
  b.dispose();
  const count = messages.length;
  t.mock.timers.tick(600);
  await Promise.resolve();
  assert.equal(messages.length, count);
  assert.deepEqual(diagnostics, [[b.uri, ['current']]]);
});

test('semantic requests share each tab’s debounced analysis and drop superseded colors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = [];
  const worker = { postMessage: message => messages.push(message) };
  const service = createLanguageService(() => {}, () => worker);
  const a = fakeModel('inmemory:///a/model.smv');
  const b = fakeModel('inmemory:///b/model.smv');
  service.observe(a);
  service.observe(b);
  const old = service.referenceTokens(a);
  a.edit('MODULE main');
  assert.equal(await old, undefined);
  const pending = service.referenceTokens(a);
  const second = service.referenceTokens(a);
  assert.equal(messages.length, 0);
  t.mock.timers.tick(600);
  const tokens = Uint32Array.of(1, 2, 3, 0, 0);
  const requests = messages.filter(message => message.uri === a.uri && message.operation === 'analyze');
  assert.equal(requests.length, 1);
  const [current] = requests;
  worker.onmessage({ data: { id: current.id, tokens, diagnostics: [] } });
  assert.deepEqual(await Promise.all([pending, second]), [tokens, tokens]);
  const closed = service.referenceTokens(b);
  b.dispose();
  assert.equal(await closed, undefined);
  assert.deepEqual(await service.referenceTokens(a), tokens);
});

test('navigation uses the current buffer immediately and ignores stale or cancelled lookups', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = [];
  const worker = { postMessage: message => messages.push(message) };
  const service = createLanguageService(() => {}, () => worker);
  const model = fakeModel('inmemory:///nav.smv');
  service.observe(model);
  model.edit('MODULE main');
  const position = { lineNumber: 1, column: 8 };
  let cancel;
  const token = { onCancellationRequested(fn) { cancel = fn; return {dispose() {}}; } };
  const first = service.declaration(model, position, token);
  assert.deepEqual(messages[0].position, {line: 0, character: 7});
  assert.equal(messages[0].text, 'MODULE main');
  model.edit('-- edit while lookup is in flight\nMODULE main');
  worker.onmessage({data: {id: messages[0].id, location: 'stale'}});
  assert.equal(await first, undefined);
  const second = service.declaration(model, position, token);
  cancel();
  worker.onmessage({data: {id: messages[1].id, location: 'late'}});
  assert.equal(await second, undefined);
  model.dispose();
});

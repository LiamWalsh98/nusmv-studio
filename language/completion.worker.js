import { URI } from 'langium';
import { declarationAt, graphDeclarations, referencesAt } from './nusmv-navigation.ts';
import { formatDocument } from './nusmv-format.ts';
import { prepareRename, renameSymbol } from './nusmv-rename.ts';
import { referenceTokens } from './nusmv-semantic-tokens.ts';
import { createCompletionServices } from './nusmv-module.ts';

const services = createCompletionServices();
const workspace = services.shared.workspace;
const buffers = new Map();
const queue = [];
let busy = false;

async function handle({ operation, uri: key, revision, text, position, fields, includeDeclaration, newName, options }) {
  const uri = URI.parse(key);
  if (operation === 'close') {
    buffers.delete(key);
    if (workspace.LangiumDocuments.hasDocument(uri)) await workspace.DocumentBuilder.update([], [uri]);
    return;
  }
  let buffer = buffers.get(key);
  if (buffer?.revision !== revision) {
    const document = workspace.LangiumDocumentFactory.fromString(text, uri);
    buffer = { revision, document };
    buffers.set(key, buffer);
  }
  const { document } = buffer;
  if (!buffer.built) {
    workspace.LangiumDocuments.deleteDocument(uri);
    workspace.LangiumDocuments.addDocument(document);
    await workspace.DocumentBuilder.build([document], { validation: false });
    buffer.built = true;
  }
  if (operation === 'declaration') return { location: declarationAt(document, position) };
  if (operation === 'references') return { ranges: referencesAt(document, position, includeDeclaration) };
  if (operation === 'prepareRename') return prepareRename(document, position);
  if (operation === 'rename') return renameSymbol(document, position, newName, services);
  if (operation === 'format') return formatDocument(document, services.parser.LangiumParser, options);
  if (operation === 'graphDeclarations') return { declarations: graphDeclarations(document, fields, services.parser.LangiumParser) };
  if (operation === 'analyze') {
    const diagnostics = await services.validation.DocumentValidator.validateDocument(document, {
      categories: ['built-in', 'fast'], stopAfterParsingErrors: true, stopAfterLexingErrors: true,
    });
    return { diagnostics, tokens: referenceTokens(document.parseResult.value) };
  }
  const result = await services.lsp.CompletionProvider.getCompletion(document, {
    textDocument: { uri: key }, position,
  });
  return { items: result?.items ?? [] };
}

self.onmessage = async ({ data }) => {
  // Discard queued work for superseded revisions of this particular tab.
  for (let i = queue.length - 1; i >= 0; i--) {
    const waiting = queue[i];
    if (waiting.uri === data.uri && (data.operation === 'close' || waiting.revision < data.revision)) {
      self.postMessage({ id: waiting.id });
      queue.splice(i, 1);
    }
  }
  queue.push(data);
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const request = queue.shift();
      try {
        const result = await handle(request);
        if (request.operation !== 'close') self.postMessage({ id: request.id, ...result }, result?.tokens ? [result.tokens.buffer] : []);
      } catch (error) {
        self.postMessage({ id: request.id, error: String(error) });
      }
    }
  } finally {
    busy = false;
  }
};

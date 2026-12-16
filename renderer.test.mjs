import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyRenderer } from './scripts/verify-renderer.mjs';

// No artwork or license key is needed to exercise the release checks.
async function renderer(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-renderer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const file of [
    'index.html', 'editor.css', 'editor.js', 'editor.worker.js',
    'completion.worker.js', 'source-link.worker.js',
    'monaco-vim-LICENSE', 'monaco-vim-LICENSE.codemirror.txt',
  ]) await writeFile(path.join(dir, file), 'test');
  return dir;
}

test('rejects standalone icon data and source maps before staging a release', async t => {
  const dir = await renderer(t);
  await verifyRenderer(dir, 'lucide');
  for (const file of ['icon.svg', 'motion.json', 'editor.js.map', 'contours-ABC.svg', 'codicon-ABC.ttf']) {
    await writeFile(path.join(dir, file), 'unexpected data');
    await assert.rejects(verifyRenderer(dir, 'lucide'), /Unexpected renderer file/);
    await rm(path.join(dir, file));
  }
  for (const text of ['assets/icons/test.svg', '//# sourceMappingURL=data:', 'JIGGICONS_LICENSE_KEY']) {
    await writeFile(path.join(dir, 'editor.js'), text);
    await assert.rejects(verifyRenderer(dir, 'lucide'), /icon reference|credential/);
  }
});

test('only the licensed editor can ship motion data and it must include the notice', async t => {
  const dir = await renderer(t);
  await writeFile(path.join(dir, 'editor.js'), 'data-rig-layer');
  await assert.rejects(verifyRenderer(dir, 'lucide'), /Unexpected icon set/);
  await assert.rejects(verifyRenderer(dir, 'jiggicons'), /Missing renderer files: Jiggicons-LICENSE/);
  await writeFile(path.join(dir, 'Jiggicons-LICENSE.md'), 'test');
  await verifyRenderer(dir, 'jiggicons');
  await writeFile(path.join(dir, 'editor.worker.js'), 'data-rig-layer');
  await assert.rejects(verifyRenderer(dir, 'jiggicons'), /misplaced motion data/);
});

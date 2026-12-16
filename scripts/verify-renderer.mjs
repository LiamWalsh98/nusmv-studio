import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

// The release script stages this entire directory. Reject unexpected files
// before uploading anything, including icon caches, loose SVGs and source maps.
export async function verifyRenderer(directory, set) {
  if (!['lucide', 'jiggicons'].includes(set)) throw Error('Expected lucide or jiggicons');
  const licensed = set === 'jiggicons';
  const expected = new Set([
    'index.html', 'editor.css', 'editor.js', 'editor.worker.js',
    'completion.worker.js', 'source-link.worker.js',
    'monaco-vim-LICENSE', 'monaco-vim-LICENSE.codemirror.txt',
  ]);
  if (licensed) expected.add('Jiggicons-LICENSE.md');
  const key = process.env.JIGGICONS_LICENSE_KEY;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const { name } = entry;
    if (!entry.isFile()) throw Error('Unexpected renderer entry: ' + name);
    const bytes = await readFile(path.join(directory, name));
    if (bytes.includes('JIGGICONS_LICENSE_KEY') || (key && bytes.includes(key))) {
      throw Error('License credential in renderer: ' + name);
    }
    if (/^codicon-[A-Z0-9]+\.ttf$/.test(name)) {
      const editor = import.meta.resolve('monaco-editor/editor/editor.api.js');
      const font = await readFile(new URL('../base/browser/ui/codicons/codicon/codicon.ttf', editor));
      if (bytes.equals(font)) continue;
    }
    if (/^contours-[A-Z0-9]+\.svg$/.test(name)) {
      const pattern = await readFile(new URL('../ui/assets/contours.svg', import.meta.url), 'utf8');
      if (bytes.toString().replaceAll('\r\n', '\n') === pattern.replaceAll('\r\n', '\n')) continue;
    }
    if (!expected.delete(name)) throw Error('Unexpected renderer file: ' + name);
    if (bytes.includes('assets/icons/') || bytes.includes('sourceMappingURL=data:')) {
      throw Error('External icon reference or embedded source map in ' + name);
    }
    if (bytes.includes('data-rig-layer') !== (licensed && name === 'editor.js')) {
      throw Error('Unexpected icon set or misplaced motion data in ' + name);
    }
  }
  if (expected.size) throw Error('Missing renderer files: ' + [...expected].join(', '));
}

if (import.meta.main) {
  const [, , set, directory = 'dist/ui'] = process.argv;
  await verifyRenderer(directory, set);
  console.log('Verified bundled ' + set + ' renderer in ' + directory);
}

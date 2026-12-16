import { iconSet, loadIcons } from './icon-motion.js';
import { verifyRenderer } from './verify-renderer.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { applyPatch } from 'diff';
import { cp, mkdir, rm, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const out = 'dist/ui';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp('src/editor/index.html', path.join(out, 'index.html'));
if (iconSet === 'jiggicons') {
  const pkg = fileURLToPath(import.meta.resolve('jiggicons/package.json'));
  await cp(path.join(path.dirname(pkg), 'LICENSE.md'), path.join(out, 'Jiggicons-LICENSE.md'));
}
const vimPackage = path.dirname(fileURLToPath(import.meta.resolve('monaco-vim/package.json')));
for (const file of ['LICENSE', 'LICENSE.codemirror.txt']) await cp(path.join(vimPackage, file), path.join(out, 'monaco-vim-' + file));
await build({
  alias: {
    'studio-icon-motion': path.resolve(iconSet === 'jiggicons' ? 'src/editor/icon-motion.js' : 'src/editor/static-icon-motion.js'),
    'monaco-vim': path.join(vimPackage, 'src/index.ts'),
    'monaco-editor/esm/vs/editor/editor.api': 'monaco-editor/editor/editor.api.js',
    'monaco-editor/esm/vs/editor/common/commands/shiftCommand': 'monaco-editor/editor/common/commands/shiftCommand.js',
  },
  entryPoints: [
    { in: 'src/editor/start.js', out: 'editor' },
    'src/editor/language/completion.worker.js',
    'src/editor/language/source-link.worker.js',
    'node_modules/monaco-editor/esm/vs/editor/editor.worker.js',
  ],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outdir: out,
  entryNames: '[name]',
  plugins: [
    {
      name: 'studio-icons',
      setup(build) {
        build.onResolve({ filter: /^studio-icon-data$/ }, () => ({ path: 'icons', namespace: 'studio' }));
        build.onLoad({ filter: /^icons$/, namespace: 'studio' }, async () => ({
          contents: JSON.stringify(await loadIcons()), loader: 'json',
        }));
      },
    },
    {
      name: 'vim-key-replay',
      setup(build) {
        // Upstream noremap only handles a single built-in command. Imported
        // mappings also need literal insertion and nonrecursive key sequences.
        build.onLoad({ filter: /(keymap_vim|cm_adapter)\.ts$/ }, async ({ path: source }) => {
          const original = await readFile(source, 'utf8');
          const name = source.endsWith('cm_adapter.ts') ? 'adapter' : 'keymap';
          const patch = await readFile(new URL('./patches/monaco-vim-' + name + '.patch', import.meta.url), 'utf8');
          const contents = applyPatch(original, patch);
          if (!contents) throw Error('The Vim key replay patch does not match the installed monaco-vim version.');
          return { contents, loader: 'ts', resolveDir: path.dirname(source) };
        });
      },
    },
    {
      name: 'monaco-sanitizer',
      setup(build) {
        build.onResolve({ filter: /dompurify\/dompurify\.js$/ }, () => ({
          path: fileURLToPath(import.meta.resolve('dompurify')),
        }));
      },
    },
  ],
  loader: { '.ttf': 'file', '.svg': 'file' },
  minify: true,
  logLevel: 'info',
});
await verifyRenderer(out, iconSet);

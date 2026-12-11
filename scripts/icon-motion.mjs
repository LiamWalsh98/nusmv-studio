import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Only fetch the artwork Studio uses. The CLI reads the developer's licence
// locally. Its credentials and downloaded component sources stay out of git.
export const iconIds = [
  'add', 'arrow-down-to-line', 'arrow-enter', 'arrow-exit', 'arrow-loop',
  'arrow-reset', 'arrow-right', 'arrow-step-out', 'arrow-sync', 'braces-variable',
  'checkmark', 'checkmark-circle', 'chevron-left', 'chevron-right', 'day-night',
  'dismiss', 'dismiss-circle', 'document-add', 'document-text', 'engine',
  'error-circle', 'flowchart', 'folder', 'folder-add', 'folder-open',
  'info', 'keyboard', 'link', 'open', 'palette',
  'panel-bottom', 'panel-left', 'play', 'rocket', 'save',
  'save-edit', 'settings', 'stop', 'subtract', 'terminal',
  'timeline', 'warning', 'weather-moon', 'weather-sunny', 'window',
  'zoom-fit', 'zoom-in', 'zoom-out',
];
const directory = 'ui/jiggicons';
const missing = iconIds.filter(id => !existsSync(directory + '/' + id + '.js'));
if (missing.length || !existsSync(directory + '/index.js')) {
  const cli = fileURLToPath(new URL('bin/jiggicons.js', import.meta.resolve('jiggicons/package.json')));
  execFileSync(process.execPath, [cli, 'add', ...iconIds, '--format', 'js', '--variants', 'outline', '--dir', directory], { stdio: 'inherit' });
}

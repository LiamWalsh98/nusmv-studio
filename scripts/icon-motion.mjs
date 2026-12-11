import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Studio control names are stable across both icon sets.
const lucideNames = {
  add: 'plus', 'arrow-down-to-line': 'arrow-down-to-line', 'arrow-enter': 'corner-down-left',
  'arrow-exit': 'log-out', 'arrow-loop': 'repeat-1', 'arrow-reset': 'rotate-ccw',
  'arrow-right': 'arrow-right', 'arrow-step-out': 'arrow-up-from-line', 'arrow-sync': 'refresh-cw',
  'braces-variable': 'braces', 'checkmark-circle': 'circle-check', checkmark: 'check',
  'chevron-left': 'chevron-left', 'chevron-right': 'chevron-right', 'day-night': 'sun-moon',
  'dismiss-circle': 'circle-x', dismiss: 'x', 'document-add': 'file-plus', 'document-text': 'file-text',
  engine: 'cpu', 'error-circle': 'circle-exclamation-point', flowchart: 'workflow', 'folder-add': 'folder-plus',
  'folder-open': 'folder-open', folder: 'folder', info: 'info', keyboard: 'keyboard', link: 'link',
  open: 'external-link', palette: 'palette', 'panel-bottom': 'panel-bottom', 'panel-left': 'panel-left',
  play: 'play', rocket: 'rocket', save: 'save', 'save-edit': 'file-pen', settings: 'settings',
  stop: 'square', subtract: 'minus', terminal: 'terminal', timeline: 'list-tree', warning: 'triangle-exclamation-point',
  'weather-moon': 'moon', 'weather-sunny': 'sun', window: 'app-window', 'zoom-fit': 'scan',
  'zoom-in': 'zoom-in', 'zoom-out': 'zoom-out',
};

export const iconSet = process.env.STUDIO_ICON_SET || 'lucide';

export async function writeIcons(directory) {
  if (iconSet === 'lucide') {
    const { icons } = JSON.parse(await readFile(fileURLToPath(import.meta.resolve('@iconify-json/lucide/icons.json')), 'utf8'));
    for (const [name, symbol] of Object.entries(lucideNames)) {
      if (!icons[symbol]) throw Error('Missing Lucide icon: ' + symbol);
      await writeFile(path.join(directory, name + '.svg'),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${icons[symbol].body}</svg>`);
    }
    await copyFile('runtime/licenses/Lucide.txt', path.join(directory, 'LICENSE.txt'));
    return;
  }
  if (iconSet !== 'jiggicons') throw Error('STUDIO_ICON_SET must be lucide or jiggicons');
  const ids = Object.keys(lucideNames);
  const cache = 'ui/jiggicons';
  if (![...ids, 'index'].every(id => existsSync(path.join(cache, id + '.js')))) {
    const cli = fileURLToPath(new URL('bin/jiggicons.js', import.meta.resolve('jiggicons/package.json')));
    execFileSync(process.execPath, [cli, 'add', ...ids, '--format', 'js', '--variants', 'outline', '--dir', cache], {stdio: 'inherit'});
  }
  const {toSvg} = await import('jiggicons');
  for (const id of ids) {
    const {default: icon} = await import('../ui/jiggicons/' + id + '.js');
    await writeFile(path.join(directory, id + '.svg'), toSvg(icon, {variant: 'outline'}));
  }
}

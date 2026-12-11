import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Arch, Platform, build } from 'electron-builder';

// The ZIP and the disk images must contain the same application bundle.
if (process.platform !== 'darwin') process.exit(0);
const output = path.resolve('release/distribution');
const app = path.join(output, 'mac-arm64/NuSMV Studio.app');
const arrow = await readFile(path.join(app, 'Contents/Resources/app/dist/ui/assets/icons/arrow-right.svg'), 'utf8');
const scratch = await mkdtemp(path.join(output, '.dmg-'));
const themes = {
  Light: { paper: '#f4f7f6', dot: '#cdd9d5', card: '#fbfcfc', edge: '#d1dfda', ink: '#087e69' },
  Dark: { paper: '#151b1a', dot: '#32413d', card: '#b6c7c1', edge: '#70857d', ink: '#47c7a8' },
};

function background(theme, scale) {
  const dots = [];
  for (let y = 8; y < 300; y += 16) {
    for (let x = 8; x < 600; x += 16) dots.push(`<circle cx="${x}" cy="${y}" r="1"/>`);
  }
  // Finder uses black filenames on custom pictures, including the dark one.
  const cards = [150, 450].map(x =>
    `<rect x="${x - 88}" y="62" width="176" height="176" rx="21" fill="${theme.card}" stroke="${theme.edge}"/>`);
  const glyph = arrow.replaceAll('currentColor', theme.ink)
    .replace('width="24" height="24"', 'x="268" y="108" width="64" height="64"');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${600 * scale}" height="${300 * scale}" viewBox="0 0 600 300">
    <rect width="600" height="300" fill="${theme.paper}"/><g fill="${theme.dot}">${dots.join('')}</g>
    ${cards.join('')}${glyph}</svg>`;
}

try {
  for (const [name, palette] of Object.entries(themes)) {
    const png = path.join(scratch, name + '.png');
    for (const scale of [1, 2]) {
      const svg = path.join(scratch, 'background.svg');
      await writeFile(svg, background(palette, scale));
      execFileSync('sips', ['-s', 'format', 'png', svg, '--out', scale === 1 ? png : png.replace('.png', '@2x.png')]);
    }
    await build({
      targets: Platform.MAC.createTarget('dmg', Arch.arm64), publish: 'never', prepackaged: app,
      config: { dmg: {
        title: 'NuSMV Studio ' + name, artifactName: 'NuSMV-Studio-${version}-arm64-' + name + '.dmg',
        background: png, icon: 'assets/icon.icns', iconSize: 88, iconTextSize: 13,
        writeUpdateInfo: false,
        contents: [{ x: 150, y: 140, type: 'file', path: app }, { x: 450, y: 140, type: 'link', path: '/Applications' }],
      } },
    });
  }
} finally {
  await rm(scratch, {recursive: true, force: true});
}

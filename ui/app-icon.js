// Render the workspace glyph on the selected graph pattern in icon coordinates.
import contours from './assets/contours.svg' with { type: 'text' };

const patterns = {
  dots: [4, 4, '<circle cx="2" cy="2" r=".32" fill="currentColor"/>'],
  grid: [4, 4, '<path d="M0 4V0h4"/>'],
  drafting: [12, 12, '<path d="M0 12V0h12" stroke-width=".45"/><path d="M4 0v12M8 0v12M0 4h12M0 8h12"/>'],
  contours: [32, 24, contours.replace('<svg ', '<svg width="32" height="24" ').replace('stroke="black"', 'stroke="currentColor"')],
  ruled: [32, 4, '<path d="M0 .2h32"/>'],
  scanlines: [32, 1.6, '<path d="M0 .2h32"/>'],
};

export function graphPattern(background, rule) {
  const tile = patterns[background];
  if (!tile) return '';
  const scale = {dots: 4.5, grid: 6, drafting: 4, contours: 10, ruled: 6, scanlines: 2.5}[background];
  return `<pattern id="p" patternUnits="userSpaceOnUse" patternTransform="scale(${scale})" width="${tile[0]}" height="${tile[1]}">
    <g fill="none" color="${rule}" stroke="currentColor" stroke-width=".22">${tile[2]}</g></pattern>`;
}

let currentKey;
export async function updateIcon({ paper, ink, rule, background, glow }) {
  const key = JSON.stringify([paper, ink, rule, background, glow]);
  if (key === currentKey) return;
  currentKey = key;
  try {
    const tile = patterns[background];
    const pattern = tile ? `<pattern id="p" patternUnits="userSpaceOnUse" width="${tile[0]}" height="${tile[1]}">
      <g fill="none" color="${rule}" stroke="currentColor" stroke-width=".22">${tile[2]}</g></pattern>` : '';
    const glyph = document.querySelector('.workspace-art').innerHTML;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 32 32">
      <defs>${pattern}<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1"/></filter>
      <g id="glyph" fill="none" color="${ink}">${glyph}</g></defs>
      <rect width="32" height="32" rx="7" fill="${paper}"/>
      ${tile ? '<rect width="32" height="32" rx="7" fill="url(#p)" opacity=".17"/>' : ''}
      ${glow ? '<use href="#glyph" filter="url(#glow)" opacity=".4"/>' : ''}
      <use href="#glyph"/></svg>`;
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    if (key !== currentKey) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    // macOS fits the packaged icon to its Dock grid. A runtime image gets the full canvas.
    const inset = /Mac/.test(navigator.platform) ? 50 : 0;
    canvas.getContext('2d').drawImage(image, inset, inset, 512 - inset * 2, 512 - inset * 2);
    await window.studio.setAppIcon(canvas.toDataURL('image/png'));
  } catch (error) {
    if (key === currentKey) currentKey = undefined;
    console.error('Could not update the application icon.', error);
  }
}

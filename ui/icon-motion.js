import { play, stop, toSvg } from 'jiggicons';
import * as definitions from './jiggicons/index.js';

const artwork = new Map(Object.values(definitions).map(icon => [icon.id, icon]));
const timers = new WeakMap();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function animateIcon(host, control) {
  const name = /\/([\w-]+)\.svg/.exec(host.style.getPropertyValue('--icon'))?.[1];
  const icon = artwork.get(name);
  if (!icon || reducedMotion.matches) return;
  clearTimeout(timers.get(host));
  stop(host);
  host.innerHTML = toSvg(icon, {size: '100%'});
  host.classList.add('playing-icon');
  play(host, icon);
  timers.set(host, setTimeout(() => {
    timers.delete(host);
    host.replaceChildren();
    host.classList.remove('playing-icon');
    if (control.isConnected && control.getAttribute('aria-busy') === 'true') animateIcon(host, control);
  }, icon.motion.ms));
}

export function setIconBusy(control, busy) {
  if ((control.getAttribute('aria-busy') === 'true') === busy) return;
  if (busy) control.setAttribute('aria-busy', 'true');
  else control.removeAttribute('aria-busy');
  if (busy) for (const host of control.querySelectorAll('.icon')) {
    if (!timers.has(host)) animateIcon(host, control);
  }
}

// Delegation covers tabs and tree entries created after startup. A label
// sends a second click to its radio, so use only that activation event.
document.addEventListener('click', event => {
  const control = event.target.closest('button, summary, .theme-choice');
  if (!control || control.disabled || (control.matches('label') && !event.target.matches('input'))) return;
  for (const host of control.querySelectorAll('.icon')) animateIcon(host, control);
}, true);

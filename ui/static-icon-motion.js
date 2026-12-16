import { installIconMasks } from './icon-masks.js';

installIconMasks();

// The Lucide renderer uses the same button state as the animated renderer.
export function setIconBusy(control, busy) {
  if (busy) control.setAttribute('aria-busy', 'true');
  else control.removeAttribute('aria-busy');
}

document.addEventListener('click', event => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const control = event.target.closest('button, summary, .theme-choice');
  if (!control || control.disabled || (control.matches('label') && !event.target.matches('input'))) return;
  for (const icon of control.querySelectorAll('.icon')) {
    icon.animate([{transform: 'scale(.9)'}, {transform: 'scale(1)'}], {duration: 140, easing: 'ease-out'});
  }
}, true);

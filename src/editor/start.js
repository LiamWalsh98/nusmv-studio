import { version } from '../../package.json';

async function start() {
  let mainVersion;
  try {
    mainVersion = await window.studio.appVersion();
  } catch {
  }
  if (mainVersion === version) {
    const { loadAppearance } = await import('./appearance.js');
    await loadAppearance();
    await import('./editor.js');
    return;
  }
  const dialog = document.getElementById('restart-studio');
  dialog.showModal();
  dialog.addEventListener('cancel', (event) => event.preventDefault());
}
start().finally(() => {
  requestAnimationFrame(() => {
    document.documentElement.removeAttribute('data-starting');
    requestAnimationFrame(() => window.studio.interfaceReady?.());
  });
});

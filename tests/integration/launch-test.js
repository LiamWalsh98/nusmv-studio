import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { _electron } from 'playwright-core';

export const nativeTimeout = process.platform === 'win32' && process.env.GITHUB_ACTIONS ? 60000 : 15000;
const isolatedDisplay = process.env.GITHUB_ACTIONS === 'true' &&
  process.env.RUNNER_ENVIRONMENT === 'github-hosted' && ['linux', 'win32'].includes(process.platform);

if (process.env.GITHUB_ACTIONS) {
  setTimeout(() => {
    throw new Error(`Desktop scenario exceeded two minutes: ${path.basename(process.argv[1])}`);
  }, 120_000).unref();
}

export async function waitForStudio(locator) {
  const start = Date.now();
  await locator.waitFor({ timeout: nativeTimeout });
  const elapsed = Date.now() - start;
  if (elapsed > 4000) console.log(`Waited ${elapsed} ms for ${locator}`);
}

export async function launchStudio({ home, binary, files = [], offline = false, keepHidden = false }) {
  if (binary) {
    const resources = process.platform === 'darwin' ? '../Resources' : 'resources';
    const root = path.join(path.dirname(await realpath(binary)), resources, 'app');
    const {main} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    const entry = path.join(root, main);
    if (!(await readFile(entry, 'utf8')).includes('STUDIO_BACKGROUND_TEST')) {
      throw Error('This package cannot run hidden. Rebuild Studio before testing.');
    }
  }
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    STUDIO_BACKGROUND_TEST: '1',
  };
  if (process.platform === 'win32') {
    env.APPDATA = path.join(home, 'AppData', 'Roaming');
    env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.JIGGICONS_LICENSE_KEY;
  const app = await _electron.launch({
    executablePath: binary || (await import('electron')).default,
    args: [
      '--disable-breakpad', '--disable-crash-reporter',
      '--user-data-dir=' + path.join(home, 'profile'),
      ...(binary ? [] : ['.']), ...files,
    ],
    env,
    offline,
    timeout: 30000,
  });
  app.process().stderr?.on('data', bytes => {
    if (bytes.includes('Studio background test failed:')) process.stderr.write(bytes);
  });
  if (isolatedDisplay && !keepHidden) {
    const window = await app.browserWindow(await app.firstWindow());
    await window.evaluate(win => win.showInactive());
    await window.dispose();
  }
  return app;
}

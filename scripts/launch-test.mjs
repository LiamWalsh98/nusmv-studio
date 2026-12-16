import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import electron from 'electron';
import { _electron } from 'playwright-core';

// Process starts, renderer restarts and filesystem operations can stall
// together on a hosted Windows runner. Keep normal interaction timers short.
export const nativeTimeout = process.platform === 'win32' && process.env.GITHUB_ACTIONS ? 60000 : 15000;

export async function waitForStudio(locator) {
  const start = Date.now();
  await locator.waitFor({ timeout: nativeTimeout });
  const elapsed = Date.now() - start;
  if (elapsed > 4000) console.log(`Waited ${elapsed} ms for ${locator}`);
}

// Keep native windows hidden while Playwright exercises the real renderer.
// Reuse the same profile within a test so restart and recovery still work.
export async function launchStudio({ home, binary, files = [], offline = false }) {
  // Older packages ignore the test flag and open a normal window. Check
  // before launch, when we can still prevent them from taking focus.
  if (binary) {
    const resources = process.platform === 'darwin' ? '../Resources' : 'resources';
    const entry = path.join(path.dirname(await realpath(binary)), resources, 'app', 'main.mjs');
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
    executablePath: binary || electron,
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
  return app;
}

import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin')
  throw new Error('This installer requires macOS.');
const bundle = 'NuSMV Studio.app';
const source = path.resolve(
  'release',
  'NuSMV Studio-darwin-' + process.arch,
  bundle,
);
const applications = path.join(os.homedir(), 'Applications');
const target = path.join(applications, bundle);
function requireStopped() {
  const count = execFileSync(
    '/usr/bin/osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      "ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationsWithBundleIdentifier('studio.nusmv.editor').count",
    ],
    { encoding: 'utf8' },
  ).trim();
  if (count !== '0')
    throw new Error(
      'Save your work and quit NuSMV Studio before installing the update.',
    );
}
requireStopped();
await mkdir(applications, { recursive: true });
const staging = await mkdtemp(path.join(applications, '.nusmv-install-'));
const next = path.join(staging, 'new.app');
const previous = path.join(staging, 'previous.app');
let previousMoved = false;
try {
  execFileSync('/usr/bin/ditto', [source, next]);
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
  requireStopped();
  try {
    await rename(target, previous);
    previousMoved = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    await rename(next, target);
  } catch (error) {
    if (previousMoved) {
      await rename(previous, target);
      previousMoved = false;
    }
    throw error;
  }
  previousMoved = false;
  console.log('Installed ' + target);
} finally {
  if (!previousMoved) await rm(staging, { recursive: true, force: true });
}

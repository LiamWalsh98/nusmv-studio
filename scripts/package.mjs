import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { packager } from '@electron/packager';
import { access } from 'node:fs/promises';
if (process.platform === 'darwin' && process.arch === 'arm64')
  await access('runtime/darwin-' + process.arch + '/libgmp.10.dylib');
const paths = await packager({
  dir: '.',
  out: 'release',
  name: 'NuSMV Studio',
  extendInfo: {
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: 'NuSMV model',
        CFBundleTypeRole: 'Editor',
        CFBundleTypeExtensions: ['smv'],
        LSHandlerRank: 'Alternate',
      },
    ],
  },
  appBundleId: 'studio.nusmv.editor',
  icon: process.platform === 'darwin' ? 'assets/icon.icns' : undefined,
  extraResource: ['assets/app-update.yml'],
  overwrite: true,
  asar: false,
  ignore: [
    /^\/(?:ui|scripts|release|\.git)(?:\/|$)/,
    /\.test\.mjs$/,
    /package-lock\.json$/,
  ],
});
if (process.platform === 'darwin') {
  for (const folder of paths) {
    execFileSync(
      'codesign',
      [
        '--force',
        '--deep',
        '--sign',
        '-',
        path.join(folder, 'NuSMV Studio.app'),
      ],
      { stdio: 'inherit' },
    );
  }
}
console.log(paths.join('\n'));

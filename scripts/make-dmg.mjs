import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

if (process.platform !== 'darwin') process.exit(0);
const output = path.resolve('release/distribution');
const app = path.join(output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'NuSMV Studio.app');
const {version} = JSON.parse(await readFile('package.json', 'utf8'));
const packaged = JSON.parse(await readFile(path.join(app, 'Contents/Resources/app/package.json'), 'utf8'));
if (packaged.version !== version) throw new Error(`Expected Studio ${version}, found ${packaged.version}. Rebuild the macOS app first.`);
const dmg = path.join(output, `NuSMV-Studio-${version}-${process.arch}.dmg`);
const tools = await mkdtemp(path.join(output, '.dmg-tools-'));
try {
  execFileSync('python3', ['-m', 'venv', tools]);
  execFileSync(path.join(tools, 'bin/python'), ['-m', 'pip', 'install', '--disable-pip-version-check', 'dmgbuild==1.6.7'], {stdio: 'inherit'});
  execFileSync(path.join(tools, 'bin/dmgbuild'), ['-s', 'scripts/dmg-layout.py', '-D', 'app=' + app, '-D', 'scratch=' + tools,
    'NuSMV Studio → Applications', dmg], {stdio: 'inherit'});
  execFileSync('hdiutil', ['verify', dmg], {stdio: 'inherit'});
  execFileSync(path.join(tools, 'bin/python'), ['scripts/verify-dmg.py', dmg], {stdio: 'inherit'});
} finally {
  await rm(tools, {recursive: true, force: true});
}

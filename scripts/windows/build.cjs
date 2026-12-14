// The installer runs as 32-bit Unicode NSIS, even on x64 Windows.
const { execFileSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

module.exports = async function buildSetup({ electronPlatformName, packager }) {
  if (electronPlatformName !== 'win32') return;
  if (process.platform !== 'win32') throw Error('Build Windows installers on Windows with the MSVC C++ build tools.');
  const vswhere = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = execFileSync(vswhere, [
    '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath', '-utf8',
  ], { encoding: 'utf8' }).trim();
  if (!vs) throw Error('Install Visual Studio Build Tools with Desktop development with C++.');
  const cwd = path.join(packager.info.projectDir, 'release', 'setup');
  mkdirSync(cwd, {recursive: true});
  execFileSync('cmd.exe', ['/d', '/s', '/c', 'call "%STUDIO_VC%" && cl /nologo /LD /MT /EHsc /std:c++17 /O2 /W4 /WX /utf-8 "%STUDIO_CPP%" /link /OUT:StudioSetup.dll /DYNAMICBASE /NXCOMPAT user32.lib advapi32.lib comctl32.lib gdiplus.lib dwmapi.lib gdi32.lib'], {
    cwd, stdio: 'inherit', windowsVerbatimArguments: true,
    env: { ...process.env, STUDIO_VC: path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars32.bat'),
      STUDIO_CPP: path.join(__dirname, 'setup.cpp') },
  });
};

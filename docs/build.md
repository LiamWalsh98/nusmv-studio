# Build from source

Use Node.js 24 or newer. Source builds use Lucide icons and require no license key.

```sh
npm ci
npm start
```

If you change the grammar in `src/editor/language/nusmv.langium`, run `npm run generate:language` and then `npm test`. The generator uses Langium CLI 4.2.1.

For a licensed build, run `npx jiggicons login` on your build machine. Set `STUDIO_ICON_SET=jiggicons` before you build or package the app. The CLI downloads missing icons to `.cache/jiggicons/`, which Git ignores. The build bundles the selected icons and animations into the editor. Both icon sets work offline. The app needs no license key.

Run `npm run package` to create a desktop build for the current host in `release/`. The packaged editor, graph and model checker have been exercised on Apple Silicon macOS, Windows Server 2025 x64 (NuSMV 2.7.1), and Ubuntu 24.04 x64 (NuSMV 2.7.0). The Apple Silicon package includes GMP for the compatible Mac engine. On other systems, the upstream engine may require additional system libraries.

On macOS, quit Studio and run `npm run install:mac` after packaging to replace the copy in `~/Applications`. The installer checks for a running copy before replacing it.

On Linux, install `bsdtar` (the `libarchive-tools` package on Ubuntu) for the archive tests. Run `npm test` with NuSMV on PATH. Set the NUSMV environment variable to test a specific executable.

Run `node tests/integration/smoke.js "<path to packaged executable>"` to test the editor with NuSMV. Run `node tests/integration/icons-smoke.js "<path to packaged executable>"` to test icons and animations offline. Use the same `STUDIO_ICON_SET` as the build. These tests use hidden windows and temporary profiles. Unexpected dialogs fail the test and write to the log.

## Build the Windows installer

Use Windows x64. Install Visual Studio Build Tools with **Desktop development with C++** and the Windows SDK. Include the x86 and x64 compiler tools. The NSIS installer uses a 32-bit plug-in to draw its pages. Studio runs as a 64-bit app.

Run `npm run package:release`. The EXE appears in `release/distribution/`. The installer reads the Windows app color setting. It installs Studio for the current user.

The **Desktop smoke tests** workflow tests installation, cancellation, silent updates, and removal on a clean Windows runner. It saves screenshots in the `windows-setup` artifact. Pull requests test the packaged app on all three platforms with Lucide icons. Run the workflow manually to also keep the installers as temporary artifacts.

The syntax highlighter comes from the NuSMV Langium plugin. License notices ship with the app.

## Release a version

Commit and push the new version in both package files. From a clean checkout, run `bash scripts/release.sh` with the Jiggicons CLI authenticated. The script builds the editor locally and stages the compiled files in an unpublished release draft. Keep the key on the build machine.

GitHub Actions verifies the checksum, tests the native packages, publishes the installers with checksums and removes the draft. The macOS disk image contains the same app as the ZIP.

To build the disk image on an Apple Silicon Mac, install Python 3 and run `npm run package:release`. The build installs dmgbuild in a temporary virtual environment. It renders [the Mojave Amber artwork](../assets/installer.svg) at standard and Retina resolutions, then mounts the DMG to check the Finder background and the Applications link. The volume appears in Finder as **NuSMV Studio**. It uses dark scanlines and a light app icon in both system appearances.

The macOS build uses an ad hoc signature. The build checks the signature on the mounted app. It does not use an Apple Developer ID or submit the app for notarization.

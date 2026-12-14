# Build from source

Use Node.js 24 or newer. Source builds use Lucide icons and require no license key.

```sh
npm ci
npm start
```

To use licensed Jiggicons, run `npx jiggicons login` and set `STUDIO_ICON_SET=jiggicons` before building. The release script selects Jiggicons. Both sets work offline in the built app.

Run `npm run package` to create a desktop build for the current host in `release/`. The packaged editor, graph and model checker have been exercised on Apple Silicon macOS, Windows Server 2025 x64 (NuSMV 2.7.1), and Ubuntu 24.04 x64 (NuSMV 2.7.0). The Apple Silicon package includes GMP for the compatible Mac engine. On other systems, the upstream engine may require additional system libraries.

On macOS, quit Studio and run `npm run install:mac` after packaging to replace the copy in `~/Applications`. The installer checks for a running copy before replacing it.

On Linux, install `bsdtar` (the `libarchive-tools` package on Ubuntu) for the archive tests. Run `npm test` with NuSMV on PATH. Set the NUSMV environment variable to test a specific executable.

Run `node scripts/smoke.mjs "<path to packaged executable>"` to exercise the packaged editor with a real NuSMV binary.

## Build the Windows installer

Use Windows x64. Install Visual Studio Build Tools with **Desktop development with C++** and the Windows SDK. Include the x86 and x64 compiler tools. The NSIS installer uses a 32-bit plug-in to draw its pages. Studio runs as a 64-bit app.

Run `npm run package:release`. The EXE appears in `release/distribution/`. The installer reads the Windows app color setting. It installs Studio for the current user.

The **Desktop smoke tests** workflow tests installation, cancellation, silent updates, and removal on a clean Windows runner. It saves screenshots in the `windows-setup` artifact. Run the workflow manually to test packages without publishing a release.

The syntax highlighter comes from the NuSMV Langium plugin. Release builds use Jiggicons. License notices ship with the app.

## Release a version

From a clean checkout, commit and push the new version in both package files. Run `bash scripts/release.sh` with the Jiggicons CLI authenticated. GitHub Actions tests the native packages and publishes the release with checksums. The macOS disk image contains the same app as the ZIP.

To build the disk image on an Apple Silicon Mac, install Python 3 and run `npm run package:release`. The build installs dmgbuild in a temporary virtual environment. It renders [the Mojave Amber artwork](../assets/installer.svg) at standard and Retina resolutions, then mounts the DMG to check the Finder background and the Applications link. The volume appears in Finder as **NuSMV Studio**. It uses dark scanlines and a light app icon in both system appearances.

The macOS build uses an ad hoc signature. The build checks the signature on the mounted app. It does not use an Apple Developer ID or submit the app for notarization.

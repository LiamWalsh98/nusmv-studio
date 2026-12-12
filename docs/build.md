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

The syntax highlighter comes from the NuSMV Langium plugin. Release builds use Jiggicons. License notices ship with the app.

## Release a version

From a clean checkout, commit and push the new version in both package files. Run `bash scripts/release.sh` with the Jiggicons CLI authenticated. GitHub Actions tests the native packages and publishes the release with checksums. The macOS disk image contains the same app as the ZIP.

To build the disk image on an Apple Silicon Mac, install Python 3 and run `npm run package:release`. The build installs dmgbuild in a temporary virtual environment. It renders [the Mojave Amber artwork](../assets/installer.svg) at standard and Retina resolutions, then mounts the DMG to check the Finder background and the Applications link. The volume appears in Finder as **NuSMV Studio**. Its dark background and light circles keep the filenames legible in both system appearances.

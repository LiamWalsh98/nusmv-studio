# Build from source

Use Node.js 24 or newer and npm. On a fresh checkout, authenticate the Jiggicons CLI with your licence using `npx jiggicons login` before the first build. The build fetches the listed Jiggicons into the ignored `ui/jiggicons/` cache. It generates the interface SVGs in `dist/ui/assets/icons/` and bundles the animations for offline use.

```sh
npm ci
npm start
```

Run `npm run package` to create a desktop build for the current host in `release/`. The packaged editor, graph and model checker have been exercised on Apple Silicon macOS, Windows Server 2025 x64 (NuSMV 2.7.1), and Ubuntu 24.04 x64 (NuSMV 2.7.0). The Apple Silicon package includes GMP for the compatible Mac engine. On other systems, the upstream engine may require additional system libraries.

On macOS, quit Studio and run `npm run install:mac` after packaging to replace the copy in `~/Applications`. The installer checks for a running copy before replacing it.

On Linux, install `bsdtar` (the `libarchive-tools` package on Ubuntu) for the archive tests. Run `npm test` with NuSMV on PATH. Set the NUSMV environment variable to test a specific executable.

Run `node scripts/smoke.mjs "<path to packaged executable>"` to exercise the packaged editor with a real NuSMV binary.

The syntax highlighter comes from the NuSMV Langium plugin. The interface uses Jiggicons. License notices ship with the app.

## Release a version

From a clean checkout, commit and push the new version in both package files. Run `bash scripts/release.sh` with the Jiggicons CLI authenticated. GitHub Actions tests the native packages and publishes the release with checksums. The two macOS disk images contain the same app as the ZIP.

To rebuild the disk images on an Apple Silicon Mac, run `npm run package:release`.

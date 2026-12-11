import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { unzipSync } from 'fflate';
import tar from 'tar-stream';
import xz from 'xz-decompress';

const DOWNLOADS_URL = 'https://nusmv.fbk.eu/downloads.html';

// Official archive suffix per Node platform-arch. Windows on Arm runs win64 through x64 emulation.
const TARGET = {
  'darwin-arm64': 'macos-universal',
  'darwin-x64': 'macos-universal',
  'linux-x64': 'linux64',
  'win32-x64': 'win64',
  'win32-arm64': 'win64',
}[`${process.platform}-${process.arch}`];

// Official archives that cannot run on a stock machine of their platform.
const INCOMPATIBLE = {
  'NuSMV-2.7.1-macos-universal.tar.xz':
    'x86_64-only build linked to MacPorts libraries in /opt/local/lib',
};

const EXECUTABLES =
  process.platform === 'win32' ? ['NuSMV.exe'] : ['NuSMV', 'nusmv'];
const HOMEBREW_BINS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/home/linuxbrew/.linuxbrew/bin',
];
const SPAWN_PROBLEMS = {
  ENOENT: 'file not found',
  EACCES: 'not executable',
  ENOEXEC: 'not an executable for this system',
  [-86]: 'built for another CPU architecture',
  [0xc0000135]: 'a DLL it needs is missing',
};
const PROBE_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_EXTRACTED_BYTES = 512 * 1024 * 1024;

const NO_ENGINE = Object.freeze({ version: '', path: '' });

export class EngineManager {
  #root;
  #state;
  #downloadsUrl;
  #queue = Promise.resolve();

  constructor(userData, { downloadsUrl = DOWNLOADS_URL } = {}) {
    this.#root = join(userData, 'nusmv');
    this.#state = join(this.#root, 'state.json');
    this.#downloadsUrl = downloadsUrl;
  }

  async status() {
    const { path } = await this.#readState();
    const chosen = path ? await probe(path) : {};
    return chosen.version ? chosen : ((await discover()) ?? NO_ENGINE);
  }

  choose(file) {
    return this.#serial(async () => {
      const found = await probe(resolve(file));
      if (!found.version)
        throw new Error(
          `${file} is not a working NuSMV binary: ${found.problem}`,
        );
      await this.#writeState({
        ...(await this.#readState()),
        path: found.path,
      });
      return found;
    });
  }

  async update() {
    if (!TARGET) {
      return {
        version: '',
        available: false,
        details: `NuSMV publishes no official build for ${process.platform} ${process.arch}. Choose a NuSMV binary instead.`,
      };
    }
    const [{ version: installed }, builds, { rejected }] = await Promise.all([
      this.status(),
      this.#catalog(),
      this.#readState(),
    ]);
    const problem = (build) => INCOMPATIBLE[build.file] ?? rejected[build.url];
    const latest = builds.find((build) => !problem(build));
    const skipped = builds
      .filter(
        (build) =>
          problem(build) &&
          (!latest || compareVersions(build.version, latest.version) > 0),
      )
      .map(
        (build) =>
          `NuSMV ${build.version} (${TARGET}) does not run here: ${problem(build)}.`,
      );
    const available =
      Boolean(latest) &&
      (!installed || compareVersions(latest.version, installed) > 0);
    const summary = !latest
      ? 'No official NuSMV build runs on this machine.'
      : available
        ? `NuSMV ${latest.version} is available${installed ? ` (installed: ${installed})` : ''}.`
        : compareVersions(installed, latest.version) === 0
          ? `NuSMV ${installed} is the latest compatible official build.`
          : `NuSMV ${installed} is newer than the latest compatible official build (${latest.version}).`;
    return {
      version: latest?.version ?? '',
      available,
      details: [summary, ...skipped].join(' '),
    };
  }

  install() {
    return this.#serial(async () => {
      if (!TARGET)
        throw new Error(
          `NuSMV publishes no official build for ${process.platform} ${process.arch}.`,
        );
      const builds = (await this.#catalog()).filter(
        (build) => !INCOMPATIBLE[build.file],
      );
      const state = await this.#readState();
      const failures = [];
      await this.#clearStaging();
      for (const build of builds) {
        const result = await this.#installBuild(build);
        if (result.problem) {
          state.rejected[build.url] = result.problem;
          failures.push(`${build.version}: ${result.problem}`);
          continue;
        }
        delete state.rejected[build.url];
        await this.#writeState({ ...state, path: result.path });
        await this.#prune(build.version);
        return result;
      }
      await this.#writeState(state);
      throw new Error(
        `No official NuSMV build runs on this machine. ${failures.join('; ')}`,
      );
    });
  }

  // Integrity failures throw and abort the install. A build that fails to run returns { problem } so install() can try an older one.
  async #installBuild(build) {
    const versionDir = join(this.#root, 'versions', build.version);
    const existing = await probe(join(versionDir, 'bin', EXECUTABLES[0]));
    if (existing.version === build.version) return existing;

    await mkdir(this.#root, { recursive: true });
    const staging = await mkdtemp(join(this.#root, 'staging-'));
    try {
      const [archive, sums] = await Promise.all([
        download(build.url),
        download(`${build.url}.sha256sum`),
      ]);
      const expected = /^([0-9a-f]{64})\b/im
        .exec(sums.toString('utf8'))?.[1]
        ?.toLowerCase();
      if (!expected)
        throw new Error(`${build.url}.sha256sum has no SHA-256 digest`);
      const actual = createHash('sha256').update(archive).digest('hex');
      if (actual !== expected)
        throw new Error(
          `${build.file} failed its SHA-256 check (expected ${expected}, got ${actual})`,
        );

      await extract(archive, build.file, staging);
      let top;
      for (const name of await readdir(staging)) {
        if (await exists(join(staging, name, 'bin', EXECUTABLES[0])))
          top = join(staging, name);
      }
      if (!top) return { problem: `archive has no bin/${EXECUTABLES[0]}` };
      const found = await probe(join(top, 'bin', EXECUTABLES[0]));
      if (!found.version) return found;
      if (found.version !== build.version)
        return { problem: `binary reports version ${found.version}` };

      await rm(versionDir, { recursive: true, force: true });
      await mkdir(dirname(versionDir), { recursive: true });
      await rename(top, versionDir);
      return {
        version: build.version,
        path: join(versionDir, 'bin', EXECUTABLES[0]),
      };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async #catalog() {
    const html = (await download(this.#downloadsUrl)).toString('utf8');
    const pattern = new RegExp(
      `href="([^"]*/distrib/(\\d+(?:\\.\\d+)+)/(NuSMV-\\2-${TARGET}\\.(?:tar\\.xz|zip)))"`,
      'g',
    );
    const builds = new Map();
    for (const [, href, version, file] of html.matchAll(pattern)) {
      builds.set(version, {
        version,
        file,
        url: new URL(href, this.#downloadsUrl).href,
      });
    }
    if (!builds.size)
      throw new Error(
        `Found no NuSMV ${TARGET} downloads on ${this.#downloadsUrl}`,
      );
    return [...builds.values()].sort((a, b) =>
      compareVersions(b.version, a.version),
    );
  }

  async #readState() {
    const state = await readFile(this.#state, 'utf8').then(
      JSON.parse,
      () => ({}),
    );
    return {
      path: typeof state?.path === 'string' ? state.path : '',
      rejected:
        state?.rejected && typeof state.rejected === 'object'
          ? state.rejected
          : {},
    };
  }

  async #writeState(state) {
    await mkdir(this.#root, { recursive: true });
    const temp = `${this.#state}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(state, null, 2));
    await rename(temp, this.#state);
  }

  async #clearStaging() {
    const names = await readdir(this.#root).catch(() => []);
    await Promise.all(
      names
        .filter((name) => name.startsWith('staging-'))
        .map((name) =>
          rm(join(this.#root, name), { recursive: true, force: true }),
        ),
    );
  }

  // Windows keeps a running NuSMV.exe locked, so a failed removal waits for the next install.
  async #prune(keep) {
    const versions = join(this.#root, 'versions');
    for (const name of await readdir(versions)) {
      if (name !== keep)
        await rm(join(versions, name), { recursive: true, force: true }).catch(
          () => {},
        );
    }
  }

  #serial(task) {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => {});
    return run;
  }
}

function probe(file) {
  return new Promise((done) => {
    const fail = (problem) => done({ problem });
    let child;
    try {
      child = execFile(
        file,
        ['-h'],
        { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
        (error, stdout, stderr) => {
          const output = `${stdout}${stderr}`;
          const version = /This is NuSMV (\d+(?:\.\d+)+)/.exec(output)?.[1];
          if (version) return done({ version, path: file });
          if (error?.killed)
            return fail(`did not exit within ${PROBE_TIMEOUT_MS / 1000} s`);
          fail(
            spawnProblem(error) ??
              output
                .split('\n')
                .map((line) => line.trim())
                .find(Boolean) ??
              'printed no NuSMV version banner',
          );
        },
      );
    } catch (error) {
      return fail(spawnProblem(error) ?? error.message);
    }
    child.stdin.end();
  });
}

function spawnProblem(error) {
  return SPAWN_PROBLEMS[error?.code] ?? SPAWN_PROBLEMS[error?.errno];
}

async function discover() {
  const dirs = new Set(
    [...(process.env.PATH ?? '').split(delimiter), ...HOMEBREW_BINS].filter(
      Boolean,
    ),
  );
  for (const dir of dirs) {
    for (const name of EXECUTABLES) {
      const file = join(dir, name);
      if (!(await exists(file))) continue;
      const found = await probe(file);
      if (found.version) return found;
    }
  }
}

async function download(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(`Download failed: ${url} returned HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function extract(archive, file, dest) {
  let total = 0;
  const write = async (name, data, mode) => {
    const target = resolve(dest, name);
    if (!target.startsWith(dest + sep))
      throw new Error(`${file} has an entry outside its folder: ${name}`);
    total += data.length;
    if (total > MAX_EXTRACTED_BYTES)
      throw new Error(`${file} expands past ${MAX_EXTRACTED_BYTES} bytes`);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data, { mode });
  };

  if (file.endsWith('.zip')) {
    for (const [name, data] of Object.entries(unzipSync(archive))) {
      if (!name.endsWith('/')) await write(name, data);
    }
    return;
  }

  const entries = tar.extract();
  entries.on('entry', (header, stream, next) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => {
      // Directories come from file paths. Links and devices are skipped so nothing can point outside the folder.
      if (header.type !== 'file') return next();
      write(header.name, Buffer.concat(chunks), header.mode & 0o755).then(
        () => next(),
        next,
      );
    });
  });
  await pipeline(
    Readable.fromWeb(new xz.XzReadableStream(new Blob([archive]).stream())),
    entries,
  );
}

function exists(file) {
  return access(file).then(
    () => true,
    () => false,
  );
}

function compareVersions(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

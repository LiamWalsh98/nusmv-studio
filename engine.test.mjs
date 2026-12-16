import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { EngineManager } from './engine.mjs';

const TARGET = { darwin: 'macos-universal', linux: 'linux64' }[
  process.platform
];
const skip =
  !TARGET || (process.platform === 'linux' && process.arch !== 'x64')
    ? 'no POSIX official build target here'
    : false;

const tar = process.platform === 'linux' ? 'bsdtar' : 'tar';
const scratch = mkdtempSync(join(tmpdir(), 'nusmv-engine-test-'));
const served = new Map();
const requests = [];
let server;
let origin;

before(async () => {
  server = createServer((req, res) => {
    requests.push(req.url);
    const body = served.get(req.url);
    res.writeHead(body ? 200 : 404).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

function fakeNusmv(dir, version) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'NuSMV');
  writeFileSync(
    file,
    version
      ? `#!/bin/sh\necho "*** This is NuSMV ${version} (compiled on test)" >&2\nexit 2\n`
      : '#!/bin/sh\nexit 1\n',
  );
  chmodSync(file, 0o755);
  return file;
}

// Publishes a catalog whose builds are { version, runs = true, tarArgs = [], checksum }, newest first or not.
function publish(name, builds) {
  const links = builds.map(
    ({ version, runs = true, tarArgs = [], checksum }) => {
      const top = `NuSMV-${version}-test`;
      const work = mkdtempSync(join(scratch, 'build-'));
      fakeNusmv(join(work, top, 'bin'), runs && version);
      const archive = join(work, 'archive.tar.xz');
      execFileSync(tar, ['-cJf', archive, ...tarArgs, '-C', work, top]);
      const bytes = readFileSync(archive);
      const path = `/${name}/distrib/${version}/NuSMV-${version}-${TARGET}.tar.xz`;
      served.set(path, bytes);
      served.set(
        `${path}.sha256sum`,
        `${checksum ?? createHash('sha256').update(bytes).digest('hex')} *NuSMV-${version}.tar.xz\n`,
      );
      return `<a href="${path}">NuSMV ${version}</a>`;
    },
  );
  served.set(`/${name}/downloads.html`, `<html>${links.join('\n')}</html>`);
  return `${origin}/${name}/downloads.html`;
}

const engineFor = (downloadsUrl) =>
  new EngineManager(mkdtempSync(join(scratch, 'userdata-')), { downloadsUrl });
const archiveRequests = () =>
  requests.filter((url) => url.endsWith('.tar.xz')).length;

test(
  'install switches to the newest build and reuses it on the next install',
  { skip },
  async () => {
    const engine = engineFor(
      publish('newest', [{ version: '90.0.0' }, { version: '91.0.0' }]),
    );
    await engine.choose(fakeNusmv(mkdtempSync(join(scratch, 'old-')), '1.0.0'));
    assert.deepEqual(
      await engine
        .update()
        .then(({ version, available }) => ({ version, available })),
      { version: '91.0.0', available: true },
    );

    const installed = await engine.install();
    assert.equal(installed.version, '91.0.0');
    assert.deepEqual(await engine.status(), installed);

    const downloads = archiveRequests();
    assert.deepEqual(await engine.install(), installed);
    assert.equal(archiveRequests(), downloads);
    assert.equal((await engine.update()).available, false);
  },
);

test(
  'install falls back to an older build when the newest does not run, and update stops offering it',
  { skip },
  async () => {
    const engine = engineFor(
      publish('fallback', [
        { version: '92.0.0', runs: false },
        { version: '91.5.0' },
      ]),
    );

    assert.equal((await engine.install()).version, '91.5.0');
    const update = await engine.update();
    assert.equal(update.version, '91.5.0');
    assert.equal(update.available, false);
    assert.match(update.details, /92\.0\.0/);
  },
);

test(
  'install rejects an archive that fails its checksum and keeps the active engine',
  { skip },
  async () => {
    const engine = engineFor(
      publish('checksum', [{ version: '93.0.0', checksum: '0'.repeat(64) }]),
    );
    const chosen = await engine.choose(
      fakeNusmv(mkdtempSync(join(scratch, 'chosen-')), '1.0.0'),
    );

    await assert.rejects(engine.install());
    assert.deepEqual(await engine.status(), chosen);
  },
);

test(
  'install refuses an archive entry that escapes its folder',
  { skip },
  async () => {
    const userData = mkdtempSync(join(scratch, 'userdata-'));
    const downloadsUrl = publish('escape', [
      {
        version: '94.0.0',
        tarArgs: [
          '-P',
          '-s',
          ',^NuSMV-94.0.0-test/bin/NuSMV$,../../escaped-NuSMV,',
        ],
      },
    ]);

    await assert.rejects(
      new EngineManager(userData, { downloadsUrl }).install(),
    );
    assert.equal(existsSync(join(userData, 'escaped-NuSMV')), false);
  },
);

test(
  'choose rejects a file that is not NuSMV and persists a working binary',
  { skip },
  async () => {
    const userData = mkdtempSync(join(scratch, 'userdata-'));
    const notNusmv = join(scratch, 'notes.txt');
    writeFileSync(notNusmv, 'hello');

    await assert.rejects(new EngineManager(userData).choose(notNusmv));
    writeFileSync(notNusmv, '#!/bin/sh\necho "Another program 1.0"\n');
    chmodSync(notNusmv, 0o755);
    await assert.rejects(new EngineManager(userData).choose(notNusmv));
    const binary = fakeNusmv(mkdtempSync(join(scratch, 'chosen-')), '2.5.4');
    assert.deepEqual(await new EngineManager(userData).choose(binary), {
      version: '2.5.4',
      path: binary,
    });
    assert.deepEqual(await new EngineManager(userData).status(), {
      version: '2.5.4',
      path: binary,
    });
  },
);

test(
  'status discovers NuSMV on PATH when none was chosen',
  { skip },
  async () => {
    const dir = mkdtempSync(join(scratch, 'path-'));
    const binary = fakeNusmv(dir, '2.6.0');
    const { PATH } = process.env;
    process.env.PATH = dir;
    try {
      assert.deepEqual(
        await new EngineManager(
          mkdtempSync(join(scratch, 'userdata-')),
        ).status(),
        { version: '2.6.0', path: binary },
      );
    } finally {
      process.env.PATH = PATH;
    }
  },
);

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DraftStore, diskState, readVersion, restoreSession, saveVersion } from '../../src/workspace/documents.js';

async function fixture(t) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'studio-docs-')));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'input.smv');
  const text = '\uFEFFMODULE main\r\n-- A\r\n';
  await writeFile(file, text);
  const {revision} = await readVersion(file);
  return {dir, file, store: new DraftStore(dir), doc: {path: file, revision, text, id: randomUUID()}};
}

test('saves preserve permissions, refuse stale overwrites, and clean up staging files', async t => {
  const {dir, file, doc} = await fixture(t);
  assert.equal((await readVersion(file)).text, doc.text);
  assert.equal((await diskState(doc)).kind, 'same');
  await writeFile(file, 'external');
  const external = await diskState(doc);
  assert.equal(external.kind, 'changed');
  assert.deepEqual(await saveVersion(file, 'mine', doc.revision), {conflict: true});
  await writeFile(file, 'newer');
  assert.deepEqual(await saveVersion(file, 'mine', external.revision), {conflict: true});
  assert.equal(await readFile(file, 'utf8'), 'newer');
  if (process.platform !== 'win32') await chmod(file, 0o640);
  const expected = (await diskState(doc)).revision;
  const saved = await saveVersion(file, 'mine', expected);
  assert.equal(saved.revision, (await readVersion(file)).revision);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o640);
  assert.deepEqual(await readdir(dir), ['input.smv']);
});

test('a deleted file requires consent to recreate and a new file is never silently replaced', async t => {
  const {file, doc} = await fixture(t);
  await rm(file);
  assert.equal((await diskState(doc)).kind, 'missing');
  assert.equal((await saveVersion(file, 'mine', doc.revision)).conflict, true);
  const saved = await saveVersion(file, 'mine', null);
  assert.ok(saved.revision);
  assert.equal((await saveVersion(file, 'other', null)).conflict, true);
  assert.equal(await readFile(file, 'utf8'), 'mine');
});

test('a path that became binary, a directory or a link cannot redirect an open tab', async t => {
  const {dir, file, doc} = await fixture(t);
  await writeFile(file, Buffer.from([0, 1, 4]));
  assert.equal((await diskState(doc)).kind, 'unavailable');
  await writeFile(file, Buffer.from([0xff]));
  await assert.rejects(() => readVersion(file), /UTF-8/);
  await rm(file);
  await mkdir(file);
  await assert.rejects(() => saveVersion(file, 'mine', doc.revision), /regular file/);
  if (process.platform === 'win32') return;
  await rm(file, {recursive: true});
  const other = path.join(dir, 'elsewhere');
  await writeFile(other, doc.text);
  await symlink(other, file);
  await assert.rejects(() => saveVersion(file, 'mine', doc.revision), /regular file/);
  assert.equal(await readFile(other, 'utf8'), doc.text);
});

test('recovery restores ordered drafts and tracks the pre-crash revision across disk changes', async t => {
  const {file, doc, store} = await fixture(t);
  const scratch = {id: randomUUID(), path: null, folder: path.dirname(file)};
  await store.write(doc, 'first', 1);
  await store.write(doc, 'kept', 1);
  await store.write(scratch, '', 0);
  if (process.platform !== 'win32') assert.equal((await stat(store.file(doc.id))).mode & 0o777, 0o600);
  await writeFile(file, 'changed while closed');
  const session = {openFiles: [file], activeFile: file};
  const {files, activeId} = await restoreSession(session, store);
  assert.deepEqual(files.map(doc => doc.draft), ['', 'kept']);
  assert.equal(files[0].folder, path.dirname(file));
  assert.equal(activeId, doc.id);
  assert.equal(files[1].revision, doc.revision);
  assert.equal(files[1].external, 'changed');
  assert.equal(files[1].text, 'changed while closed');
  await rename(file, file + '.moved');
  assert.equal((await restoreSession(session, store)).files[1].external, 'missing');
  await writeFile(file, 'kept');
  assert.equal((await restoreSession(session, store)).files[1].draft, undefined);
  assert.equal((await store.read()).drafts.length, 1);
  store.forget(scratch);
  await store.write(scratch, 'late arrival', 1);
  assert.equal((await store.read()).drafts.length, 0);
});

test('a recovery scan cleans abandoned snapshots without removing a concurrent write', async t => {
  const {doc, store} = await fixture(t);
  await store.write(doc, 'committed', 0);
  const current = path.join(store.folder, '.studio-' + randomUUID() + '.tmp');
  const abandoned = path.join(store.folder, '.studio-' + randomUUID() + '.tmp');
  await writeFile(current, 'in progress');
  await writeFile(abandoned, 'interrupted');
  await utimes(abandoned, 1, 1);
  assert.equal((await store.read()).drafts[0].text, 'committed');
  assert.equal(await readFile(current, 'utf8'), 'in progress');
  await assert.rejects(stat(abandoned), {code: 'ENOENT'});
});

test('an invalid recovery record does not discard other work or attach a stray path', async t => {
  const {file, doc, store} = await fixture(t);
  assert.throws(() => store.file('../outside'), /identifier/);
  await store.write(doc, 'preserve this', 0);
  const broken = store.file(randomUUID());
  await writeFile(broken, '{');
  const {files, unavailable} = await restoreSession({openFiles: [], activeFile: null}, store);
  assert.equal(files[0].path, null);
  assert.equal(files[0].draft, 'preserve this');
  assert.equal(unavailable.length, 1);
  assert.equal(await readFile(broken, 'utf8'), '{');
  assert.equal(await readFile(file, 'utf8'), doc.text);
});

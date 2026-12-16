import { createHash, randomUUID } from 'node:crypto';
import { constants, renameSync, rmSync, watchFile, unwatchFile } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';

const limit = 16 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function readVersion(file) {
  try {
    const info = await lstat(file);
    if (!info.isFile() || path.relative(file, await realpath(file)))
      throw Error('Choose a regular file at its original location.');
    if (info.size > limit) throw Error('Choose a model smaller than 16 MiB.');
    const bytes = await readFile(file);
    if (bytes.includes(0)) throw Error('Choose a text file. This file contains binary data.');
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw Error('Choose a UTF-8 text file.'); }
    return { text, revision: digest(bytes), mode: info.mode & 0o777 };
  } catch (error) {
    if (error.code === 'ENOENT') return { text: null, revision: null };
    throw error;
  }
}

async function staged(file, text, commit) {
  const temporary = path.join(path.dirname(file), '.studio-' + randomUUID() + '.tmp');
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    return await commit(temporary);
  } finally { await rm(temporary, {force: true}); }
}

// Commit a new file without ever replacing a competing writer. Volumes such
// as exFAT cannot create a hard link, but support exclusive file creation.
async function createNew(temporary, file) {
  try { await link(temporary, file); }
  catch (error) {
    if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS', 'EXDEV'].includes(error.code)) throw error;
    await copyFile(temporary, file, constants.COPYFILE_EXCL);
  }
}

// The native Save dialog owns overwrite confirmation. Refuse a changed or
// replaced destination between confirmation and committing the finished file.
export async function writeExport(file, data) {
  const inspect = () => lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const before = await inspect();
  if (before && !before.isFile()) throw Error('Choose a regular file.');
  await staged(file, data, async temporary => {
    if (!before) return createNew(temporary, file);
    const after = await inspect();
    if (!after?.isFile() || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.size !== after.size)
      throw Error('The destination changed during export. Choose it again.');
    await chmod(temporary, before.mode & 0o777);
    await rename(temporary, file);
  });
}

// Re-read the destination after staging, even if the watcher hasn't fired.
// An overwrite authorizes only the exact disk revision the user reviewed.
export async function saveVersion(file, text, expected) {
  if (Buffer.byteLength(text, 'utf8') > limit) throw Error('The model exceeds the 16 MiB file limit.');
  return staged(file, text, async temporary => {
    const disk = await readVersion(file);
    if (disk.text === text) return { revision: disk.revision };
    if (disk.revision !== expected) return { conflict: true };
    if (expected === null) {
      try { await createNew(temporary, file); }
      catch (error) {
        if (error.code === 'EEXIST') return { conflict: true };
        throw error;
      }
    } else {
      await chmod(temporary, disk.mode);
      await rename(temporary, file);
    }
    return { revision: digest(text) };
  });
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const absolute = value => value === null || (typeof value === 'string' && !value.includes('\0') && path.isAbsolute(value));

export class DraftStore {
  constructor(userData) {
    this.folder = path.join(userData, 'recovery');
  }

  file(id) {
    if (!uuid.test(id)) throw Error('Invalid recovery file identifier.');
    return path.join(this.folder, id + '.json');
  }

  async write(doc, text, index) {
    const file = this.file(doc.id);
    const data = JSON.stringify({ version: 1, path: doc.path, folder: doc.folder ?? null,
      revision: doc.revision ?? null, text, index });
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    // A close with Discard can arrive while the temporary file is syncing.
    // Commit and check the flag in the same turn of the main event loop.
    await staged(file, data, tmp => {
      if (!doc.discarded) renameSync(tmp, file);
    });
  }

  forget(doc) {
    doc.discarded = true;
    rmSync(this.file(doc.id), {force: true});
  }

  async discard(id) {
    await rm(this.file(id), {force: true});
  }

  async read() {
    const drafts = [], unavailable = [];
    let files;
    try { files = await readdir(this.folder); }
    catch (error) {
      if (error.code === 'ENOENT') return {drafts, unavailable};
      throw error;
    }
    for (const name of files) {
      if (/^\.studio-[0-9a-f-]+\.tmp$/.test(name)) {
        // A recovery scan can overlap an in-progress snapshot. Only reclaim
        // abandoned staging files, never one whose writer may still commit.
        const temporary = path.join(this.folder, name);
        const info = await lstat(temporary).catch(() => null);
        if (info?.isFile() && Date.now() - info.mtimeMs > 3600_000)
          await rm(temporary, {force: true}).catch(() => {});
        continue;
      }
      const id = path.basename(name, '.json');
      if (!name.endsWith('.json') || !uuid.test(id)) continue;
      const file = this.file(id);
      try {
        const info = await lstat(file);
        if (!info.isFile() || info.size > limit * 6 + 65536) throw Error('Invalid recovery file.');
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (data?.version !== 1 || !absolute(data.path) || !absolute(data.folder) ||
            !(data.revision === null || /^[a-f0-9]{64}$/.test(data.revision)) ||
            typeof data.text !== 'string' || !Number.isSafeInteger(data.index) || data.index < 0)
          throw Error('Invalid recovery record.');
        drafts.push({id, path: data.path, folder: data.folder, revision: data.revision,
          text: data.text, index: data.index, time: info.mtimeMs});
      } catch {
        unavailable.push({path: file, message: 'The recovery copy could not be read. Studio left it in place.'});
      }
    }
    return { drafts: drafts.sort((a,b) => a.index - b.index || a.time - b.time), unavailable };
  }
}

// Poll the path, not a particular inode. Editors commonly replace a file
// atomically. A missing path must stay under observation until recreated.
export function observeDocument(doc, changed) {
  doc.unwatch?.();
  if (!doc.path) return;
  const file = doc.path;
  const listener = () => changed(doc.id);
  watchFile(file, { persistent: false, interval: 900 }, listener);
  doc.unwatch = () => unwatchFile(file, listener);
}

export async function diskState(doc) {
  if (!doc.path) return {kind: 'same'};
  try {
    const {text, revision} = await readVersion(doc.path);
    if (revision === null) return {kind: 'missing', revision};
    if (revision === doc.revision) return {kind: 'same'};
    return {kind: 'changed', text, revision};
  } catch (error) {
    return {kind: 'unavailable', message: error.message};
  }
}

export async function restoreSession({openFiles, activeFile}, store) {
  const {drafts, unavailable} = await store.read().catch(error => ({
    drafts: [], unavailable: [{path: store.folder, message: error.message}],
  }));
  const files = [];
  const pending = new Set(drafts);
  for (const file of openFiles) {
    const copy = drafts.find(draft => draft.path === file && pending.has(draft));
    let disk;
    try {
      disk = await readVersion(file);
      if (disk.text === null && !copy) throw Error('File no longer exists.');
    } catch (error) {
      unavailable.push({path: file, message: error.message});
      continue;
    }
    const doc = { id: copy?.id ?? randomUUID(), path: file, text: disk.text ?? '', revision: disk.revision };
    if (copy) {
      pending.delete(copy);
      if (copy.text === disk.text) await store.discard(copy.id);
      else {
        doc.draft = copy.text;
        doc.revision = copy.revision;
        if (disk.text === null) doc.external = 'missing';
        else if (disk.revision !== copy.revision) doc.external = 'changed';
      }
    }
    files.push(doc);
  }
  // If the session lost a path, or the file is no longer a regular UTF-8
  // file, keep that draft independent. Saving requires a destination picker.
  for (const copy of pending) {
    files.splice(copy.index, 0, {id: copy.id, path: null, folder: copy.folder,
      text: 'MODULE main\n', revision: null, draft: copy.text});
  }
  const active = files.find(doc => doc.path === activeFile && activeFile) ??
    files.findLast(doc => doc.draft !== undefined) ?? files.at(-1);
  return {files, activeId: active?.id ?? null, unavailable};
}

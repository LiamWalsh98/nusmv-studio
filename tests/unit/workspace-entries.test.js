import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Workspace } from '../../src/workspace/workspace.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nusmv-entry-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new Workspace(path.join(root, 'settings'), root);
  const project = await workspace.create(path.join(root, 'First'));
  const other = await workspace.create(path.join(root, 'Second'));
  const models = path.join(project, 'models');
  const file = path.join('models', 'counter.smv');
  await mkdir(models);
  await writeFile(path.join(project, file), 'MODULE main');
  const prepare = (action, relative, name, folder) =>
    workspace.prepareEntry({ action, project, relative, name }, folder);
  async function run(...args) {
    const change = await prepare(...args);
    await workspace.performEntry(change);
    return change;
  }
  return { root, workspace, project, other, models, file, prepare, run };
}

test('creates root and nested folders, renames files and moves whole folders between projects', async t => {
  const { project, other, file, prepare, run } = await fixture(t);
  const folder = await run('newFolder', '', 'drafts');
  assert.equal(folder.destination, path.join(project, 'drafts'));
  const nested = await run('newFolder', 'drafts', 'nested');
  assert.equal(nested.relative, path.join('drafts', 'nested'));
  const upper = await run('rename', file, 'COUNTER.smv');
  assert.ok((await readdir(path.join(project, 'models'))).includes('COUNTER.smv'));
  const renamed = await run('rename', upper.relative, 'timer.smv');
  assert.equal(renamed.directory, false);
  assert.equal(renamed.source, upper.destination);
  await assert.rejects(realpath(renamed.source), { code: 'ENOENT' });
  const moved = await run('move', renamed.relative, null, nested.destination);
  assert.equal(moved.relative, path.join('drafts', 'nested', 'timer.smv'));
  const group = await run('rename', 'drafts', 'DRAFTS');
  assert.equal(group.directory, true);
  assert.ok((await readdir(project)).includes('DRAFTS'));
  const target = await run('move', 'DRAFTS', null, other);
  assert.equal(target.project, other);
  assert.equal(target.relative, 'DRAFTS');
  assert.equal(await readFile(path.join(other, 'DRAFTS', 'nested', 'timer.smv'), 'utf8'), 'MODULE main');
  await assert.rejects(prepare('trash', 'DRAFTS'));
});

test('duplicates files and directories without overwriting or linking their contents', async t => {
  const { models, project, file, run } = await fixture(t);
  await mkdir(path.join(models, 'counter-copy.smv'));
  const copy = await run('duplicate', file);
  assert.equal(copy.destination, path.join(models, 'counter-copy-2.smv'));
  assert.equal(await readFile(copy.destination, 'utf8'), 'MODULE main');
  await writeFile(path.join(models, '.hidden'), 'kept');
  await run('duplicate', 'models');
  await writeFile(path.join(project, 'models-copy', 'counter.smv'), 'different');
  assert.equal(await readFile(path.join(project, file), 'utf8'), 'MODULE main');
  assert.equal(await readFile(path.join(project, 'models-copy', '.hidden'), 'utf8'), 'kept');
});

test('trash hands the checked path to the OS and never deletes it on failure', async t => {
  const { workspace, models, file, prepare } = await fixture(t);
  for (const relative of [file, 'models']) {
    const change = await prepare('trash', relative);
    assert.equal(change.destination, null);
    const calls = [];
    const error = Error('Trash unavailable');
    await assert.rejects(workspace.performEntry(change, async source => {
      calls.push(source);
      throw error;
    }), error);
    assert.deepEqual(calls, [relative === file ? path.join(models, 'counter.smv') : models]);
    assert.equal(await readFile(path.join(models, 'counter.smv'), 'utf8'), 'MODULE main');
  }
});

test('disallows roots, nested projects, traversal, unsupported names and recursive moves', async t => {
  const { workspace, root, project, models, file, prepare } = await fixture(t);
  for (const action of ['rename', 'move', 'duplicate', 'trash']) {
    await assert.rejects(prepare(action, '', 'changed', models));
  }
  for (const relative of ['.', '..', 'models/..', path.join('..', 'Second'), project]) {
    await assert.rejects(prepare('trash', relative));
  }
  for (const name of ['', '.', '..', '  ', '.hidden', 'a/b', 'a\\b', 'bad.', 'test:', 'NUL.smv', 'com1', 'CONOUT$', 'a\0b']) {
    await assert.rejects(prepare('rename', file, name));
    await assert.rejects(prepare('newFolder', '', name));
  }
  await assert.rejects(prepare('unknown', file));
  await assert.rejects(prepare('move', file, null, root));
  await assert.rejects(prepare('move', file, null, models));
  await assert.rejects(prepare('move', 'models', null, models));
  const child = path.join(models, 'nested');
  await mkdir(child);
  await assert.rejects(prepare('move', 'models', null, child));
  await workspace.add(child);
  for (const relative of ['models', path.join('models', 'nested')]) {
    for (const action of ['rename', 'move', 'trash']) {
      await assert.rejects(prepare(action, relative, 'new-name', project));
    }
  }
  assert.equal(await readFile(path.join(project, file), 'utf8'), 'MODULE main');
});

test('rejects links as source, ancestor, move target and copy contents without partial copies', async t => {
  const { project, models, file, other, prepare, run } = await fixture(t);
  const alias = path.join(project, 'alias');
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(models, alias, kind);
  await symlink(other, path.join(models, 'escape'), kind);
  await assert.rejects(prepare('trash', 'alias'));
  await assert.rejects(prepare('rename', path.join('alias', 'counter.smv'), 'changed.smv'));
  await assert.rejects(prepare('newFolder', path.join('models', 'escape'), 'outside'));
  await assert.rejects(prepare('move', file, null, path.join(models, 'escape')));
  await assert.rejects(run('duplicate', 'models'));
  assert.deepEqual((await readdir(project)).sort(), ['alias', 'models']);
  assert.deepEqual(await readdir(other), []);
});

test('rejects collisions, hard links and changes that happen while the prompt is open', async t => {
  const { workspace, project, other, models, file, prepare } = await fixture(t);
  const source = path.join(project, file);
  await link(source, path.join(models, 'link.smv'));
  await assert.rejects(prepare('rename', file, 'link.smv'));
  await assert.rejects(prepare('newFolder', '', 'models'));
  const change = await prepare('move', file, null, other);
  await writeFile(path.join(other, 'counter.smv'), 'keep');
  await assert.rejects(workspace.performEntry(change));
  assert.equal(await readFile(path.join(other, 'counter.smv'), 'utf8'), 'keep');
  const trash = await prepare('trash', file);
  await rename(source, path.join(models, 'old.smv'));
  await writeFile(source, 'new');
  const calls = [];
  await assert.rejects(workspace.performEntry(trash, file => calls.push(file)));
  assert.deepEqual(calls, []);
  assert.equal(await readFile(source, 'utf8'), 'new');
  const removed = await prepare('trash', 'models');
  workspace.remove(project);
  await assert.rejects(workspace.performEntry(removed, file => calls.push(file)));
  assert.deepEqual(calls, []);
});

test('protects a workspace location inside a project, including its ancestors', async t => {
  const { workspace, models, prepare } = await fixture(t);
  const folder = path.join(models, 'workspace');
  await mkdir(folder);
  await workspace.setFolder(folder);
  await assert.rejects(prepare('trash', 'models'));
  await assert.rejects(prepare('rename', path.join('models', 'workspace'), 'new-location'));
});

test('does not move into a different directory that replaced the picked destination', async t => {
  const { workspace, project, other, file, prepare } = await fixture(t);
  const folder = path.join(other, 'picked');
  await mkdir(folder);
  const change = await prepare('move', file, null, folder);
  await rename(folder, path.join(other, 'previous'));
  await mkdir(folder);
  await assert.rejects(workspace.performEntry(change));
  assert.equal(await readFile(path.join(project, file), 'utf8'), 'MODULE main');
  assert.deepEqual(await readdir(folder), []);
});

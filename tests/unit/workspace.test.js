import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import {
  mkdtemp,
  realpath,
  mkdir,
  rm,
  symlink,
  writeFile,
  readFile,
} from 'node:fs/promises';
import { Workspace } from '../../src/workspace/workspace.js';

test('creates a project at its picked location and restores the workspace, projects and active file', async (t) => {
  const temp = await realpath(
    await mkdtemp(path.join(os.tmpdir(), 'nusmv-workspace-')),
  );
  t.after(() => rm(temp, { recursive: true, force: true }));
  const local = path.join(temp, 'settings');
  const root = path.join(temp, 'Projects', 'NuSMV');
  const workspace = new Workspace(local, root);
  assert.equal(workspace.state.folder, null);
  await assert.rejects(realpath(root), { code: 'ENOENT' });
  await workspace.setFolder();
  assert.equal(workspace.state.folder, root);
  const destination = path.join(temp, 'Projects elsewhere');
  await mkdir(destination);
  const project = await workspace.create(path.join(destination, '  Lift  controller '));
  assert.equal(project, path.join(destination, 'Lift-controller'));
  await assert.rejects(workspace.create('../outside'));
  await assert.rejects(workspace.create(project), /already exists/);
  const other = path.join(temp, 'Existing project');
  await mkdir(other);
  await workspace.add(other);
  await workspace.add(other);
  const file = path.join(project, 'main.smv');
  await writeFile(file, 'MODULE main');
  await symlink(other, path.join(project, 'link'), 'dir');
  assert.deepEqual(
    (await workspace.list(project, '')).map((entry) => entry.name),
    ['main.smv'],
  );
  await assert.rejects(workspace.resolve(project, 'link'));
  workspace.setOpenDocuments([file], file);
  const restored = new Workspace(local, root);
  assert.deepEqual(restored.state, {
    folder: root,
    projects: [project, other],
    openFiles: [file],
    activeFile: file,
  });
  restored.remove(project);
  assert.equal(await readFile(file, 'utf8'), 'MODULE main');
  assert.deepEqual(new Workspace(local, root).state.projects, [other]);
});

test('custom workspace choice creates no default folder and preserves the previous project list', async (t) => {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nusmv-location-')));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'NuSMV');
  const custom = path.join(temp, 'SMV workspace');
  const project = path.join(temp, 'Old-project');
  await mkdir(custom);
  await mkdir(project);
  await writeFile(path.join(temp, 'workspace.json'), JSON.stringify({ projects: [project], activeFile: null }));
  const workspace = new Workspace(temp, root);
  assert.equal(workspace.state.folder, root);
  await workspace.setFolder(custom);
  await assert.rejects(realpath(root), { code: 'ENOENT' });
  assert.deepEqual(new Workspace(temp, root).state, { folder: custom, projects: [project], openFiles: [], activeFile: null });
});

test('migrates the last file into the tab session and preserves order when switching or closing', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nusmv-tabs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = path.join(dir, 'first.smv');
  const second = path.join(dir, 'second.smv');
  await writeFile(path.join(dir, 'workspace.json'), JSON.stringify({ projects: [], activeFile: first }));
  const workspace = new Workspace(dir, dir);
  assert.deepEqual(workspace.state.openFiles, [first]);
  workspace.setOpenDocuments([first, second], second);
  workspace.setOpenDocuments([first, second], first);
  let restored = new Workspace(dir, dir);
  assert.deepEqual(restored.state.openFiles, [first, second]);
  assert.equal(restored.state.activeFile, first);
  workspace.setOpenDocuments([second], null);
  restored = new Workspace(dir, dir);
  assert.deepEqual(restored.state.openFiles, [second]);
  assert.equal(restored.state.activeFile, null);
});

import path from 'node:path';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  constants, copyFile, cp, lstat, mkdir, mkdtemp, readdir, realpath, rename,
  rm, rmdir, stat, unlink, writeFile,
} from 'node:fs/promises';

export function contains(folder, file) {
  const relative = path.relative(folder, file);
  return (
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  );
}

function checkedName(name) {
  if (typeof name !== 'string' || !name || name !== name.trim() || name.startsWith('.') ||
      name.endsWith('.') || /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)) {
    throw new Error('Enter a visible file or folder name without reserved characters or leading or trailing spaces.');
  }
  return name;
}

async function existingEntry(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function copyDestination(source, directory) {
  const extension = directory ? '' : path.extname(source);
  const base = source.slice(0, source.length - extension.length);
  for (let n = 1; ; n++) {
    const target = base + '-copy' + (n === 1 ? '' : '-' + n) + extension;
    if (!(await existingEntry(target))) return target;
  }
}

// rename() can overwrite a destination created after the picker closed.
// Reserve the name first. Windows already refuses to replace directories.
async function moveEntry(source, destination, directory, caseOnly = false) {
  const reserve = !caseOnly && !(directory && process.platform === 'win32');
  if (reserve) {
    if (directory) await mkdir(destination);
    else await writeFile(destination, '', { flag: 'wx', mode: 0o600 });
  }
  try {
    await rename(source, destination);
  } catch (error) {
    if (reserve) await (directory ? rmdir(destination) : unlink(destination)).catch(() => {});
    if (error.code === 'EXDEV') throw new Error('Choose a folder on the same drive to move this item.');
    throw error;
  }
}

async function copyFolder(source, destination) {
  const temporary = await mkdtemp(path.join(path.dirname(destination), '.nusmv-copy-'));
  const copy = path.join(temporary, 'copy');
  try {
    await cp(source, copy, {
      recursive: true, force: false, errorOnExist: true,
      async filter(file) {
        const entry = await lstat(file);
        if (!entry.isDirectory() && !entry.isFile())
          throw new Error('This folder contains a link or special file and cannot be duplicated.');
        return true;
      },
    });
    await moveEntry(copy, destination, true);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export class Workspace {
  constructor(userData, defaultFolder) {
    this.defaultFolder = defaultFolder;
    this.settings = path.join(userData, 'workspace.json');
    this.state = { folder: null, projects: [], openFiles: [], activeFile: null };
    let data;
    try {
      data = readFileSync(this.settings, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return;
    }
    try {
      const saved = JSON.parse(data);
      if (
        (saved.folder != null && (typeof saved.folder !== 'string' || !path.isAbsolute(saved.folder))) ||
        (saved.openFiles !== undefined && (!Array.isArray(saved.openFiles) ||
          !saved.openFiles.every(file => typeof file === 'string' && path.isAbsolute(file)))) ||
        !Array.isArray(saved.projects) ||
        !saved.projects.every(
          (p) => typeof p === 'string' && path.isAbsolute(p),
        ) ||
        !(
          saved.activeFile === null ||
          (typeof saved.activeFile === 'string' &&
            path.isAbsolute(saved.activeFile))
        )
      ) {
        throw new Error('Invalid workspace settings');
      }
      this.state = {
        // Existing workspaces predate the first-launch location choice.
        folder: saved.folder === undefined ? defaultFolder : saved.folder,
        projects: [...new Set(saved.projects)],
        openFiles: [...new Set(saved.openFiles ?? (saved.activeFile ? [saved.activeFile] : []))],
        activeFile: saved.activeFile,
      };
    } catch {
      renameSync(this.settings, this.settings + '.backup-' + Date.now());
    }
  }

  update(change) {
    const next = { ...this.state, ...change };
    mkdirSync(path.dirname(this.settings), { recursive: true });
    const temp = this.settings + '.tmp';
    writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(temp, this.settings);
    this.state = next;
  }

  get folder() {
    return this.state.folder ?? this.defaultFolder;
  }

  async setFolder(folder = this.defaultFolder) {
    if (folder === this.defaultFolder) await mkdir(folder, { recursive: true });
    if (!(await stat(folder)).isDirectory()) throw new Error('Choose a workspace folder.');
    this.update({ folder });
  }

  async create(target) {
    if (!path.isAbsolute(target)) throw new Error('Choose a project location.');
    const name = path.basename(target);
    if (
      !name.trim() ||
      /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /^\.+$/.test(name.trim())
    ) {
      throw new Error(
        'Enter a project name without path separators or reserved characters.',
      );
    }
    const project = path.join(path.dirname(target), name.trim().replace(/\s+/g, '-'));
    try {
      await mkdir(project);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('A file or folder with this project name already exists.');
      throw error;
    }
    try {
      return await this.add(project);
    } catch (error) {
      // Only undo the empty directory created by this invocation.
      await rmdir(project).catch(() => {});
      throw error;
    }
  }

  async add(folder) {
    const project = await realpath(folder);
    if (!(await stat(project)).isDirectory())
      throw new Error('Choose a project folder.');
    if (!this.state.projects.includes(project))
      this.update({ projects: [...this.state.projects, project] });
    return project;
  }

  remove(project) {
    this.update({ projects: this.state.projects.filter((p) => p !== project) });
  }

  async resolve(project, relative = '') {
    if (
      !this.state.projects.includes(project) ||
      typeof relative !== 'string' ||
      path.isAbsolute(relative)
    ) {
      throw new Error('Choose a folder in the workspace.');
    }
    const target = await realpath(path.resolve(project, relative));
    if (!contains(project, target))
      throw new Error('The file is outside this project.');
    return target;
  }

  async prepareEntry({ action, project, relative, name }, moveFolder) {
    if (typeof relative !== 'string' || (!relative && action !== 'newFolder') ||
        (relative && path.normalize(relative) !== relative) ||
        relative.split(path.sep).some(part => part.startsWith('.'))) {
      throw new Error('Choose a file or subfolder in the workspace.');
    }
    const source = await this.resolve(project, relative);
    if (source !== path.join(project, relative))
      throw new Error('Choose the original file or folder instead of a link.');
    const info = await lstat(source, { bigint: true });
    const directory = info.isDirectory();
    if (!directory && !info.isFile()) throw new Error('Choose a regular file or folder.');
    const projects = this.state.projects;
    if (action !== 'newFolder' && projects.some(root => contains(source, root)))
      throw new Error('Remove the project from the workspace before changing its folder.');
    if (this.state.folder && ['rename', 'move', 'trash'].includes(action) && contains(source, this.state.folder))
      throw new Error('Choose a different workspace location before changing this folder.');

    const identity = [info.dev, info.ino, info.ctimeNs];
    let destination = null;
    let target = project;
    switch (action) {
      case 'newFolder':
        if (!directory) throw new Error('Choose a folder.');
        destination = path.join(source, checkedName(name));
        break;
      case 'rename':
        destination = path.join(path.dirname(source), checkedName(name));
        break;
      case 'move': {
        if (typeof moveFolder !== 'string' || !path.isAbsolute(moveFolder))
          throw new Error('Choose a folder inside an open project.');
        const folder = path.resolve(moveFolder);
        target = projects.filter(root => contains(root, folder)).sort((a, b) => b.length - a.length)[0];
        if (!target || path.relative(target, folder).split(path.sep).some(part => part.startsWith('.')) ||
            await realpath(folder) !== folder)
          throw new Error('Choose a folder inside an open project.');
        const picked = await lstat(folder, { bigint: true });
        if (!picked.isDirectory()) throw new Error('Choose a folder.');
        identity.push(picked.dev, picked.ino);
        if (directory && contains(source, folder))
          throw new Error('A folder cannot be moved inside itself.');
        destination = path.join(folder, path.basename(source));
        break;
      }
      case 'duplicate':
        destination = await copyDestination(source, directory);
        break;
      case 'trash':
        target = null;
        break;
      default:
        throw new Error('Unknown explorer action.');
    }

    if (destination === source) throw new Error('This item is already there.');
    const conflict = destination && await existingEntry(destination);
    const caseOnly = Boolean(conflict && action === 'rename' && !conflict.isSymbolicLink() &&
      destination.toLowerCase() === source.toLowerCase() && await realpath(destination) === source);
    if (conflict && !caseOnly) throw new Error('A file or folder with this name already exists.');

    return {
      action, source, directory, destination, project: target,
      relative: destination && path.relative(target, destination),
      request: { action, project, relative, name }, moveFolder, caseOnly,
      identity: identity.join(':'),
    };
  }

  async performEntry(change, trashItem) {
    const current = await this.prepareEntry(change.request, change.moveFolder);
    if (current.identity !== change.identity || current.destination !== change.destination ||
        current.source !== change.source || current.project !== change.project) {
      throw new Error('This item changed. Refresh the explorer and try again.');
    }
    const { action, source, directory, destination, caseOnly } = current;
    switch (action) {
      case 'newFolder':
        return mkdir(destination);
      case 'rename':
      case 'move':
        return moveEntry(source, destination, directory, caseOnly);
      case 'duplicate':
        return directory ? copyFolder(source, destination) : copyFile(source, destination, constants.COPYFILE_EXCL);
      case 'trash':
        return trashItem(source);
    }
  }

  async list(project, relative) {
    const folder = await this.resolve(project, relative);
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isFile()))
      .map((e) => ({
        name: e.name,
        directory: e.isDirectory(),
        relative: path.join(relative, e.name),
      }))
      .sort(
        (a, b) =>
          Number(b.directory) - Number(a.directory) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
  }

  setOpenDocuments(openFiles, activeFile) {
    const saved = this.state.openFiles;
    if (activeFile !== this.state.activeFile || openFiles.length !== saved.length ||
        openFiles.some((file, i) => file !== saved[i])) {
      this.update({ openFiles, activeFile });
    }
  }
}

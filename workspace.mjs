import path from 'node:path';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, realpath, rmdir, stat } from 'node:fs/promises';

export function contains(folder, file) {
  const relative = path.relative(folder, file);
  return (
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  );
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

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  nativeImage,
  shell,
} from 'electron';
import {
  mkdir,
  stat,
  realpath,
  rm,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { homedir } from 'node:os';
import { readVimMappings } from './vim-config.mjs';
import electronUpdater from 'electron-updater';
import { StudioUpdates } from './app-updates.mjs';
import { ThemeStore } from './theme-store.mjs';
import { defaultAppearance, resolveAppearance } from './theme-options.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Workspace, contains } from './workspace.mjs';
import { DraftStore, diskState, observeDocument, readVersion, restoreSession, saveVersion, writeExport } from './documents.mjs';
import { EngineManager } from './engine.mjs';
import { runModel } from './checker.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const page = path.join(root, 'dist/ui/index.html');
const mac = process.platform === 'darwin';
// Only the desktop tests opt in, with their own isolated Electron profile.
const backgroundTest = process.env.STUDIO_BACKGROUND_TEST === '1' && app.commandLine.hasSwitch('user-data-dir');
if (backgroundTest) {
  if (mac) app.setActivationPolicy('accessory');
  // Native dialogs can activate a hidden app. Tests supply their own answers
  // to expected prompts. Fail the process rather than show any other prompt.
  const fail = error => {
    console.error('Studio background test failed:', error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  dialog.showErrorBox = (title, message) => fail(title + ' — ' + message);
  for (const method of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showSaveDialog']) {
    dialog[method] = () => fail('Unexpected dialog: ' + method);
  }
  Menu.prototype.popup = () => fail('Unexpected native menu');
}
const trashLabel = process.platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash';
const releases = 'https://github.com/LiamWalsh98/nusmv-studio/releases';
let nonchalance = false;
let windowTheme = resolveAppearance(defaultAppearance());
const uiLabel = text => nonchalance ? text.toLowerCase() : text;
const filters = () => [
  { name: uiLabel('NuSMV models'), extensions: ['smv'] },
  { name: uiLabel('All files'), extensions: ['*'] },
];
let win, engine, workspace, recovery, activeId, dirty = false;
let documents = new Map();
const running = new Map();
const modelArgs = args => args.filter(arg => !arg.startsWith('-') && /\.smv$/i.test(arg));
const externalFiles = modelArgs(process.argv.slice(1)).map(file => path.resolve(file));
function queueFile(file) {
  externalFiles.push(file);
  if (!win && app.isReady() && engine) openWindow();
  else if (win) win.webContents.send('command', 'externalOpen');
}
app.on('open-file', (event, file) => {
  event.preventDefault();
  queueFile(file);
});

function trusted(event) {
  return (
    win &&
    !win.isDestroyed() &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(page).href
  );
}
function handle(name, action) {
  ipcMain.handle(name, (event, ...args) => {
    if (!trusted(event)) throw new Error('Unknown application window.');
    return action(...args);
  });
}
function setDirty(value) {
  dirty = value;
  const currentFile = documents.get(activeId)?.path;
  if (mac) win.setDocumentEdited(value);
  win.setTitle(
    (value ? '• ' : '') +
      (currentFile ? path.basename(currentFile) + ' — ' : '') +
      uiLabel('NuSMV Studio'),
  );
}
function menuAction(label, accelerator, command) {
  return {
    label,
    accelerator,
    click: () => win?.webContents.send('command', command),
  };
}
function studioMenu(template) {
  const menu = Menu.buildFromTemplate(template);
  if (nonchalance) {
    const lower = items => {
      for (const item of items) {
        if (item.label) item.label = uiLabel(item.label);
        if (item.submenu) lower(item.submenu.items);
      }
    };
    lower(menu.items);
  }
  return menu;
}

function installMenu() {
  Menu.setApplicationMenu(studioMenu([
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        menuAction('New Tab', 'CmdOrCtrl+T', 'new'),
        menuAction('New Model', 'CmdOrCtrl+N', 'new'),
        menuAction('New Project…', undefined, 'createProject'),
        menuAction('Add Project Folder…', undefined, 'addProject'),
        menuAction('Choose Workspace Folder…', undefined, 'chooseWorkspace'),
        menuAction('Open…', 'CmdOrCtrl+O', 'open'),
        menuAction('Save', 'CmdOrCtrl+S', 'save'),
        menuAction('Save As…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        { type: 'separator' },
        menuAction('Settings…', 'CmdOrCtrl+,', 'settings'),
        menuAction('Close Tab', 'CmdOrCtrl+W', 'closeTab'),
        { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W' },
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      menuAction('Toggle Project Explorer', 'CmdOrCtrl+B', 'toggleExplorer'),
      menuAction('Toggle Properties and Output', 'CmdOrCtrl+Shift+J', 'toggleResults'),
    ] },
    {
      label: 'Model',
      submenu: [
        menuAction('Check Model', 'CmdOrCtrl+Enter', 'check'),
        menuAction('Show Completions', 'CmdOrCtrl+J', 'suggest'),
        { type: 'separator' },
        menuAction('Find All References', 'Shift+F12', 'references'),
        menuAction('Rename Symbol…', 'F2', 'renameSymbol'),
        menuAction('Format Document', 'Shift+Alt+F', 'format'),
      ],
    },
    { role: 'windowMenu' },
  ]));
}

handle('setAppIcon', data => {
  if (typeof data !== 'string' || data.length > 2_000_000 || !data.startsWith('data:image/png;base64,')) return;
  const bytes = Buffer.from(data.slice('data:image/png;base64,'.length), 'base64');
  if (bytes.length < 24 || bytes.readUInt32BE(16) !== 512 || bytes.readUInt32BE(20) !== 512) return;
  const icon = nativeImage.createFromBuffer(bytes);
  if (icon.isEmpty()) return;
  if (mac) app.dock.setIcon(icon);
  else win.setIcon(icon);
});

function windowBackground() {
  return windowTheme[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].base16.base00;
}

let waitingForFirstFrame = false;
handle('interfaceReady', () => {
  if (!waitingForFirstFrame) return;
  waitingForFirstFrame = false;
  if (!backgroundTest) win.show();
});

function openWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 850,
    minHeight: 600,
    title: uiLabel('NuSMV Studio'),
    titleBarStyle: 'hidden',
    titleBarOverlay: mac ? true : { height: 52, color: '#00000000' },
    ...(mac ? { trafficLightPosition: { x: 16, y: 19 } } : { autoHideMenuBar: true }),
    show: false,
    focusable: !backgroundTest,
    skipTaskbar: backgroundTest,
    backgroundColor: windowBackground(),
    webPreferences: {
      backgroundThrottling: !backgroundTest,
      preload: path.join(root, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  let vimControlKeys = '';
  const navigation = (event, keys) => {
    if (trusted(event) && typeof keys === 'string') vimControlKeys = keys;
  };
  let graphFocused = false;
  const graphFocus = (event, focused) => {
    if (trusted(event)) graphFocused = focused === true;
  };
  ipcMain.on('graphFocus', graphFocus);
  win.once('closed', () => ipcMain.removeListener('graphFocus', graphFocus));
  ipcMain.on('vimNavigation', navigation);
  win.once('closed', () => ipcMain.removeListener('vimNavigation', navigation));
  win.webContents.on('before-input-event', (_, input) => {
    // Ctrl-W is also the native Close Tab accelerator on Windows and Linux.
    const graphShortcut = graphFocused && (input.control || input.meta) && !input.alt && input.key.toLowerCase() === 'z';
    const vimShortcut = !mac && input.control && !input.alt && !input.meta && !input.shift &&
      input.key.length === 1 && vimControlKeys.includes(input.key.toLowerCase());
    win.webContents.setIgnoreMenuShortcuts(graphShortcut || vimShortcut);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  let closing = false;
  win.on('close', (event) => {
    if (
      dirty &&
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: uiLabel('Discard unsaved changes in open tabs?'),
        buttons: ['Keep editing', 'Discard'].map(uiLabel),
        defaultId: 0,
        cancelId: 0,
      }) === 0
    ) {
      restartForUpdate = false;
      event.preventDefault();
      return;
    }
    closing = true;
    if (dirty) {
      try {
        for (const doc of documents.values()) recovery.forget(doc);
      } catch (error) {
        dialog.showErrorBox(uiLabel('Could not discard a recovery copy'), error.message);
      }
    }
  });
  function resetSession() {
    for (const controller of running.values()) controller.abort();
    for (const doc of documents.values()) doc.unwatch?.();
    documents = new Map();
    activeId = null;
    dirty = false;
  }
  win.on('closed', () => {
    resetSession();
    win = null;
  });
  waitingForFirstFrame = true;
  const opening = win;
  const load = () => opening.loadFile(page).catch(error => {
    if (opening.isDestroyed()) return;
    dialog.showErrorBox(uiLabel('Could not open NuSMV Studio'), error.message);
    opening.close();
  });
  let lastCrash = 0;
  opening.webContents.on('render-process-gone', () => {
    if (closing) return;
    documentQueue.then(() => {
      if (win !== opening || closing) return;
      resetSession();
      if (Date.now() - lastCrash < 10000) {
        dialog.showErrorBox(uiLabel('Studio could not restart the editor'),
          uiLabel('Reopen Studio to restore your recovery copies.'));
        opening.close();
        return;
      }
      lastCrash = Date.now();
      void load();
    });
  });
  void load();
}

const appearance = new ThemeStore(path.join(homedir(), '.nusmv-studio-themes.json'));
function syncMode(settings) {
  if (nonchalance !== settings.nonchalance) {
    nonchalance = settings.nonchalance;
    if (win && !win.isDestroyed()) {
      installMenu();
      setDirty(dirty);
    }
  }
  windowTheme = resolveAppearance(settings);
  if (nativeTheme.themeSource !== settings.mode) nativeTheme.themeSource = settings.mode;
  win?.setBackgroundColor(windowBackground());
  return settings;
}
handle('readAppearance', () => syncMode(appearance.read()));
handle('changeAppearance', (action, value) => syncMode(appearance.change(action, value)));
handle('readVimMappings', () => readVimMappings());
handle('appVersion', () => app.getVersion());
handle('workspace', () => ({
  folder: workspace.folder,
  needsLocation: workspace.state.folder === null,
  activeFile: workspace.state.activeFile,
  projects: workspace.state.projects.map((project) => ({
    path: project,
    name: path.basename(project) || project,
  })),
}));
// Only expose commands belonging to this surface. Resolve paths against an
// open document or registered project before offering filesystem actions.
handle('contextMenu', async (surface, context = {}) => {
  const owner = win;
  let file;
  if (surface === 'tab') file = requireDocument(context.id).path;
  if (surface === 'entry') file = await workspace.resolve(context.project, context.relative);
  if (owner.isDestroyed()) return null;
  return new Promise(resolve => {
    const action = (label, id, enabled = true) => ({label, enabled, click: () => resolve(id)});
    const separator = {type: 'separator'};
    const fileActions = file ? [
      {label: 'Copy Path', click: () => clipboard.writeText(file)},
      {label: mac ? 'Reveal in Finder' : process.platform === 'win32' ? 'Show in File Explorer' : 'Show in File Manager',
        click: () => shell.showItemInFolder(file)},
    ] : [];
    let items;
    switch (surface) {
      case 'exportGraph':
        items = [action('SVG image…', 'svg'), action('PNG image…', 'png'), separator, action('Graphviz DOT…', 'dot')];
        break;
      case 'exportTrace':
        items = [action('CSV table…', 'csv'), action('JSON trace…', 'json')];
        break;
      case 'graphField':
        items = [action('Go to Declaration', 'declaration')];
        break;
      case 'editor':
        items = [action('Go to Definition', 'editor.action.revealDefinition', !!context.symbol),
          action('Go to Declaration', 'editor.action.revealDeclaration', !!context.symbol), separator,
          action('Find All References', 'editor.action.referenceSearch.trigger', !!context.symbol),
          action('Rename Symbol…', 'editor.action.rename', !!context.symbol),
          action('Format Document', 'editor.action.formatDocument'), separator,
          action('Undo', 'undo', context.undo), action('Redo', 'redo', context.redo), separator,
          {role:'cut'}, {role:'copy'}, {role:'paste'}, separator, action('Select All', 'selectAll'),
          action('Change All Occurrences', 'occurrences')];
        break;
      case 'workspace':
        items = [action('New Project…', 'createProject'), action('Add Existing Folder…', 'addProject')];
        break;
      case 'entry':
        items = context.directory ? [action('New Model Here', 'newFile'), action('New Folder…', 'newFolder')] : [action('Open', 'open')];
        if (context.relative) items.push(separator, action('Rename…', 'rename'), action('Move…', 'move'), action('Duplicate', 'duplicate'));
        items.push(separator, ...fileActions);
        items.push(separator, context.relative ? action(trashLabel, 'trash') : action('Remove from Workspace', 'removeProject'));
        break;
      case 'tab':
        items = [action('Close Tab', 'close'), ...(file ? [separator, ...fileActions] : [])];
        break;
      case 'editable':
        items = [{role:'cut'}, {role:'copy'}, {role:'paste'}, separator, {role:'selectAll'}];
        break;
      case 'selection':
        items = [{role:'copy'}];
        break;
      default: throw Error('Unknown context menu.');
    }
    const menu = studioMenu(items);
    menu.popup({window: owner, callback: () => setImmediate(() => resolve(null))});
  });
});
handle('setWorkspaceFolder', async mode => {
  if (mode === 'create') {
    const picked = await dialog.showSaveDialog(win, {
      title: uiLabel('Create a new workspace'), buttonLabel: uiLabel('Create workspace'),
      nameFieldLabel: uiLabel('Workspace name:'), defaultPath: workspace.defaultFolder,
      properties: ['createDirectory'],
    });
    if (picked.canceled) return false;
    const folder = path.join(path.dirname(picked.filePath), path.basename(picked.filePath).trim().replace(/\s+/g, '-'));
    await mkdir(folder, {recursive: true});
    await workspace.setFolder(folder);
  } else {
    const open = mode === 'open';
    const picked = await dialog.showOpenDialog(win, {
      title: uiLabel(open ? 'Open existing workspace' : 'Choose workspace folder'),
      buttonLabel: uiLabel(open ? 'Open workspace' : 'Use workspace folder'),
      defaultPath: workspace.folder,
      properties: open ? ['openDirectory'] : ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled) return false;
    const folder = picked.filePaths[0];
    if (open) await workspace.add(folder);
    await workspace.setFolder(folder);
  }
  return true;
});
handle('addProject', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: uiLabel('Add an existing project folder'),
    properties: ['openDirectory'],
  });
  return result.canceled ? null : workspace.add(result.filePaths[0]);
});
handle('createProject', async () => {
  // Older sessions used this default before it had a first-launch setup step.
  if (workspace.state.folder === workspace.defaultFolder)
    await mkdir(workspace.folder, { recursive: true });
  const picked = await dialog.showSaveDialog(win, {
    title: uiLabel('Create a project folder'),
    nameFieldLabel: uiLabel('Project name:'),
    buttonLabel: uiLabel('Create project'),
    defaultPath: path.join(workspace.folder, 'New-project'),
    properties: ['createDirectory'],
  });
  if (picked.canceled) return null;
  const project = await workspace.create(picked.filePath);
  const active = documents.get(activeId);
  if (active && !active.path) active.folder = project;
  return project;
});
handle('removeProject', (project) => workspace.remove(project));
handle('listFolder', async (project, relative) =>
  (await workspace.list(project, relative)).map((entry) => {
    const file = path.join(project, entry.relative);
    return {
      ...entry,
      path: file,
      activeAncestor: Boolean(
        entry.directory &&
        workspace.state.activeFile &&
        contains(file, workspace.state.activeFile),
      ),
    };
  }),
);
// Serialize file dialogs and session mutations, including opens delivered by Finder.
let documentQueue = Promise.resolve();
function documentCommand(name, action) {
  handle(name, (...args) => {
    const owner = win;
    const result = documentQueue.then(() => {
      if (owner !== win) throw new Error('This window was closed.');
      return action(...args);
    });
    documentQueue = result.catch(() => {});
    return result;
  });
}
function requireDocument(id) {
  const doc = documents.get(id);
  if (!doc) throw new Error('This document is no longer open.');
  return doc;
}
function syncSession() {
  const file = documents.get(activeId)?.path ?? null;
  workspace.setOpenDocuments([...documents.values()].map(doc => doc.path).filter(Boolean), file);
  if (mac) win.setRepresentedFilename(file ?? '');
  setDirty(dirty);
}
function metadata(doc) {
  return { id: doc.id, path: doc.path, name: doc.path ? path.basename(doc.path) : null };
}
function watchDocument(doc) {
  observeDocument(doc, id => {
    if (documents.get(id) === doc && win && !win.isDestroyed())
      win.webContents.send('disk-change', id);
  });
}
async function updateDraft(doc, text) {
  if (text === null) {
    if (doc.draft !== undefined) await recovery.discard(doc.id);
    delete doc.draft;
  } else {
    doc.draft = text;
    await recovery.write(doc, text, [...documents.keys()].indexOf(doc.id));
  }
}
documentCommand('draft', async (id, text) => {
  const doc = documents.get(id);
  if (!doc || (text !== null && typeof text !== 'string')) return;
  await updateDraft(doc, text);
});
documentCommand('diskState', id => diskState(requireDocument(id)));
documentCommand('acceptDisk', async (id, revision) => {
  const doc = requireDocument(id);
  const latest = await diskState(doc);
  if (latest.kind !== 'changed' || latest.revision !== revision) return false;
  doc.text = latest.text;
  doc.revision = latest.revision;
  await updateDraft(doc, null);
  return true;
});
function opened(doc) {
  requireDocument(doc.id);
  activeId = doc.id;
  syncSession();
  return { ...metadata(doc), text: doc.text };
}

documentCommand('openProjectFile', async (project, relative) => {
  const session = documents;
  const file = await workspace.resolve(project, relative);
  return opened(await readDocument(file, session));
});
documentCommand('restoreDocuments', async () => {
  const owner = win;
  if (documents.size) throw Error('The session is already open.');
  const restored = await restoreSession(workspace.state, recovery);
  if (owner !== win) throw Error('This window was closed.');
  for (const doc of restored.files) {
    documents.set(doc.id, doc);
    watchDocument(doc);
  }
  activeId = restored.activeId;
  syncSession();
  return {
    documents: restored.files.map(doc => ({ ...metadata(doc), text: doc.text, draft: doc.draft, external: doc.external })),
    activeId,
    unavailable: restored.unavailable,
  };
});
documentCommand('open', async () => {
  const session = documents;
  const picked = await dialog.showOpenDialog(win, { filters: filters(), properties: ['openFile'] });
  return picked.canceled ? null : opened(await readDocument(picked.filePaths[0], session));
});
documentCommand('externalDocument', async () => {
  const file = externalFiles.shift();
  return file ? opened(await readDocument(file)) : null;
});
async function readDocument(file, session = documents) {
  const target = await realpath(file);
  const existing = [...session.values()].find(doc => doc.path === target);
  if (existing) return existing;
  const {text, revision} = await readVersion(target);
  if (text === null) throw Error('File no longer exists.');
  if (session !== documents) throw new Error('This window was closed.');
  const doc = { id: randomUUID(), path: target, text, revision };
  session.set(doc.id, doc);
  watchDocument(doc);
  return doc;
}
documentCommand('newDocument', async (project, relative = '') => {
  const session = documents;
  const active = documents.get(activeId);
  const folder = project ? await workspace.resolve(project, relative)
    : active?.path ? path.dirname(active.path) : active?.folder;
  const doc = { id: randomUUID(), path: null, folder, text: 'MODULE main\n' };
  session.set(doc.id, doc);
  return opened(doc);
});
documentCommand('activateDocument', id => {
  requireDocument(id);
  if (id !== activeId) {
    activeId = id;
    syncSession();
  }
});
function forgetDocument(id) {
  if (!documents.has(id)) return;
  const doc = documents.get(id);
  recovery.forget(doc);
  doc.unwatch?.();
  const ids = [...documents.keys()];
  const index = ids.indexOf(id);
  documents.delete(id);
  if (id === activeId) activeId = ids[index + 1] ?? ids[index - 1] ?? null;
  for (const kind of ['graph', 'check', 'listProperties']) running.get(id + ':' + kind)?.abort();
}
documentCommand('closeDocument', id => {
  forgetDocument(id);
  syncSession();
  return activeId;
});
documentCommand('changeEntry', async (request, dirtyIds) => {
  const owner = win;
  let moveFolder;
  if (request.action === 'move') {
    const file = await workspace.resolve(request.project, request.relative);
    const picked = await dialog.showOpenDialog(owner, {
      title: uiLabel('Move to a folder in an open project'), defaultPath: path.dirname(file),
      buttonLabel: uiLabel('Move here'), properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled) return null;
    moveFolder = picked.filePaths[0];
  }
  const change = await workspace.prepareEntry(request, moveFolder);
  const { action, source, destination, project, relative } = change;
  const affected = [...documents.values()].filter(doc => doc.path && contains(source, doc.path));
  const relocate = file => path.join(destination, path.relative(source, file));
  if (action === 'trash') {
    if ([...documents.values()].some(doc => dirtyIds.includes(doc.id) &&
        (doc.path || doc.folder) && contains(source, doc.path || doc.folder)))
      throw new Error('Save or close edited files before moving this item to the trash.');
    const answer = await dialog.showMessageBox(owner, {
      type: 'warning', message: uiLabel('Move “') + path.basename(source) + uiLabel(process.platform === 'win32' ? '” to the Recycle Bin?' : '” to the Trash?'),
      detail: uiLabel(change.directory ? 'This includes all files and subfolders.' : 'You can restore this file later.'),
      buttons: ['Cancel', trashLabel].map(uiLabel), defaultId: 0, cancelId: 0,
    });
    if (answer.response !== 1) return null;
  } else if (action === 'rename' || action === 'move') {
    if (affected.some(file => [...documents.values()].some(other =>
      file !== other && other.path && !path.relative(other.path, relocate(file.path)))))
      throw new Error('The destination is open in another tab.');
  }
  if (owner !== win) return null;
  await workspace.performEntry(change, file => shell.trashItem(file));
  const changed = [], closed = [];
  if (owner === win && ['move', 'rename', 'trash'].includes(action)) {
    for (const doc of affected) {
      if (action === 'trash') {
        closed.push(doc.id);
        forgetDocument(doc.id);
      } else {
        doc.path = relocate(doc.path);
        watchDocument(doc);
        changed.push(metadata(doc));
      }
    }
    for (const doc of documents.values()) {
      const movedFolder = !doc.path && doc.folder && contains(source, doc.folder);
      if (movedFolder)
        doc.folder = destination ? relocate(doc.folder) : path.dirname(source);
      if ((movedFolder || affected.includes(doc)) && doc.draft !== undefined)
        await updateDraft(doc, doc.draft).catch(error => owner.webContents.send('draft-error', error.message));
    }
    syncSession();
  }
  return {project, relative, changed, closed, activeId};
});
documentCommand('save', async (id, text, saveAs, overwrite) => {
  if (typeof text !== 'string') throw new Error('Invalid document.');
  const doc = requireDocument(id);
  let file = doc.path;
  if (!file || saveAs) {
    const picked = await dialog.showSaveDialog(win, {
      defaultPath: file || path.join(doc.folder || workspace.state.projects[0] || app.getPath('documents'), 'model.smv'),
      filters: filters(),
    });
    if (picked.canceled) return null;
    file = picked.filePath;
  }
  const target = file === doc.path ? file : path.join(await realpath(path.dirname(file)), path.basename(file));
  if ([...documents.values()].some(other => other.id !== id && other.path && !path.relative(other.path, target)))
    throw new Error('This file is open in another tab. Choose a different file or save from its tab.');
  const current = doc.path && !path.relative(doc.path, target);
  const expected = current ? (overwrite ? overwrite.revision : doc.revision) : (await readVersion(target)).revision;
  let result;
  try { result = await saveVersion(target, text, expected); }
  catch (error) {
    if (current && (await diskState(doc)).kind === 'unavailable') return { conflict: true };
    throw error;
  }
  if (result.conflict) {
    if (current) return { conflict: true };
    throw Error('The destination changed while saving. Choose the file again.');
  }
  doc.revision = result.revision;
  doc.path = target;
  doc.text = text;
  if (documents.has(id)) {
    watchDocument(doc);
    syncSession();
    await updateDraft(doc, null);
  }
  return metadata(doc);
});
documentCommand('exportFile', async (id, extension, data, property) => {
  const doc = requireDocument(id);
  const trace = ['json', 'csv'].includes(extension);
  if (!trace && !['svg', 'png', 'dot'].includes(extension)) throw Error('Unknown export format.');
  if (extension === 'png' ? !(data instanceof Uint8Array) : typeof data !== 'string') throw Error('Invalid export data.');
  if (!data.length || Buffer.byteLength(data) > 64 * 1024 * 1024) throw Error('Cannot export this file size.');
  const name = doc.path ? path.parse(doc.path).name : 'model';
  const folder = doc.path ? path.dirname(doc.path) : doc.folder || app.getPath('documents');
  const suffix = trace ? '-trace' + (Number.isSafeInteger(property) ? '-' + property : '') : '-graph';
  const picked = await dialog.showSaveDialog(win, {
    defaultPath: path.join(folder, name + suffix + '.' + extension),
    title: uiLabel(trace ? 'Export counterexample' : 'Export graph'),
    buttonLabel: uiLabel('Export'),
    filters: [{name: extension.toUpperCase(), extensions: [extension]}],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  });
  if (picked.canceled) return null;
  const file = picked.filePath;
  if (path.extname(file).toLowerCase() !== '.' + extension) throw Error('Use a .' + extension + ' file for this export.');
  const target = path.join(await realpath(path.dirname(file)), path.basename(file));
  if ([...documents.values()].some(other => other.path && !path.relative(other.path, target)))
    throw Error('This file is open in Studio. Choose a different name.');
  await writeExport(target, data);
  return path.basename(file);
});
ipcMain.on('dirty', (event, value) => {
  if (trusted(event)) setDirty(value === true);
});
async function adjacentOrderFile(file) {
  if (!file || path.extname(file).toLowerCase() !== '.smv') return null;
  const order = file.slice(0, -4) + '.ord';
  try {
    return (await stat(order)).isFile() ? order : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
for (const kind of ['graph', 'check', 'listProperties']) {
  handle(kind, async (text, optionsOrId, checkId) => {
    const id = kind === 'check' ? checkId : optionsOrId;
    const doc = requireDocument(id);
    const mode = kind === 'check' ? optionsOrId : undefined;
    const key = id + ':' + kind;
    running.get(key)?.abort();
    if (kind === 'check') running.get(id + ':graph')?.abort();
    if (kind === 'graph' && running.get(id + ':check')?.signal.aborted === false)
      throw new Error('Preview paused during verification.');
    const controller = new AbortController();
    running.set(key, controller);
    try {
      const order =
        kind === 'listProperties' ||
        (kind === 'check' && mode?.useOrder !== false)
          ? await adjacentOrderFile(doc.path)
          : null;
      const result = await runModel(
        (await engine.status()).path,
        text,
        kind === 'graph',
        controller.signal,
        kind === 'listProperties' ? 'properties' : mode,
        order,
      );
      if (kind === 'listProperties')
        return { properties: result, order: order && path.basename(order) };
      return result;
    } finally {
      if (running.get(key) === controller) running.delete(key);
    }
  });
}
handle('cancel', (kind, id) => {
  running.get(id + ':' + kind)?.abort();
});
handle('engine', () => engine.status());
handle('chooseEngine', async () => {
  const picked = await dialog.showOpenDialog(win, {
    title: uiLabel('Select NuSMV executable'),
    properties: ['openFile'],
  });
  return picked.canceled ? null : engine.choose(picked.filePaths[0]);
});
handle('engineUpdate', () => engine.update());
handle('installEngine', () => engine.install());
let updates, restartForUpdate = false;
handle('updateStatus', () => updates.state);
handle('appUpdate', () => updates.check());
handle('downloadAppUpdate', () => updates.download());
handle('updatePreferences', patch => {
  const settings = appearance.change('updates', patch);
  updates.configure(settings.updates);
  return updates.state;
});
handle('installAppUpdate', () => {
  if (updates.state.phase !== 'ready') throw Error('Download an update first.');
  if (dirty) throw Error('Save or close edited tabs before restarting to install.');
  restartForUpdate = true;
  app.quit();
});
handle('openRelease', () => shell.openExternal(releases));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_, args, cwd) => {
    for (const file of modelArgs(args.slice(1))) queueFile(path.resolve(cwd, file));
    if (!win) return openWindow();
    if (waitingForFirstFrame || backgroundTest) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(() => {
    if (mac && process.arch === 'arm64') {
      const libs = path.join(root, 'runtime', 'darwin-' + process.arch);
      process.env.DYLD_LIBRARY_PATH = [libs, process.env.DYLD_LIBRARY_PATH]
        .filter(Boolean)
        .join(':');
    }
    workspace = new Workspace(
      app.getPath('userData'),
      path.join(app.getPath('home'), 'Projects', 'NuSMV'),
    );
    engine = new EngineManager(app.getPath('userData'));
    recovery = new DraftStore(app.getPath('userData'));
    const updater = electronUpdater.autoUpdater;
    let preferences;
    try { preferences = syncMode(appearance.read()).updates; }
    catch { preferences = { autoDownload: false, autoInstall: false }; }
    let installing = false;
    updates = new StudioUpdates(updater, preferences, state => {
      win?.webContents.send('update-status', state);
      if (installing && state.phase === 'error') {
        restartForUpdate = false;
        if (!win) openWindow();
        dialog.showErrorBox(uiLabel('Studio update could not be installed'), state.message);
      }
      installing = state.phase === 'installing';
    });
    // The old per-repository credential is no longer used.
    rm(path.join(app.getPath('userData'), 'release-credential'), { force: true }).catch(console.warn);
    app.on('will-quit', event => updates.installOnQuit(event, restartForUpdate));
    const backgroundCheck = () => { if (updates.preferences.autoDownload) void updates.check(); };
    setTimeout(backgroundCheck, 5000).unref();
    setInterval(backgroundCheck, 6 * 60 * 60 * 1000).unref();
    installMenu();
    openWindow();
    app.on('activate', () => {
      if (!win) openWindow();
    });
    app.on('window-all-closed', () => {
      if (!mac) app.quit();
    });
  });
}

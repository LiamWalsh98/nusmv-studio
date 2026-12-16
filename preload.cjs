const { contextBridge, ipcRenderer } = require('electron');
const commands = [
  'appVersion',
  'interfaceReady',
  'setAppIcon',
  'contextMenu',
  'readVimMappings',
  'readAppearance',
  'changeAppearance',
  'open',
  'workspace',
  'listFolder',
  'changeEntry',
  'createProject',
  'setWorkspaceFolder',
  'addProject',
  'removeProject',
  'openProjectFile',
  'restoreDocuments',
  'activateDocument',
  'closeDocument',
  'externalDocument',
  'save',
  'exportFile',
  'draft',
  'diskState',
  'acceptDisk',
  'newDocument',
  'check',
  'graph',
  'listProperties',
  'cancel',
  'engine',
  'chooseEngine',
  'engineUpdate',
  'installEngine',
  'appUpdate',
  'openRelease',
  'updateStatus',
  'updatePreferences',
  'downloadAppUpdate',
  'installAppUpdate',
];
contextBridge.exposeInMainWorld('studio', {
  ...Object.fromEntries(
    commands.map((name) => [
      name,
      (...args) => ipcRenderer.invoke(name, ...args),
    ]),
  ),
  graphFocus: focused => ipcRenderer.send('graphFocus', focused === true),
  vimNavigation: keys => ipcRenderer.send('vimNavigation', keys),
  dirty: (value) => ipcRenderer.send('dirty', value === true),
  onDiskChange: callback => ipcRenderer.on('disk-change', (_, id) => callback(id)),
  onDraftError: callback => ipcRenderer.on('draft-error', (_, message) => callback(message)),
  onUpdateStatus: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('update-status', listener);
    return () => ipcRenderer.removeListener('update-status', listener);
  },
  onCommand: (callback) => {
    const listener = (_, action) => callback(action);
    ipcRenderer.on('command', listener);
    return () => ipcRenderer.removeListener('command', listener);
  },
});

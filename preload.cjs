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

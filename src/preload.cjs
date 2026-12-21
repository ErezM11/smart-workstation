const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('workstation', {
  state: () => ipcRenderer.invoke('state'),
  createProfile: (name) => ipcRenderer.invoke('create-profile', name),
  selectProfile: (id) => ipcRenderer.invoke('select-profile', id),
  setName: (profileId, name) => ipcRenderer.invoke('set-name', profileId, name),
  setAutomaticRecognition: (id, enabled) => ipcRenderer.invoke('set-automatic-recognition', id, enabled),
  deleteProfile: (id) => ipcRenderer.invoke('delete-profile', id),
  chooseApplications: () => ipcRenderer.invoke('choose-applications'),
  chooseCode: () => ipcRenderer.invoke('choose-code'),
  chooseProjectFolders: () => ipcRenderer.invoke('choose-project-folders'),
  listDisplays: () => ipcRenderer.invoke('list-displays'),
  getStartup: () => ipcRenderer.invoke('get-startup'),
  setStartup: (enabled) => ipcRenderer.invoke('set-startup', enabled),
  saveWorkspace: (profileId, workspace) => ipcRenderer.invoke('save-workspace', profileId, workspace),
  deleteWorkspace: (profileId, id) => ipcRenderer.invoke('delete-workspace', profileId, id),
  launchWorkspace: (profileId, id) => ipcRenderer.invoke('launch-workspace', profileId, id),
  beginCapture: (mode) => ipcRenderer.invoke('begin-capture', mode),
  endCapture: (id) => ipcRenderer.invoke('end-capture', id),
  captureHeartbeat: (id) => ipcRenderer.invoke('capture-heartbeat', id),
  checkFace: (id, observation) => ipcRenderer.invoke('check-face', id, observation),
  finishRecognition: (id) => ipcRenderer.invoke('finish-recognition', id),
  enroll: (id, samples) => ipcRenderer.invoke('enroll', id, samples),
  clearFace: (profileId) => ipcRenderer.invoke('clear-face', profileId),
  onState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  },
});

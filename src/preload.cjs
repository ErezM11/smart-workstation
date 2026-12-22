const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (error) {
    const prefix = `Error invoking remote method '${channel}': `;
    const message = error.message?.startsWith(prefix)
      ? error.message.slice(prefix.length).replace(/^Error: /u, '')
      : error.message;
    throw new Error(message || 'Smart Workstation could not complete this action.');
  }
}

contextBridge.exposeInMainWorld('workstation', {
  state: () => invoke('state'),
  createProfile: (name) => invoke('create-profile', name),
  selectProfile: (id) => invoke('select-profile', id),
  setName: (profileId, name) => invoke('set-name', profileId, name),
  setAutomaticRecognition: (id, enabled) => invoke('set-automatic-recognition', id, enabled),
  deleteProfile: (id) => invoke('delete-profile', id),
  beginWorkspaceEdit: (id) => invoke('begin-workspace-edit', id),
  endWorkspaceEdit: (id) => invoke('end-workspace-edit', id),
  chooseApplications: (editId, single = false) => invoke('choose-applications', editId, single),
  chooseCode: (editId) => invoke('choose-code', editId),
  chooseProjectFolders: (editId) => invoke('choose-project-folders', editId),
  listDisplays: () => invoke('list-displays'),
  getStartup: () => invoke('get-startup'),
  setStartup: (enabled) => invoke('set-startup', enabled),
  saveWorkspace: (profileId, workspace, editId) => invoke('save-workspace', profileId, workspace, editId),
  deleteWorkspace: (profileId, id) => invoke('delete-workspace', profileId, id),
  launchWorkspace: (profileId, id) => invoke('launch-workspace', profileId, id),
  beginCapture: (mode) => invoke('begin-capture', mode),
  endCapture: (id) => invoke('end-capture', id),
  captureHeartbeat: (id) => invoke('capture-heartbeat', id),
  checkFace: (id, observation) => invoke('check-face', id, observation),
  finishRecognition: (id) => invoke('finish-recognition', id),
  enroll: (id, samples) => invoke('enroll', id, samples),
  clearFace: (profileId) => invoke('clear-face', profileId),
  onState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  },
});

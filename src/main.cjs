const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerMonitor, protocol, safeStorage, session, shell, Tray } = require('electron');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { extname, join } = require('node:path');
const { newProfile, profileStore } = require('./profile-store.cjs');
const { MATCH_THRESHOLD, findProfileMatch, isEmbedding, validSamples, similarity, StableFaceMatch } = require('./recognition.cjs');
const { isCode, pathKey, saveWorkspace, text } = require('./workspaces.cjs');
const { launchWorkspace, launchApplication } = require('./workspace-launch.cjs');
const { targetIdentity } = require('./executable-approval.cjs');
const { createWindowsAutomation } = require('./windows-automation.cjs');
const { createWindowsStartup } = require('./windows-startup.cjs');

const automation = createWindowsAutomation(app.isPackaged
  ? join(process.resourcesPath, 'windows-automation.exe')
  : join(__dirname, '..', 'dist', 'native', 'windows-automation.exe'),
app.isPackaged ? require('../dist/native-helper.json').sha256 : undefined);
const startup = createWindowsStartup(app);
for (const flag of ['no-proxy-server', 'disable-background-networking', 'disable-component-update', 'disable-domain-reliability']) {
  app.commandLine.appendSwitch(flag);
}
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');

const origin = 'workstation://local';
const dashboardUrl = `${origin}/index.html`;
const assets = new Set([
  '/index.html', '/dashboard.js', '/dashboard.css', '/inference.worker.js',
  '/runtime/ort.wasm.min.mjs', '/runtime/ort-wasm-simd-threaded.mjs',
  '/runtime/ort-wasm-simd-threaded.wasm', '/models/yunet.onnx', '/models/sface.onnx',
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream',
};
const contentPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
protocol.registerSchemesAsPrivileged([{ scheme: 'workstation', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true,
} }]);

async function serveAsset(request) {
  const url = new URL(request.url);
  if (url.host !== 'local' || !assets.has(url.pathname)) return new Response(null, { status: 404 });
  const bytes = await readFile(join(__dirname, '..', 'dist', url.pathname.slice(1)));
  return new Response(bytes, { headers: {
    'Content-Type': contentTypes[extname(url.pathname)], 'Content-Security-Policy': contentPolicy,
  } });
}

let window;
let tray;
let store;
let profiles;
let activeProfileId;
let recognized = false;
let startupPending = false;
let capture;
let watchdog;
let locked = false;
let suspended = false;
let quitting = false;
let launching = false;
let changes = Promise.resolve();
let workspaceEdit;
let choosing = false;

function cameraAvailable() {
  return Boolean(window?.isVisible() && !window.isMinimized() && !locked && !suspended && !quitting);
}

function validCapture(id) {
  return cameraAvailable() && capture && !capture.revoked && capture.id === id && performance.now() < capture.deadline;
}

function clearCapture() {
  clearInterval(watchdog);
  capture = undefined;
}

function revokeCapture() {
  if (capture && !capture.revoked) capture.revoked = performance.now() + 1_250;
}

function monitorCapture() {
  const now = performance.now();
  if (now < capture.deadline && now - capture.heartbeat < 4_000 && (!capture.revoked || now < capture.revoked)) return;
  clearCapture();
  if (!window.webContents.isDestroyed()) window.webContents.forcefullyCrashRenderer();
}

function state() {
  const active = profiles.find((profile) => profile.id === activeProfileId);
  return {
    profiles: profiles.map(({ id, displayName, samples }) => ({ id, displayName, enrolled: Boolean(samples) })),
    active: active && { id: active.id, displayName: active.displayName, workspaces: active.workspaces,
      enrolled: Boolean(active.samples), faceError: active.faceError, automaticRecognition: active.automaticRecognition === true },
    recognized, cameraAvailable: cameraAvailable(), startupPending,
  };
}

function publish() {
  if (window && !window.isDestroyed() && !window.webContents.isCrashed()) window.webContents.send('state', state());
}

function syncWindowState() {
  if (!cameraAvailable()) revokeCapture();
  publish();
}

function createTrayIcon() {
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 3; y < 29; y += 1) {
    for (let x = 3; x < 29; x += 1) {
      const stroke = (x < 7 || x >= 25) && (y < 12 || y >= 20)
        || (y < 7 || y >= 25) && (x < 12 || x >= 20)
        || (x - 15.5) ** 2 + (y - 15.5) ** 2 < 18;
      if (stroke) pixels.set([255, 119, 93, 255], (y * size + x) * 4);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size });
}

function showDashboard() {
  if (window.webContents.isCrashed()) window.webContents.reload();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== dashboardUrl || event.senderFrame.parent !== null) {
      throw new Error('Unexpected renderer.');
    }
    if (!['state', 'end-capture', 'end-workspace-edit'].includes(channel) && !cameraAvailable()) throw new Error('Open Smart Workstation to perform this action.');
    return action(...args);
  });
}

function serializeChange(action) {
  const operation = changes.then(action);
  changes = operation.catch(() => {});
  return operation;
}

async function persistProfiles(next) {
  await store.save(next);
  profiles = next;
}

async function updateProfile(next) {
  await persistProfiles(profiles.map((profile) => profile.id === next.id ? next : profile));
  publish();
}

function activeProfile(id) {
  const profile = profiles.find((entry) => entry.id === id && entry.id === activeProfileId);
  if (!profile) throw new Error('Select this local profile first.');
  return profile;
}

function activateProfile(id, matched) {
  revokeCapture();
  workspaceEdit = undefined;
  startupPending = false;
  activeProfileId = id;
  recognized = matched;
  publish();
}

function identity(path, folder) {
  return targetIdentity(path, folder, automation.checkDrive);
}

function activeEdit(id) {
  if (!workspaceEdit || workspaceEdit.id !== id || workspaceEdit.profileId !== activeProfileId) {
    throw new Error('Reopen the workspace editor to choose files.');
  }
  return workspaceEdit;
}

async function pick(id, options, folder = false, validate = () => true) {
  if (choosing) throw new Error('Finish the open file picker first.');
  const edit = activeEdit(id);
  const grants = folder ? edit.folders : edit.applications;
  choosing = true;
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, options);
    if (canceled) return [];
    if (filePaths.length > 20) throw new Error('Choose up to 20 paths at a time.');
    if (!filePaths.every(validate)) throw new Error('Choose an installed VS Code executable.');
    const fingerprints = await Promise.all(filePaths.map((path) => identity(path, folder)));
    activeEdit(id);
    for (const [index, path] of filePaths.entries()) {
      if (grants.size >= 100) grants.delete(grants.keys().next().value);
      grants.set(pathKey(path), fingerprints[index]);
    }
    return filePaths;
  } finally {
    choosing = false;
  }
}

const executablePaths = (workspace) => [
  ...workspace.applications, ...(workspace.automation?.vscode ? [workspace.automation.vscode.executable] : []),
];
const projectPaths = (workspace) => workspace.automation?.vscode?.folders ?? [];

function scopedApprovals(profile, applications = [], folders = []) {
  return Object.fromEntries([['applications', executablePaths, applications], ['folders', projectPaths, folders]].map(([type, paths, added]) => {
    const allowed = new Map([...Object.entries(profile.approvals?.[type] ?? {}), ...added]);
    const used = new Set(profile.workspaces.flatMap(paths).map(pathKey));
    return [type, Object.fromEntries([...allowed].filter(([path]) => used.has(path)))];
  }));
}

async function reviewLaunch(profile, workspace) {
  const candidates = [];
  const known = { applications: new Map(), folders: new Map() };
  const missing = new Set();
  const paths = [...new Set(executablePaths(workspace))].map((path) => ({ type: 'applications', path }));
  paths.push(...projectPaths(workspace).map((path) => ({ type: 'folders', path })));
  const results = await Promise.all(paths.map(async ({ type, path }) => {
    const fingerprint = await identity(path, type === 'folders').catch((error) => {
      if (error.code === 'ENOENT') missing.add(pathKey(path));
    });
    return { type, path, fingerprint };
  }));
  for (const { type, path, fingerprint } of results) {
    if (!fingerprint) continue;
    if (profile.approvals?.[type]?.[pathKey(path)] === fingerprint) known[type].set(pathKey(path), fingerprint);
    else candidates.push({ type, path, fingerprint });
  }
  if (candidates.length) {
    const confirmation = await dialog.showMessageBox(window, {
      type: 'warning', message: 'Approve these applications and project folders?',
      detail: `These paths are new or have changed since approval. Only approve files and folders you trust.\n\n${candidates.map(({ path }) => path).join('\n')}`,
      buttons: ['Skip these actions', 'Approve listed paths'], cancelId: 0, defaultId: 0,
    });
    if (confirmation.response === 1) {
      for (const { type, path, fingerprint } of candidates) known[type].set(pathKey(path), fingerprint);
      await serializeChange(() => {
        const current = activeProfile(profile.id);
        return updateProfile({ ...current, approvals: scopedApprovals(current, known.applications, known.folders) });
      });
    }
  }
  if (!activeProfile(profile.id).workspaces.includes(workspace)) throw new Error('This workspace changed. Open it again to use the updated settings.');
  return async (path, folder = false, recheck = true) => {
    const key = pathKey(path);
    if (missing.has(key)) {
      throw new Error(folder ? 'This project folder moved or no longer exists. Choose its current location in the workspace editor.'
        : 'This executable moved or no longer exists. Select its current location in the workspace editor.');
    }
    const expected = known[folder ? 'folders' : 'applications'].get(key);
    if (!expected || (recheck && expected !== await identity(path, folder).catch(() => undefined))) {
      throw new Error('This path is unavailable, has changed, or needs approval.');
    }
  };
}

function registerSettings() {
  handle('create-profile', (name) => serializeChange(async () => {
    if (profiles.length >= 50) throw new Error('Up to 50 local profiles are supported.');
    const profile = newProfile(text(name, 'Display name'));
    await persistProfiles([...profiles, profile]);
    activateProfile(profile.id, false);
  }));
  handle('select-profile', (id) => {
    if (!profiles.some((profile) => profile.id === id)) throw new Error('This local profile is unavailable.');
    activateProfile(id, id === activeProfileId && recognized);
  });
  handle('set-name', (id, value) => serializeChange(() => updateProfile({ ...activeProfile(id), displayName: text(value, 'Display name', true) })));
  handle('set-automatic-recognition', (id, enabled) => serializeChange(() => {
    const profile = activeProfile(id);
    if (typeof enabled !== 'boolean' || (enabled && !profile.samples)) throw new Error('Enroll a face before enabling automatic recognition.');
    return updateProfile({ ...profile, automaticRecognition: enabled });
  }));
  handle('delete-profile', (id) => serializeChange(async () => {
    activeProfile(id);
    const result = await dialog.showMessageBox(window, {
      type: 'warning', message: 'Delete this local profile?', detail: 'The saved face, name, and all of its workspaces will be removed.',
      buttons: ['Keep profile', 'Delete profile'], defaultId: 0, cancelId: 0,
    });
    if (result.response !== 1) return false;
    activeProfile(id);
    await store.removeRecoveryArchives();
    await persistProfiles(profiles.filter((profile) => profile.id !== id));
    activateProfile(undefined, false);
    return true;
  }));
  handle('get-startup', startup.status);
  handle('set-startup', (enabled) => serializeChange(async () => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid Windows startup preference.');
    const current = startup.status();
    if (current.enabled === enabled) return current;
    if (enabled) {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', message: 'Open Smart Workstation when you sign in to Windows?',
        buttons: ['Cancel', 'Enable Windows startup'], defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return current;
    }
    return startup.set(enabled);
  }));
  handle('list-displays', automation.listDisplays);
  handle('begin-workspace-edit', (profileId) => {
    activeProfile(profileId);
    workspaceEdit = { id: randomUUID(), profileId, applications: new Map(), folders: new Map() };
    return workspaceEdit.id;
  });
  handle('end-workspace-edit', (id) => {
    if (workspaceEdit?.id === id) workspaceEdit = undefined;
  });
  handle('choose-applications', (id, single) => pick(id, {
    title: single === true ? 'Choose a replacement application' : 'Choose Windows applications',
    properties: single === true ? ['openFile'] : ['openFile', 'multiSelections'],
    filters: [{ name: 'Applications', extensions: ['exe'] }],
  }));
  handle('choose-code', async (id) => {
    const [path] = await pick(id, {
      title: 'Choose Code.exe or Code - Insiders.exe', properties: ['openFile'], filters: [{ name: 'Executables', extensions: ['exe'] }],
    }, false, isCode);
    if (!path) return null;
    return path;
  });
  handle('choose-project-folders', (id) => pick(id, { title: 'Choose VS Code project folders', properties: ['openDirectory', 'multiSelections'] }, true));
  handle('save-workspace', (profileId, input, id) => serializeChange(() => {
    const profile = activeProfile(profileId);
    const { applications, folders } = activeEdit(id);
    const next = saveWorkspace(profile, input, [...applications.keys(), ...profile.workspaces.flatMap(executablePaths)],
      [...folders.keys(), ...profile.workspaces.flatMap(projectPaths)]);
    const saved = next.workspaces.find((workspace) => workspace.id === input?.id) ?? next.workspaces.at(-1);
    const usedApplications = new Set(executablePaths(saved).map(pathKey));
    const usedFolders = new Set(projectPaths(saved).map(pathKey));
    next.approvals = scopedApprovals(next,
      [...applications].filter(([path]) => usedApplications.has(path)),
      [...folders].filter(([path]) => usedFolders.has(path)));
    return updateProfile(next);
  }));
  handle('delete-workspace', (profileId, id) => serializeChange(async () => {
    const profile = activeProfile(profileId);
    if (!profile.workspaces.some((workspace) => workspace.id === id)) throw new Error('This workspace no longer exists.');
    const next = { ...profile, workspaces: profile.workspaces.filter((workspace) => workspace.id !== id) };
    await updateProfile({ ...next, approvals: scopedApprovals(next) });
  }));
  handle('launch-workspace', async (profileId, id) => {
    if (launching) throw new Error('A workspace is already opening.');
    const profile = activeProfile(profileId);
    const workspace = profile.workspaces.find((entry) => entry.id === id);
    if (!workspace) throw new Error('This workspace no longer exists.');
    launching = true;
    try {
      const verify = await reviewLaunch(profile, workspace);
      return await launchWorkspace(workspace, {
        ...automation, openWebsite: (url) => shell.openExternal(url),
        verifyFolder: (path) => verify(path, true),
        async launch(path, args) { await verify(path); return launchApplication(path, args); },
        async inspectApplication(path) { await verify(path, false, false); return automation.inspectApplication(path); },
        async activateWindow(path, handle) { await verify(path); return automation.activateWindow(path, handle); },
        async placeWindow(path, handle, rule) { await verify(path); return automation.placeWindow(path, handle, rule); },
      });
    } finally {
      launching = false;
    }
  });
}

function registerRecognition() {
  handle('begin-capture', (mode) => {
    if (!['startup', 'switch', 'enroll'].includes(mode)) throw new Error('Unknown capture mode.');
    if (mode === 'startup' && !startupPending) throw new Error('The automatic recognition attempt has already ended.');
    startupPending = false;
    publish();
    if (!cameraAvailable()) throw new Error('Open Smart Workstation to use the camera.');
    if (capture) throw new Error('Wait for the previous camera attempt to finish.');
    if (mode === 'enroll') activeProfile(activeProfileId);
    else if (!profiles.some((profile) => profile.samples)) throw new Error('No usable face enrollment is available. You can select a profile manually and enroll a face in Settings.');
    capture = { id: randomUUID(), mode, profileId: mode === 'enroll' ? activeProfileId : undefined,
      deadline: performance.now() + (mode === 'enroll' ? 45_000 : 20_000), heartbeat: performance.now(), match: new StableFaceMatch() };
    watchdog = setInterval(monitorCapture, 250);
    return capture.id;
  });
  handle('end-capture', (id) => { if (capture && capture.id === id) clearCapture(); });
  handle('capture-heartbeat', (id) => {
    if (validCapture(id)) capture.heartbeat = performance.now();
  });
  handle('check-face', (id, observation) => {
    if (!validCapture(id) || capture.mode === 'enroll') return 'stopped';
    const kind = observation?.kind;
    const result = kind === 'face' && isEmbedding(observation.embedding)
      ? findProfileMatch(observation.embedding, capture.mode === 'startup' ? profiles.filter((profile) => profile.automaticRecognition) : profiles)
      : { kind: ['empty', 'multiple', 'unclear'].includes(kind) ? kind : 'unknown' };
    if (capture.match.observe(result.profileId, performance.now())) {
      capture.matchedProfileId = result.profileId;
      return 'recognized';
    }
    return result.kind;
  });
  handle('finish-recognition', (id) => {
    if (!validCapture(id) || !capture.matchedProfileId) throw new Error('Recognition was interrupted. Please try again.');
    const idToActivate = capture.matchedProfileId;
    clearCapture();
    activateProfile(idToActivate, true);
  });
  handle('enroll', (id, samples) => {
    if (!validCapture(id) || capture.mode !== 'enroll') throw new Error('Start a new enrollment to save your face.');
    const profileId = capture.profileId;
    clearCapture();
    if (!validSamples(samples) || samples.some((sample) => similarity(sample, samples[0]) < MATCH_THRESHOLD)) {
      throw new Error('The face samples were inconsistent. Keep one person in view and try again.');
    }
    return serializeChange(async () => {
      const profile = activeProfile(profileId);
      const others = profiles.filter((entry) => entry.id !== profileId);
      const matchedIds = samples.map((sample) => findProfileMatch(sample, others).profileId);
      if (matchedIds.some((id) => id && matchedIds.filter((match) => match === id).length >= 3)) {
        throw new Error('This face already matches another local profile. Choose that profile or enroll a different face.');
      }
      await updateProfile(await store.enroll(profile, samples));
    });
  });
  handle('clear-face', (profileId) => serializeChange(async () => {
    const profile = activeProfile(profileId);
    const result = await dialog.showMessageBox(window, {
      type: 'question', message: 'Delete your saved face profile?', detail: 'Your name and workspaces will stay available.',
      buttons: ['Keep face profile', 'Delete face profile'], cancelId: 0, defaultId: 0,
    });
    if (result.response !== 1) return false;
    activeProfile(profileId);
    await store.removeRecoveryArchives();
    await updateProfile({ ...profile, samples: undefined, ciphertext: undefined, faceError: undefined, automaticRecognition: false });
    return true;
  }));
}

async function loadLocalData() {
  const userData = app.getPath('userData');
  store = profileStore(join(userData, 'profile.json'), join(userData, 'settings.json'), safeStorage);
  try {
    profiles = await store.load();
  } catch {
    const backup = await store.loadBackup().catch(() => undefined);
    const readable = backup ? [] : await store.loadReadableProfiles().catch(() => []);
    const choices = ['Close'];
    if (backup) choices.push('Restore backup');
    else if (readable.length) choices.push('Recover readable profiles');
    choices.push('Start fresh');
    const { response } = await dialog.showMessageBox({
      type: 'warning', title: 'Smart Workstation', message: 'Your local profiles could not be opened.',
      detail: 'Close the app to retry later, or continue with recovery. Recovery saves an encrypted copy of the original files in the app data folder.',
      buttons: choices,
      defaultId: 0, cancelId: 0,
    });
    if (response === 0) return false;
    profiles = await store.recover(choices[response] === 'Start fresh' ? [newProfile()] : backup ?? readable);
    return true;
  }
  startupPending = profiles.some((profile) => profile.samples && profile.automaticRecognition);
  return true;
}

async function start() {
  if (process.platform !== 'win32') throw new Error('Smart Workstation targets Windows.');
  await automation.verifyHelper();
  if (!await loadLocalData()) {
    app.quit();
    return;
  }
  const localSession = session.fromPartition('workstation');
  localSession.protocol.handle('workstation', serveAsset);
  await localSession.setProxy({ mode: 'direct' });
  localSession.setDevicePermissionHandler(() => false);
  localSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  localSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    callback({ cancel: url.protocol !== 'workstation:' || url.host !== 'local' || !assets.has(url.pathname)
      || Boolean(url.search || url.username || url.password) });
  });
  localSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    Boolean(capture && validCapture(capture.id) && !capture.matchedProfileId && contents === window?.webContents && permission === 'media' && requestingOrigin === origin
      && details.isMainFrame && details.mediaType === 'video'));
  localSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(Boolean(capture && validCapture(capture.id) && !capture.matchedProfileId && contents === window?.webContents && permission === 'media' && details.isMainFrame
      && details.requestingUrl === dashboardUrl && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video'));
  });
  handle('state', state);
  registerSettings();
  registerRecognition();
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Smart Workstation');
  tray.on('click', showDashboard);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Smart Workstation', click: showDashboard },
    { label: 'Quit', click: () => app.quit() },
  ]));
  window = new BrowserWindow({
    show: false, width: 1120, height: 800, minWidth: 580, minHeight: 540, backgroundColor: '#f6f5fa', autoHideMenuBar: true,
    webPreferences: { session: localSession, preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: !app.isPackaged, spellcheck: false },
  });
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  for (const event of ['show', 'hide', 'minimize', 'restore']) window.on(event, syncWindowState);
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-redirect', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('render-process-gone', () => {
    workspaceEdit = undefined;
    clearCapture();
    startupPending = false;
    if (!quitting && window.isVisible() && !window.isMinimized()) window.webContents.reload();
  });
  powerMonitor.on('lock-screen', () => { locked = true; syncWindowState(); });
  powerMonitor.on('unlock-screen', () => { locked = false; syncWindowState(); });
  powerMonitor.on('suspend', () => { suspended = true; syncWindowState(); });
  powerMonitor.on('resume', () => { suspended = false; syncWindowState(); });
  await window.loadURL(dashboardUrl);
  showDashboard();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (window) showDashboard(); });
  app.on('before-quit', () => { quitting = true; clearCapture(); });
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox('Smart Workstation could not start', error.message);
    app.quit();
  });
}

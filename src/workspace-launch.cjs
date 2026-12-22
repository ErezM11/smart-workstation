const { spawn } = require('node:child_process');
const { stat } = require('node:fs/promises');
const { win32 } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { pathKey, webUrl } = require('./workspaces.cjs');

function launchApplication(executable, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: win32.dirname(executable), detached: true, stdio: 'ignore' });
    child.once('error', (error) => reject(new Error(error.code === 'ENOENT' ? 'The executable or its folder was not found.' : 'Windows could not start this executable.')));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openProject(editor, folder, launch) {
  const directory = await stat(folder).catch(() => null);
  if (!directory?.isDirectory()) throw new Error('The configured project folder is unavailable.');
  const flags = { default: [], new: ['--new-window'], reuse: ['--reuse-window'] };
  await launch(editor.executable, [...flags[editor.windowMode], folder]);
}

async function attempt(kind, label, action) {
  try {
    return { kind, label, status: 'succeeded', ...await action() };
  } catch (error) {
    return { kind, label, status: error.unsupported ? 'unsupported' : 'failed', detail: error.message || 'Windows could not complete this action.' };
  }
}

async function findWindow(application, inspectApplication, previousWindows, allowExisting, timeout) {
  const deadline = performance.now() + timeout;
  let observed = new Set();
  do {
    const { windows } = await inspectApplication(application);
    const candidates = windows.filter((handle) => !previousWindows.includes(handle));
    const ready = candidates.find((handle) => observed.has(handle));
    if (ready) return { handle: ready, existing: false };
    observed = new Set(candidates);
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      const existing = allowExisting && windows.find((handle) => previousWindows.includes(handle));
      if (existing) return { handle: existing, existing: true };
      break;
    }
    await delay(Math.min(300, remaining));
  } while (true);
  throw new Error('No matching desktop window appeared. The app may use a tray icon, a different executable, or a protected window.');
}

async function launchWorkspace(workspace, windows, { windowTimeout = 7_000 } = {}) {
  const { launch = launchApplication } = windows;
  const { reuseRunning = true, volume, brightness, vscode, windows: layouts = [] } = workspace.automation ?? {};
  // An unchanged workspace still defaults to reusing an exact match for its executable.
  const codeHasLayout = vscode && layouts.some(({ application }) => pathKey(application) === pathKey(vscode.executable));
  const codeBaseline = codeHasLayout
    ? windows.inspectApplication(vscode.executable).catch((error) => ({ error }))
    : Promise.resolve({ windows: [] });
  const codeActions = vscode ? Promise.all(vscode.folders.map((folder) => attempt('project', `VS Code · ${win32.basename(folder) || folder}`, async () => {
    await codeBaseline;
    await windows.verifyFolder?.(folder);
    await openProject(vscode, folder, launch);
    return { detail: `Folder request sent to VS Code. ${folder}` };
  }))) : Promise.resolve([]);

  const appActions = workspace.applications.map(async (application) => {
    const name = win32.basename(application);
    const layout = layouts.find((entry) => pathKey(entry.application) === pathKey(application));
    let projectWindow = false;
    let reusedWindow;
    let previousWindows = [];
    const app = await attempt('application', name, async () => {
      if (vscode && pathKey(vscode.executable) === pathKey(application) && (await codeActions).some(({ status }) => status === 'succeeded')) {
        projectWindow = true;
        return { detail: 'Started through the VS Code project action.' };
      }
      if (reuseRunning || layout) {
        const running = await windows.inspectApplication(application);
        if (reuseRunning && running.inaccessible) throw new Error('Windows could not identify a similarly named running process. Check its permissions or turn off app reuse for this workspace.');
        if (reuseRunning && running.windows.length) {
          reusedWindow = running.windows[0];
          if (layout) return { status: 'reused', detail: 'Using the existing window for placement.' };
          const focused = await windows.activateWindow(application, reusedWindow);
          return { status: 'reused', detail: focused ? 'Activated the existing window.' : 'The existing window is available. Windows kept the current app in the foreground.' };
        }
        previousWindows = running.windows;
      }
      await launch(application);
      return { detail: 'Windows started the executable.' };
    });
    if (!layout) return [app];
    const placement = await attempt('position', `${name} window`, async () => {
      if (app.status === 'failed' || app.status === 'unsupported') return { status: 'skipped', detail: 'The application could not be opened or reused.' };
      if (projectWindow) {
        const baseline = await codeBaseline;
        if (baseline.error) throw baseline.error;
        previousWindows = baseline.windows;
      }
      const { handle, existing } = reusedWindow ? { handle: reusedWindow, existing: true }
        : await findWindow(application, windows.inspectApplication, previousWindows,
          !projectWindow || vscode.windowMode !== 'new', windowTimeout);
      await windows.placeWindow(application, handle, layout);
      return { detail: existing ? 'Moved the existing window to the configured display and position.' : 'Moved to the configured display and position.' };
    });
    return [app, placement];
  });

  const otherActions = workspace.urls.map((url) => attempt('website', websiteLabel(url), async () => {
    const target = new URL(webUrl(url));
    if (target.protocol === 'http:' && !workspace.automation?.allowHttp) throw new Error('Enable unencrypted HTTP in this workspace before opening this website.');
    try {
      await windows.openWebsite(target.href);
    } catch {
      throw new Error('Windows could not open the website in your default browser.');
    }
    return { detail: 'Sent to your default browser.' };
  }));
  if (volume !== undefined) otherActions.push(attempt('volume', 'System volume', async () => {
    await windows.setVolume(volume);
    return { detail: `Set the default output volume to ${volume}%.` };
  }));
  if (brightness) otherActions.push(attempt('brightness', 'Screen brightness', async () => {
    await windows.setBrightness(brightness);
    return { detail: `Set the selected display to ${brightness.level}%.` };
  }));

  const [applications, projects, other] = await Promise.all([Promise.all(appActions), codeActions, Promise.all(otherActions)]);
  return [...applications.flat(), ...projects, ...other];
}

function websiteLabel(value) {
  try { return new URL(webUrl(value)).origin; } catch { return 'Website'; }
}

module.exports = { launchWorkspace, launchApplication };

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

async function findWindow(application, inspectApplication, previousWindows) {
  const deadline = performance.now() + 7_000;
  do {
    const { windows } = await inspectApplication(application);
    const window = windows.find((handle) => !previousWindows.includes(handle));
    if (window) return window;
    if (performance.now() >= deadline) break;
    await delay(300);
  } while (true);
  throw new Error('No matching desktop window appeared. The app may use a tray icon, a different executable, or a protected window.');
}

async function launchWorkspace(workspace, windows) {
  const { launch = launchApplication } = windows;
  const { reuseRunning = true, volume, brightness, vscode, windows: layouts = [] } = workspace.automation ?? {};
  // An unchanged workspace still defaults to reusing an exact match for its executable.
  const codeActions = vscode ? Promise.all(vscode.folders.map((folder) => attempt('project', `VS Code · ${win32.basename(folder) || folder}`, async () => {
    await windows.verifyFolder?.(folder);
    await openProject(vscode, folder, launch);
    return { detail: `Folder request sent to VS Code. ${folder}` };
  }))) : Promise.resolve([]);

  const appActions = workspace.applications.map(async (application) => {
    const name = win32.basename(application);
    const layout = layouts.find((entry) => pathKey(entry.application) === pathKey(application));
    let previousWindows = [];
    const app = await attempt('application', name, async () => {
      if (vscode && pathKey(vscode.executable) === pathKey(application) && (await codeActions).some(({ status }) => status === 'succeeded')) {
        return { detail: 'Started through the VS Code project action.' };
      }
      if (reuseRunning || layout) {
        const running = await windows.inspectApplication(application);
        if (reuseRunning && running.inaccessible) throw new Error('Windows could not identify a similarly named running process. Check its permissions or turn off app reuse for this workspace.');
        if (reuseRunning && running.running) return { status: 'reused', detail: 'An instance of this executable is already running.' };
        previousWindows = running.windows;
      }
      await launch(application);
      return { detail: 'Windows started the executable.' };
    });
    if (!layout) return [app];
    const placement = await attempt('position', `${name} window`, async () => {
      if (app.status === 'failed' || app.status === 'unsupported') return { status: 'skipped', detail: 'The application could not be opened or reused.' };
      const handle = await findWindow(application, windows.inspectApplication, previousWindows);
      await windows.placeWindow(application, handle, layout);
      return { detail: 'Moved to the configured display and position.' };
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

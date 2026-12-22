// Run through Electron with a disposable directory and, optionally, a saved startup fixture.
const assert = require('node:assert/strict');
const { copyFileSync, mkdirSync, readdirSync, writeFileSync } = require('node:fs');
const { copyFile, readFile, unlink } = require('node:fs/promises');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog, netLog, safeStorage } = require('electron');
const { createWindowsAutomation } = require('../src/windows-automation.cjs');
const { defaultSettings } = require('../src/workspaces.cjs');

const [fixtureDirectory, startupFrom, mode] = process.argv.slice(1).filter((arg) => !arg.startsWith('--')).slice(1);
assert(fixtureDirectory, 'Pass an empty disposable fixture directory.');
const directory = resolve(fixtureDirectory);
const recoverProfile = mode === 'recover';
const profilePath = join(directory, 'profile.json');
const legacyPath = join(directory, 'settings.json');
const exe = join(directory, 'fixture.exe');
const id = 'synthetic-profile';
const sample = [1, ...Array(127).fill(0)];
const trace = join(directory, 'trace.json');
const fixtureWorkspace = {
  id: 'fixture', name: 'Synthetic workspace', icon: 'work', applications: [exe],
  urls: ['http://localhost:4000/synthetic?token=fixture'], automation: { volume: undefined },
};
const timeout = setTimeout(() => {
  console.error('Windows integration test timed out.');
  app.exit(1);
}, 65_000);

async function until(predicate, message) {
  for (let attempts = 0; attempts < 100; attempts += 1) {
    if (await predicate()) return;
    await delay(100);
  }
  assert.fail(message);
}

async function run(window) {
  const evaluate = (script) => window.webContents.executeJavaScript(script);
  window.showInactive();
  await until(() => window.isVisible(), 'Dashboard became visible');
  await netLog.startLogging(trace);
  assert.equal(await evaluate('typeof require'), 'undefined');
  assert.equal(await evaluate('typeof window.workstation.state'), 'function');
  const initial = await evaluate('window.workstation.state()');
  assert.equal(initial.startupPending, false);
  assert.equal(initial.profiles[0].enrolled, true);
  assert.equal(JSON.parse(await readFile(profilePath)).version, 4);
  assert.doesNotMatch(await readFile(profilePath, 'utf8'), /Synthetic|localhost|fixture\.exe/);
  await assert.rejects(readFile(legacyPath), { code: 'ENOENT' });
  assert.equal(await evaluate("navigator.mediaDevices.getUserMedia({ video: true }).then(() => false, () => true)"), true);
  assert.equal(await evaluate("fetch('http://127.0.0.1:9/').then(() => false, () => true)"), true);
  await evaluate(`window.workstation.selectProfile(${JSON.stringify(id)})`);
  const unavailable = await evaluate("window.workstation.selectProfile('missing').catch(error => error.message)");
  assert.equal(unavailable, 'This local profile is unavailable.');
  assert.equal((await evaluate('window.workstation.state()')).active.automaticRecognition, false);
  await evaluate(`window.workstation.setAutomaticRecognition(${JSON.stringify(id)}, true)`);
  assert.equal((await evaluate('window.workstation.state()')).active.automaticRecognition, true);
  await copyFile(profilePath, join(directory, 'opt-in.profile.json'));

  let approve = false;
  dialog.showMessageBox = async () => ({ response: approve ? 1 : 0 });
  const launch = () => evaluate(`window.workstation.launchWorkspace(${JSON.stringify(id)}, 'fixture')`);
  const refused = await launch();
  assert.deepEqual(refused.map(({ status }) => status), ['failed', 'failed']);
  approve = true;
  const accepted = await launch();
  assert.equal(accepted[0].status, 'succeeded');
  assert.equal(accepted[1].label, 'http://localhost:4000');
  await until(async () => {
    try {
      await copyFile(join(process.env.SystemRoot, 'System32', 'hostname.exe'), exe);
      return true;
    } catch (error) {
      if (error.code !== 'EBUSY') throw error;
      return false;
    }
  }, 'The approved fixture program exited before replacement');
  approve = false;
  assert.equal((await launch())[0].status, 'failed');
  console.log('Passed DPAPI migration, camera opt-in, denied network and camera access, and executable reapproval.');

  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exe] });
  await evaluate(`(async () => {
    const profileId = ${JSON.stringify(id)};
    const editor = await window.workstation.beginWorkspaceEdit(profileId);
    const applications = await window.workstation.chooseApplications(editor);
    await window.workstation.saveWorkspace(profileId, {
      name: 'Editor fixture', icon: 'work', applications, urls: [],
      automation: { windows: [{ application: applications[0], display: 'primary', layout: 'right' }] },
    }, editor);
    await window.workstation.endWorkspaceEdit(editor);
    window.closedEditor = editor;
  })()`);
  const expired = await evaluate('window.workstation.chooseApplications(window.closedEditor).catch(error => error.message)');
  assert.equal(expired, 'Reopen the workspace editor to choose files.');
  assert((await evaluate('window.workstation.state()')).active.workspaces.some(({ name }) => name === 'Editor fixture'));
  console.log('Passed readable IPC errors and editor-scoped file picker approvals.');

  const movedExecutable = join(directory, 'updated-fixture.exe');
  await copyFile(exe, movedExecutable);
  await unlink(exe);
  assert.match((await launch())[0].detail, /Select its current location in the workspace editor/);
  dialog.showOpenDialog = async (_window, options) => {
    assert.deepEqual(options.properties, ['openFile']);
    return { canceled: false, filePaths: [movedExecutable] };
  };
  await evaluate("document.querySelectorAll('nav button')[1].click()");
  await until(() => evaluate("!!document.querySelector('[aria-label=\"Edit Editor fixture workspace\"]')"), 'Fixture workspace listed in Settings');
  await evaluate("document.querySelector('[aria-label=\"Edit Editor fixture workspace\"]').click()");
  await until(() => evaluate("!!document.querySelector('[aria-label=\"Replace fixture.exe\"]:enabled')"), 'Replacement picker became available');
  await evaluate("document.querySelector('[aria-label=\"Replace fixture.exe\"]').click()");
  await until(() => evaluate("!!document.querySelector('[aria-label=\"Replace updated-fixture.exe\"]')"), 'Replacement was shown in the editor');
  await evaluate("document.querySelector('.editor-actions button[type=submit]').click()");
  await until(() => evaluate("!document.querySelector('.editor-actions')"), 'Workspace editor saved the replacement');
  const saved = (await evaluate('window.workstation.state()')).active.workspaces.find(({ name }) => name === 'Editor fixture');
  assert.deepEqual(saved.applications, [movedExecutable]);
  assert.deepEqual(saved.automation.windows, [{ application: movedExecutable, display: 'primary', layout: 'right' }]);
  console.log('Passed replacing a moved executable in the UI while preserving its window position.');

  const automation = createWindowsAutomation(resolve(__dirname, '../dist/native/windows-automation.exe'));
  const nativeHandle = window.getNativeWindowHandle().readBigUInt64LE().toString();
  const { windows } = await automation.inspectApplication(process.execPath);
  assert(windows.includes(nativeHandle));
  window.minimize();
  await until(() => window.isMinimized(), 'Fixture window minimized');
  await automation.activateWindow(process.execPath, nativeHandle);
  await until(() => !window.isMinimized(), 'Native helper restored the minimized window');
  const originalBounds = window.getBounds();
  try {
    const displays = await automation.listDisplays();
    const display = displays.find(({ label }) => label.endsWith(', primary)'))?.id ?? 'primary';
    await automation.placeWindow(process.execPath, nativeHandle, { display, layout: 'fill' });
  } finally {
    window.setBounds(originalBounds);
  }
  console.log('Passed native window inspection, restoration, and placement on the primary display.');

  await evaluate(`(async () => {
    const id = await window.workstation.beginCapture('switch');
    const stream = await navigator.mediaDevices.getUserMedia({ video: true }).catch((error) => {
      throw new Error(error.name + ': ' + error.message);
    });
    window.testCapture = { id, stream };
  })()`);
  assert.equal(await evaluate('window.testCapture.stream.getVideoTracks()[0].readyState'), 'live');
  const recovery = new Promise((resolve) => {
    window.webContents.once('render-process-gone', (_event, details) => resolve(details.reason));
  });
  const reloaded = new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
  void evaluate('{ const end = performance.now() + 8000; while (performance.now() < end) {} }').catch(() => {});
  assert.match(await recovery, /killed|crashed/);
  await reloaded;
  await until(async () => {
    try { return await evaluate('typeof window.workstation === "object" && document.body.innerText.includes("Camera off")'); } catch { return false; }
  }, 'Dashboard recovered with camera off');
  assert.equal((await evaluate('window.workstation.state()')).active.id, id);
  // Verify that the crashed renderer no longer owns capture. Stream lifecycle
  // across successive attempts is covered by the startup and minimize fixture.
  await evaluate(`(async () => {
    const id = await window.workstation.beginCapture('switch');
    await window.workstation.captureHeartbeat(id);
    await window.workstation.endCapture(id);
  })()`);
  approve = true;
  await evaluate(`window.workstation.deleteProfile(${JSON.stringify(id)})`);
  assert.deepEqual((await evaluate('window.workstation.state()')).profiles, []);
  const data = JSON.parse(await readFile(profilePath));
  assert.deepEqual(JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(data.ciphertext, 'base64'))).result), []);
  await netLog.stopLogging();
  const network = await readFile(trace, 'utf8');
  assert.doesNotMatch(network, /\bwpad\b|2001:4860:4860::8888|synthetic\?token=/i);
  console.log('Passed stalled-renderer watchdog, renderer recovery, fresh capture permission, complete deletion, and network trace checks.');
}

async function verifyRestart(window) {
  window.showInactive();
  const evaluate = (script) => window.webContents.executeJavaScript(script);
  const visibleText = () => evaluate('document.body.innerText');
  await until(async () => (await visibleText()).includes('Camera on'), 'Opted-in startup acquired the fake camera');
  await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.innerText === 'Cancel').click()");
  await until(async () => (await visibleText()).includes('Camera off'), 'Cancel released the fake camera');
  await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.innerText === 'Switch user').click()");
  await until(async () => (await visibleText()).includes('Camera on'), 'Switch user acquired the fake camera');
  await evaluate("window.minimizeTrack = document.querySelector('video').srcObject.getVideoTracks()[0]");
  window.minimize();
  await until(() => evaluate("window.minimizeTrack?.readyState === 'ended'"), 'Minimizing stopped the camera track without reloading the dashboard');
  window.restore();
  await delay(500);
  assert.match(await visibleText(), /Camera off/);
  assert.match(await visibleText(), /Recognition was interrupted/);
  console.log('Passed startup opt-in across restarts, camera cancellation, and minimize/restore without a new capture.');
}

async function verifyRecovery(window) {
  window.showInactive();
  await until(() => window.isVisible(), 'Recovered dashboard became visible');
  const state = await window.webContents.executeJavaScript('window.workstation.state()');
  assert.equal(state.profiles[0].id, id);
  assert.equal(state.profiles[0].enrolled, true);
  assert.equal(state.startupPending, false);
  const encrypted = await readFile(profilePath);
  assert.deepEqual(encrypted, await readFile(profilePath + '.backup'));
  const archive = readdirSync(directory).find((file) => file.startsWith('profile.json.recovery-'));
  assert(archive);
  const record = JSON.parse(await readFile(join(directory, archive)));
  const { result } = await safeStorage.decryptStringAsync(Buffer.from(record.ciphertext, 'base64'));
  assert.equal(Buffer.from(result, 'base64').toString(), '{damaged');
  await window.webContents.executeJavaScript(`(async () => {
    await window.workstation.selectProfile(${JSON.stringify(id)});
    await window.workstation.clearFace(${JSON.stringify(id)});
  })()`);
  assert(!readdirSync(directory).includes(archive));
  assert.equal((await window.webContents.executeJavaScript('window.workstation.state()')).profiles[0].enrolled, false);
  console.log('Passed recovery from a damaged profile, encrypted recovery archives, and archive cleanup on enrollment deletion.');
}

function setup() {
  mkdirSync(directory, { recursive: true });
  assert.deepEqual(readdirSync(directory), [], 'The fixture directory must be empty.');
  app.setPath('userData', directory);
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  dialog.showErrorBox = (title, message) => {
    console.error(title, message);
    app.exit(1);
  };
  if (startupFrom) {
    copyFileSync(join(dirname(resolve(startupFrom)), 'Local State'), join(directory, 'Local State'));
  }
  if (recoverProfile) {
    dialog.showMessageBox = async (...args) => {
      const { buttons } = args.at(-1);
      if (buttons.includes('Restore backup')) return { response: buttons.indexOf('Restore backup') };
      assert(buttons.includes('Delete face profile'));
      return { response: buttons.indexOf('Delete face profile') };
    };
  }
  app.on('ready', () => {
    if (recoverProfile) {
      copyFileSync(resolve(startupFrom), profilePath + '.backup');
      writeFileSync(profilePath, '{damaged');
      return;
    }
    if (startupFrom) {
      copyFileSync(resolve(startupFrom), profilePath);
      return;
    }
    assert.equal(safeStorage.isEncryptionAvailable(), true);
    const face = safeStorage.encryptString(JSON.stringify({ samples: Array(5).fill(sample) }));
    copyFileSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), exe);
    writeFileSync(legacyPath, JSON.stringify(defaultSettings()));
    writeFileSync(profilePath, JSON.stringify({
      version: 3, profiles: [{ id, displayName: 'Synthetic person', workspaces: [fixtureWorkspace], ciphertext: face.toString('base64') }],
    }));
  });
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', async () => {
      try {
        await (recoverProfile ? verifyRecovery(window) : startupFrom ? verifyRestart(window) : run(window));
        clearTimeout(timeout);
        app.quit();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../src/main.cjs');
}

try {
  setup();
} catch (error) {
  console.error(error);
  app.exit(1);
}

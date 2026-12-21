// Run through the Electron development executable, with a disposable directory as the only argument.
const assert = require('node:assert/strict');
const { copyFileSync, mkdirSync, readdirSync, writeFileSync } = require('node:fs');
const { copyFile, readFile } = require('node:fs/promises');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog, netLog, safeStorage } = require('electron');
const { defaultSettings } = require('../src/workspaces.cjs');

assert(process.argv[2], 'Pass an empty disposable fixture directory.');
const directory = resolve(process.argv[2]);
const startupFrom = process.argv[3];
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

  await evaluate(`(async () => {
    const id = await window.workstation.beginCapture('switch');
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    window.testCapture = { id, stream };
  })()`);
  assert.equal(await evaluate('window.testCapture.stream.getVideoTracks()[0].readyState'), 'live');
  const recovery = new Promise((resolve) => {
    window.webContents.once('render-process-gone', (_event, details) => resolve(details.reason));
  });
  void evaluate('{ const end = performance.now() + 8000; while (performance.now() < end) {} }').catch(() => {});
  assert.match(await recovery, /killed|crashed/);
  await until(async () => {
    try { return await evaluate('typeof window.workstation === "object" && document.body.innerText.includes("Camera off")'); } catch { return false; }
  }, 'Dashboard recovered with camera off');
  assert.equal((await evaluate('window.workstation.state()')).active.id, id);
  await evaluate(`(async () => {
    const id = await window.workstation.beginCapture('switch');
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((track) => track.stop());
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
  console.log('Passed stalled-renderer watchdog, renderer recovery, new camera attempt, complete deletion, and network trace checks.');
}

async function verifyRestart(window) {
  window.showInactive();
  const visibleText = () => window.webContents.executeJavaScript('document.body.innerText');
  await until(async () => (await visibleText()).includes('Camera on'), 'Opted-in startup acquired the fake camera');
  await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('button')).find(button => button.innerText === 'Cancel').click()");
  await until(async () => (await visibleText()).includes('Camera off'), 'Cancel released the fake camera');
  window.minimize();
  await delay(500);
  window.restore();
  await delay(500);
  assert.match(await visibleText(), /Camera off/);
  assert.doesNotMatch(await visibleText(), /Finding your profile/);
  console.log('Passed startup opt-in across restarts, camera cancellation, and minimize/restore without a new capture.');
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
  app.on('ready', () => {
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
        await (startupFrom ? verifyRestart(window) : run(window));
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

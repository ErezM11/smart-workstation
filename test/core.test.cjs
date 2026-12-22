const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { StableFaceMatch, findProfileMatch, isEmbedding, similarity } = require('../src/recognition.cjs');
const { newProfile, profileStore } = require('../src/profile-store.cjs');
const { defaultSettings, parseSettings, saveWorkspace } = require('../src/workspaces.cjs');
const { launchWorkspace } = require('../src/workspace-launch.cjs');
const { createWindowsStartup } = require('../src/windows-startup.cjs');

test('recognition requires a recent stable match inside one attempt', () => {
  const match = new StableFaceMatch();
  for (const now of [0, 250, 500, 750]) assert.equal(match.observe('one', now), false);
  assert.equal(match.observe('two', 1_000), false);
  assert.equal(match.observe(undefined, 1_250), false);
  for (const now of [1_500, 1_750, 2_000, 2_250, 5_000, 5_250, 5_500, 5_750]) assert.equal(match.observe('one', now), false);
  assert.equal(match.observe('one', 6_000), true);
  assert.equal(new StableFaceMatch().observe('one', 6_250), false);
});

test('recognition selects the closest profile and rejects ambiguous or unknown faces', () => {
  const embedding = (x, y) => [x, y, ...Array(126).fill(0)];
  const first = embedding(1, 0);
  const second = embedding(0, 1);
  const profiles = [{ id: 'one', samples: [first] }, { id: 'two', samples: [second] }, { id: 'manual' }];
  assert.deepEqual(findProfileMatch(first, profiles), { kind: 'matching', profileId: 'one' });
  assert.deepEqual(findProfileMatch(second, profiles), { kind: 'matching', profileId: 'two' });
  assert.deepEqual(findProfileMatch(embedding(Math.SQRT1_2, Math.SQRT1_2), profiles), { kind: 'ambiguous' });
  assert.deepEqual(findProfileMatch(embedding(-1, 0), profiles), { kind: 'unknown' });
});

function testEncryption() {
  const key = randomBytes(32);
  return {
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      return Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    },
    async decryptStringAsync(bytes) {
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(-16));
      return { result: Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString() };
    },
  };
}

test('migration preserves workspace settings and encrypted face data across two independent profiles', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-workstation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const encryption = testEncryption();
  const path = join(directory, 'profile.json');
  const settingsPath = join(directory, 'settings.json');
  const store = profileStore(path, settingsPath, encryption);
  const sample = [1, ...Array(127).fill(0)];
  const samples = Array(5).fill(sample);
  const legacyExecutable = 'C:\\Apps\\Discord.exe';
  assert.equal(isEmbedding(sample), true);
  assert.equal(isEmbedding([Infinity, ...sample.slice(1)]), false);
  assert.equal(similarity(sample, sample), 1);
  const legacy = await encryption.encryptStringAsync(JSON.stringify({ executable: legacyExecutable, samples }));
  await writeFile(path, JSON.stringify({ version: 1, ciphertext: legacy.toString('base64') }));
  const [version1] = await store.load();
  assert.deepEqual(version1.samples, samples);
  assert.equal(version1.workspaces.at(-1).applications[0], legacyExecutable);

  const legacySettings = { ...defaultSettings(legacyExecutable), displayName: 'Morgan Lee' };
  await writeFile(path, JSON.stringify({ version: 2, ciphertext: legacy.toString('base64') }));
  await writeFile(settingsPath, JSON.stringify(legacySettings));
  const [original] = await store.load();
  await assert.rejects(readFile(settingsPath), { code: 'ENOENT' });
  assert.deepEqual(original.samples, samples);
  assert.equal(original.displayName, 'Morgan Lee');
  assert.deepEqual(original.workspaces, legacySettings.workspaces);
  const other = newProfile('Ada');
  const otherSamples = Array(5).fill([0, 1, ...Array(126).fill(0)]);
  await store.save([original, await store.enroll(other, otherSamples)]);
  await assert.rejects(store.enroll(other, []), /Invalid enrollment/);
  const [first, second] = await profileStore(path, settingsPath, encryption).load();
  assert.equal(first.ciphertext, legacy.toString('base64'));
  assert.equal(second.displayName, 'Ada');
  assert.deepEqual(second.samples, otherSamples);
  assert.ok(second.workspaces.every((workspace) => workspace.applications.length === 0));
  const sealed = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(Object.keys(sealed).sort(), ['ciphertext', 'version']);
  assert.equal(sealed.version, 4);
  const { result } = await encryption.decryptStringAsync(Buffer.from(sealed.ciphertext, 'base64'));
  assert.deepEqual(JSON.parse(result).map(({ displayName }) => displayName), ['Morgan Lee', 'Ada']);
  assert.equal(first.automaticRecognition, false);

  const inaccessible = profileStore(path, settingsPath, {
    ...encryption,
    async decryptStringAsync(bytes) {
      if (bytes.equals(legacy)) throw new Error('Enrollment unavailable');
      return encryption.decryptStringAsync(bytes);
    },
  });
  const [manual, another] = await inaccessible.load();
  assert.equal(manual.displayName, 'Morgan Lee');
  assert.equal(manual.samples, undefined);
  assert.ok(manual.faceError);
  await inaccessible.save([{ ...manual, displayName: 'Morgan Lee updated' }, another]);
  assert.deepEqual((await store.load())[0].samples, samples);
  await writeFile(path, '{damaged');
  await assert.rejects(store.load(), SyntaxError);
  const backup = await store.loadBackup();
  assert.deepEqual(backup[0].samples, samples);
  await store.recover(backup);
  const archive = (await readdir(directory)).find((file) => file.startsWith('profile.json.recovery-'));
  const archived = JSON.parse(await readFile(join(directory, archive), 'utf8'));
  const recoveredBytes = await encryption.decryptStringAsync(Buffer.from(archived.ciphertext, 'base64'));
  assert.equal(Buffer.from(recoveredBytes.result, 'base64').toString(), '{damaged');
  assert.equal((await store.load())[0].displayName, 'Morgan Lee updated');
  await store.save([]);
  assert.deepEqual(await store.load(), []);
  assert.deepEqual(await store.loadBackup(), []);
});

test('recovery can preserve readable profiles when the store has a damaged entry and no backup', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'workstation-recovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'profile.json');
  const settingsPath = join(directory, 'settings.json');
  const profile = newProfile('Recovery fixture');
  const encryption = testEncryption();
  const blob = await encryption.encryptStringAsync(JSON.stringify([null, profile]));
  await writeFile(path, JSON.stringify({ version: 4, ciphertext: blob.toString('base64') }));
  const store = profileStore(path, settingsPath, encryption);
  await assert.rejects(store.load(), /Invalid local profile data/);
  assert.equal(await store.loadBackup(), undefined);
  const readable = await store.loadReadableProfiles();
  assert.deepEqual(readable.map(({ id }) => id), [profile.id]);
  await store.recover(readable);
  assert.deepEqual((await store.load()).map(({ workspaces }) => workspaces), [profile.workspaces]);
});

test('workspace configuration validates actions, deduplicates them and round trips locally', () => {
  const settings = defaultSettings();
  const executable = 'C:\\Apps\\Discord.exe';
  const input = { id: 'gaming', name: 'Raid night', icon: 'gaming', applications: [executable, executable.toUpperCase()],
    urls: ['https://example.com', 'https://example.com/'] };
  const updated = saveWorkspace(settings, input, [executable]);
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(updated))), updated);
  const edited = updated.workspaces.find((workspace) => workspace.id === input.id);
  assert.equal(edited.name, 'Raid night');
  assert.equal(edited.applications.length, 1);
  assert.deepEqual(edited.urls, ['https://example.com/']);
  assert.throws(() => saveWorkspace(settings, input, []), /file picker/);
  assert.throws(() => saveWorkspace(settings, { ...input, urls: ['file:///C:/app.exe'] }, [executable]), /HTTP or HTTPS/);
});

test('a workspace launch attempts every app and site after an individual failure', async () => {
  const results = await launchWorkspace({ applications: ['C:\\Apps\\Missing.exe', 'C:\\Apps\\Discord.exe'], urls: ['https://example.com/'] }, {
    inspectApplication: async () => ({ running: false, windows: [] }),
    openWebsite: async (url) => assert.equal(url, 'https://example.com/'),
    launch: async (path) => {
      if (path.endsWith('Missing.exe')) throw new Error('Missing file');
      assert.equal(path, 'C:\\Apps\\Discord.exe');
    },
  });
  assert.deepEqual(results.map(({ label, status }) => [label, status]), [
    ['Missing.exe', 'failed'], ['Discord.exe', 'succeeded'], ['https://example.com', 'succeeded'],
  ]);
});

test('website launch requires HTTP opt-in and returns no private URL components', async () => {
  const opened = [];
  const windows = { openWebsite: async (url) => { opened.push(url); } };
  const workspace = { applications: [], urls: ['http://localhost:4000/project?token=synthetic#private', 'file:///C:/local.txt',
    'https://user:password@example.test/'] };
  const blocked = await launchWorkspace(workspace, windows);
  assert.deepEqual(blocked.map(({ status }) => status), Array(3).fill('failed'));
  assert.deepEqual(opened, []);
  const allowed = await launchWorkspace({ ...workspace, automation: { allowHttp: true } }, windows);
  assert.deepEqual(allowed.map(({ status }) => status), ['succeeded', 'failed', 'failed']);
  assert.deepEqual(opened, [workspace.urls[0]]);
  assert.doesNotMatch(JSON.stringify(allowed), /project|token|private|password/);
});

test('each workspace persists its own automation, including zero volume and a second display', () => {
  const settings = { ...defaultSettings(), id: 'profile-one' };
  const application = 'C:\\Apps\\Editor.exe';
  const code = 'C:\\Apps\\Code.exe';
  const folder = 'C:\\My Projects\\Example';
  const automation = { volume: 0, brightness: { level: 68, display: '\\\\.\\DISPLAY2' },
    windows: [{ application, display: '\\\\.\\DISPLAY2', layout: 'right' }], reuseRunning: false,
    vscode: { executable: code, folders: [folder], windowMode: 'reuse' } };
  const input = { ...settings.workspaces[0], applications: [application], automation };
  const saved = saveWorkspace(settings, input, [application, code], [folder]);
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(saved))).workspaces[0].automation, automation);
  const stable = 'monitor:\\\\?\\DISPLAY#MONITOR01#5&1#{e6f07b5f-ee97-4a90-b076-33f57bf4eaa7}';
  const stableInput = { ...input, automation: { ...automation, brightness: { level: 68, display: stable } } };
  assert.equal(saveWorkspace(settings, stableInput, [application, code], [folder]).workspaces[0].automation.brightness.display, stable);
  assert.equal(saved.workspaces[1].automation, undefined);
  assert.equal(defaultSettings().workspaces[0].automation, undefined);
  assert.throws(() => saveWorkspace(settings, input, [application, code], []), /folder picker/);
  assert.throws(() => saveWorkspace(settings, { ...input, automation: { ...automation, volume: 101 } }, [application, code], [folder]), /0 and 100/);
  assert.throws(() => saveWorkspace(settings, { ...input, applications: [] }, [application, code], [folder]), /position per workspace application/);
});

test('running apps are reused and their identified windows go to the configured display', async () => {
  const application = 'C:\\Apps\\Editor.exe';
  const rule = { application, display: '\\\\.\\DISPLAY2', layout: 'right' };
  const calls = [];
  const workspace = { applications: [application], urls: [], automation: { windows: [rule] } };
  const results = await launchWorkspace(workspace, {
    inspectApplication: async () => ({ running: true, windows: ['11'] }),
    launch: async () => assert.fail('A running instance should not be launched again'),
    placeWindow: async (...args) => { calls.push(args); },
  });
  assert.deepEqual(calls, [[application, '11', rule]]);
  assert.deepEqual(results.map(({ status }) => status), ['reused', 'succeeded']);
  const missingMonitor = await launchWorkspace(workspace, {
    inspectApplication: async () => ({ running: true, windows: ['11'] }),
    placeWindow: async () => { throw new Error('Display is not connected.'); },
  });
  assert.equal(missingMonitor[0].status, 'reused');
  assert.equal(missingMonitor[1].detail, 'Display is not connected.');
});

test('an explicit fresh launch positions its new window instead of an existing window', async () => {
  const application = 'C:\\Apps\\Editor.exe';
  const rule = { application, display: 'primary', layout: 'left' };
  let launched = false;
  const results = await launchWorkspace({ applications: [application], urls: [], automation: { windows: [rule], reuseRunning: false } }, {
    inspectApplication: async () => ({ running: true, windows: launched ? ['11', '22'] : ['11'] }),
    launch: async () => { launched = true; },
    placeWindow: async (path, handle) => assert.deepEqual([path, handle], [application, '22']),
  });
  assert.equal(launched, true);
  assert.deepEqual(results.map(({ status }) => status), ['succeeded', 'succeeded']);
});

test('window placement waits for a persistent handle instead of moving a short-lived splash', async () => {
  const application = 'C:\\Apps\\Editor.exe';
  const rule = { application, display: 'primary', layout: 'left' };
  const samples = [[], ['splash'], ['main'], ['main']];
  const results = await launchWorkspace({ applications: [application], urls: [], automation: { windows: [rule] } }, {
    inspectApplication: async () => ({ windows: samples.shift() ?? ['main'] }),
    launch: async () => {},
    placeWindow: async (_path, handle) => assert.equal(handle, 'main'),
  });
  assert.equal(results[1].status, 'succeeded');
});

test('reuse activates an available window and requests a launch for a tray-only application', async () => {
  const application = 'C:\\Apps\\Editor.exe';
  const workspace = { applications: [application], urls: [] };
  const calls = [];
  const actions = {
    inspectApplication: async () => ({ running: true, windows: ['11'] }),
    activateWindow: async (...args) => { calls.push(args); return false; },
    launch: async (path) => { calls.push([path]); },
  };
  const [reused] = await launchWorkspace(workspace, actions);
  assert.equal(reused.status, 'reused');
  assert.match(reused.detail, /kept the current app/);
  const [launched] = await launchWorkspace(workspace, {
    ...actions, inspectApplication: async () => ({ running: true, windows: [] }),
  });
  assert.equal(launched.status, 'succeeded');
  assert.deepEqual(calls, [[application, '11'], [application]]);
});

test('a single-instance application can place its existing window after a new launch request', async () => {
  const application = 'C:\\Apps\\Editor.exe';
  const rule = { application, display: 'primary', layout: 'right' };
  const calls = [];
  const results = await launchWorkspace({ applications: [application], urls: [], automation: { reuseRunning: false, windows: [rule] } }, {
    inspectApplication: async () => ({ running: true, windows: ['11'] }),
    launch: async () => { calls.push('launch'); },
    placeWindow: async (_path, handle) => { calls.push(handle); },
  }, { windowTimeout: 0 });
  assert.deepEqual(calls, ['launch', '11']);
  assert.match(results[1].detail, /existing window/);
});

test('new VS Code project placement never falls back to a different existing window', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'workstation-new-project-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const executable = 'C:\\Apps\\Code.exe';
  const rule = { application: executable, display: 'primary', layout: 'left' };
  const workspace = { applications: [executable], urls: [], automation: {
    windows: [rule], vscode: { executable, folders: [folder], windowMode: 'new' },
  } };
  for (const newWindow of [false, true]) {
    let launched = false;
    const calls = [];
    const results = await launchWorkspace(workspace, {
      inspectApplication: async () => {
        calls.push('inspect');
        return { running: true, windows: launched && newWindow ? ['11', '22'] : ['11'] };
      },
      launch: async () => { calls.push('launch'); launched = true; },
      placeWindow: async (_path, handle) => { calls.push(handle); },
    }, { windowTimeout: 500 });
    assert.deepEqual(calls.slice(0, 2), ['inspect', 'launch']);
    assert.equal(calls.includes('22'), newWindow);
    assert(!calls.includes('11'));
    assert.deepEqual(results.map(({ status }) => status), ['succeeded', newWindow ? 'succeeded' : 'failed', 'succeeded']);
  }
});

test('VS Code receives the exact folder as an argument without a redundant app launch', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'smart workstation project '));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const executable = 'C:\\Apps\\Code.exe';
  const missing = join(folder, 'missing folder');
  const workspace = { applications: [executable], urls: [], automation: { vscode: { executable, folders: [folder, missing], windowMode: 'new' } } };
  const launches = [];
  const results = await launchWorkspace(workspace, { launch: async (...args) => { launches.push(args); } });
  assert.deepEqual(launches, [[executable, ['--new-window', folder]]]);
  assert.deepEqual(results.map(({ status }) => status), ['succeeded', 'succeeded', 'failed']);
});

test('volume and brightness are independent actions with an explicit unsupported result', async () => {
  const brightness = { display: 'built-in', level: 62 };
  const results = await launchWorkspace({ applications: [], urls: [], automation: { volume: 0, brightness } }, {
    setVolume: async (volume) => assert.equal(volume, 0),
    setBrightness: async (setting) => {
      assert.deepEqual(setting, brightness);
      throw Object.assign(new Error('No hardware brightness support.'), { unsupported: true });
    },
  });
  assert.deepEqual(results.map(({ kind, status, detail }) => [kind, status, detail]), [
    ['volume', 'succeeded', 'Set the default output volume to 0%.'], ['brightness', 'unsupported', 'No hardware brightness support.'],
  ]);
});

test('Windows startup uses an opt-in, named Windows-account login item', () => {
  let registered;
  const app = { isPackaged: true,
    getLoginItemSettings: ({ path }) => ({ openAtLogin: false, launchItems: registered?.path === path ? [registered] : [] }),
    setLoginItemSettings: (entry) => { registered = entry.openAtLogin ? { ...entry, scope: 'user' } : undefined; },
  };
  const startup = createWindowsStartup(app, { path: 'C:\\Smart Workstation\\Smart Workstation.exe' });
  assert.equal(startup.status().enabled, false);
  assert.equal(startup.set(true).enabled, true);
  assert.equal(registered.name, 'SmartWorkstation.Startup');
  assert.deepEqual(registered.args, []);
  assert.equal(startup.set(false).enabled, false);
});

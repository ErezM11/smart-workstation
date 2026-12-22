const { randomUUID } = require('node:crypto');
const { lstat, readFile, readdir, unlink } = require('node:fs/promises');
const { basename, dirname, join } = require('node:path');
const { readJson, writeJson } = require('./local-json.cjs');
const { validSamples } = require('./recognition.cjs');
const { defaultSettings, parseSettings } = require('./workspaces.cjs');

const VERSION = 4;
const faceError = 'The encrypted face enrollment could not be read. You can re-enroll or continue manually.';

function newProfile(displayName = '', legacyExecutable) {
  const { workspaces } = defaultSettings(legacyExecutable);
  return { id: randomUUID(), displayName, workspaces };
}

function profileStore(path, legacySettingsPath, encryption) {
  const backupPath = `${path}.backup`;
  const localFilenames = new Set([basename(path), basename(legacySettingsPath)]);
  async function readFace(ciphertext) {
    if (ciphertext === undefined) return {};
    try {
      const decrypted = await encryption.decryptStringAsync(Buffer.from(ciphertext, 'base64'));
      const value = JSON.parse(decrypted.result);
      if (!validSamples(value?.samples)) throw new Error('Invalid enrollment data.');
      return { ciphertext, samples: value.samples, legacyExecutable: value.executable };
    } catch {
      return { ciphertext, faceError };
    }
  }

  async function save(profiles) {
    if (!await encryption.isAsyncEncryptionAvailable()) throw new Error('Windows profile encryption is unavailable.');
    const plaintext = JSON.stringify(profiles.map(({ id, displayName, workspaces, ciphertext, automaticRecognition, approvals }) =>
      ({ id, displayName, workspaces, ciphertext, automaticRecognition: automaticRecognition === true, approvals })));
    const ciphertext = await encryption.encryptStringAsync(plaintext);
    if ((await encryption.decryptStringAsync(ciphertext)).result !== plaintext) throw new Error('Encrypted profile verification failed.');
    const record = { version: VERSION, ciphertext: ciphertext.toString('base64') };
    // Keep a mirror of the latest save so an older backup cannot restore deleted faces.
    await writeJson(backupPath, record);
    try {
      await writeJson(path, record);
    } catch (error) {
      await unlink(backupPath).catch(() => {});
      throw error;
    }
  }

  async function decodeProfiles(record, allowPartial = false) {
    const entries = record.version === VERSION
      ? JSON.parse((await encryption.decryptStringAsync(Buffer.from(record.ciphertext, 'base64'))).result)
      : record.profiles;
    if (!Array.isArray(entries)) throw new Error('Invalid local profile list.');
    const ids = new Set();
    const profiles = [];
    for (const entry of entries) {
      try {
        if (typeof entry?.id !== 'string' || !entry.id || ids.has(entry.id)
          || (entry.ciphertext !== undefined && typeof entry.ciphertext !== 'string')) {
          throw new Error('Invalid local profile data.');
        }
        const { displayName, workspaces } = parseSettings({ version: 1, displayName: entry.displayName, workspaces: entry.workspaces });
        const { ciphertext, samples, faceError: error } = await readFace(entry.ciphertext);
        ids.add(entry.id);
        profiles.push({ id: entry.id, displayName, workspaces, ciphertext, samples, faceError: error,
          automaticRecognition: entry.automaticRecognition === true, approvals: record.version === VERSION ? entry.approvals : undefined });
      } catch (error) {
        if (!allowPartial) throw error;
      }
    }
    return profiles;
  }

  async function cleanLegacy() {
    const info = await lstat(legacySettingsPath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info?.isFile()) {
      const legacy = await readJson(legacySettingsPath).catch((error) => {
        if (!(error instanceof SyntaxError)) throw error;
      });
      let valid = false;
      try {
        if (legacy !== undefined) {
          parseSettings(legacy);
          valid = true;
        }
      } catch {
        // Only remove recognized legacy settings.
      }
      if (valid) await unlink(legacySettingsPath);
    }
    const directory = dirname(path);
    const names = new Set([...localFilenames, basename(backupPath)]);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const match = /^(.*)\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.tmp$/u.exec(entry.name);
      if (entry.isFile() && match && names.has(match[1])) await unlink(join(directory, entry.name));
    }
  }

  return {
    async loadBackup() {
      const record = await readJson(backupPath);
      if (record?.version !== VERSION) return undefined;
      return decodeProfiles(record);
    },

    async loadReadableProfiles() {
      const record = await readJson(path);
      if ([3, VERSION].includes(record?.version)) return decodeProfiles(record, true);
      return [];
    },

    async recover(profiles) {
      if (!await encryption.isAsyncEncryptionAvailable()) throw new Error('Windows profile encryption is unavailable.');
      const suffix = `.recovery-${randomUUID()}`;
      for (const file of [path, legacySettingsPath]) {
        const info = await lstat(file).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (!info?.isFile()) continue;
        const original = await readFile(file);
        const ciphertext = await encryption.encryptStringAsync(original.toString('base64'));
        await writeJson(file + suffix, { ciphertext: ciphertext.toString('base64') });
      }
      await save(profiles);
      await cleanLegacy().catch(() => {});
      return profiles;
    },

    async removeRecoveryArchives() {
      await cleanLegacy().catch(() => {
        throw new Error('Smart Workstation could not remove an older local data file. Close any app using it and retry deletion.');
      });
      const directory = dirname(path);
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const match = /^(.*)\.recovery-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.exec(entry.name);
        if (entry.isFile() && match && localFilenames.has(match[1])) await unlink(join(directory, entry.name));
      }
    },

    async load() {
      const record = await readJson(path);
      if ([3, VERSION].includes(record?.version)) {
        const profiles = await decodeProfiles(record);
        if (record.version !== VERSION) await save(profiles);
        else if (!profiles.some(({ faceError }) => faceError)) await writeJson(backupPath, record).catch(() => {});
        await cleanLegacy().catch(() => {});
        return profiles;
      }

      if (record === undefined && await lstat(backupPath).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      })) throw new Error('The profile file is missing.');
      if (record !== undefined && (![1, 2].includes(record?.version) || typeof record.ciphertext !== 'string')) {
        throw new Error('Unsupported local profile file.');
      }
      const face = await readFace(record?.ciphertext);
      const { legacyExecutable, ...enrollment } = face;
      const legacyInfo = await lstat(legacySettingsPath).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      const legacySettings = legacyInfo?.isFile() ? await readJson(legacySettingsPath) : undefined;
      const original = newProfile('', record?.version === 1 ? legacyExecutable : undefined);
      if (legacySettings !== undefined) {
        const { displayName, workspaces } = parseSettings(legacySettings);
        Object.assign(original, { displayName, workspaces });
      }
      const profiles = [{ ...original, ...enrollment }];
      await save(profiles);
      await cleanLegacy().catch(() => {});
      return profiles;
    },

    save,

    async enroll(profile, samples) {
      if (!validSamples(samples)) throw new Error('Invalid enrollment data.');
      if (!await encryption.isAsyncEncryptionAvailable()) throw new Error('Windows profile encryption is unavailable.');
      const ciphertext = await encryption.encryptStringAsync(JSON.stringify({ samples }));
      return { ...profile, samples, ciphertext: ciphertext.toString('base64'), faceError: undefined };
    },
  };
}

module.exports = { newProfile, profileStore };

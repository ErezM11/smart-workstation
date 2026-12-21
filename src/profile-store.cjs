const { randomUUID } = require('node:crypto');
const { lstat, readdir, unlink } = require('node:fs/promises');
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
    await writeJson(path, { version: VERSION, ciphertext: ciphertext.toString('base64') });
  }

  async function cleanLegacy() {
    const info = await lstat(legacySettingsPath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info?.isFile()) {
      const valid = await readJson(legacySettingsPath).then(parseSettings).then(() => true, () => false);
      if (valid) await unlink(legacySettingsPath);
    }
    const directory = dirname(path);
    const names = new Set([basename(path), basename(legacySettingsPath)]);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const match = /^(.*)\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.tmp$/u.exec(entry.name);
      if (entry.isFile() && match && names.has(match[1])) await unlink(join(directory, entry.name));
    }
  }

  return {
    async load() {
      const record = await readJson(path);
      if ([3, VERSION].includes(record?.version)) {
        const entries = record.version === VERSION
          ? JSON.parse((await encryption.decryptStringAsync(Buffer.from(record.ciphertext, 'base64'))).result)
          : record.profiles;
        if (!Array.isArray(entries)) throw new Error('Invalid local profile list.');
        const ids = new Set();
        const profiles = await Promise.all(entries.map(async (entry) => {
          if (typeof entry?.id !== 'string' || !entry.id || ids.has(entry.id)
            || (entry.ciphertext !== undefined && typeof entry.ciphertext !== 'string')) {
            throw new Error('Invalid local profile data.');
          }
          ids.add(entry.id);
          const { displayName, workspaces } = parseSettings({ version: 1, displayName: entry.displayName, workspaces: entry.workspaces });
          const { ciphertext, samples, faceError: error } = await readFace(entry.ciphertext);
          return { id: entry.id, displayName, workspaces, ciphertext, samples, faceError: error,
            automaticRecognition: entry.automaticRecognition === true, approvals: record.version === VERSION ? entry.approvals : undefined };
        }));
        if (record.version !== VERSION) await save(profiles);
        await cleanLegacy();
        return profiles;
      }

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
      await cleanLegacy();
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

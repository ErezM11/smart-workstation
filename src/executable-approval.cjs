const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { realpath, stat } = require('node:fs/promises');
const { isExecutable, isLocalPath, pathKey } = require('./workspaces.cjs');

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

async function targetIdentity(path, folder, checkDrive) {
  if (!(folder ? isLocalPath(path) : isExecutable(path))) throw new Error('Choose a local Windows path.');
  await checkDrive(path);
  const resolved = await realpath(path);
  if (!isLocalPath(resolved) || pathKey(resolved) !== pathKey(path)) {
    throw new Error('Choose the real path on a fixed local drive, without junctions or links.');
  }
  const info = await stat(resolved, { bigint: true });
  if (folder && info.isDirectory()) return `${info.dev}:${info.ino}`;
  if (!folder && info.isFile()) return sha256(resolved);
  throw new Error('The selected application or folder is unavailable.');
}

module.exports = { sha256, targetIdentity };

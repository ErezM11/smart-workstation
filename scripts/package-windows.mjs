import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import asar from '@electron/asar';
import { NtExecutable, NtExecutableResource, Resource } from 'resedit';
import { modelAssets, verifiedModelAsset } from './prepare-models.mjs';

const manifest = JSON.parse(await readFile('package.json'));
const version = '45.8.2';
const vendorName = `electron-v${version}-win32-x64.zip`;
const vendorDigest = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fuseMarker = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const fuses = new Map([[0, false], [1, true], [2, false], [3, false], [4, true], [5, true], [7, false]]);
const archivePath = ['resources', 'app.asar'];
const executableName = `${manifest.productName}.exe`;

function patchFuses(bytes) {
  const marker = bytes.indexOf(fuseMarker);
  assert(marker >= 0 && marker === bytes.lastIndexOf(fuseMarker), 'Expected one Electron fuse wire');
  const wire = marker + fuseMarker.length;
  assert(bytes[wire] === 1 && bytes[wire + 1] >= 8, 'Unsupported Electron fuse wire');
  for (const [index, enabled] of fuses) bytes[wire + 2 + index] = enabled ? 0x31 : 0x30;
  return bytes;
}

async function vendorArchive() {
  const cache = process.env.ELECTRON_CACHE ?? '.cache/electron';
  const dirs = await readdir(cache, { recursive: true }).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const file of dirs.filter((entry) => basename(entry) === vendorName)) {
    const bytes = await readFile(join(cache, file));
    if (hash(bytes) === vendorDigest) return bytes;
  }
  const result = await fetch(`https://github.com/electron/electron/releases/download/v${version}/${vendorName}`,
    { signal: AbortSignal.timeout(180_000) });
  if (!result.ok) throw new Error(`Electron archive download failed (${result.status}).`);
  const bytes = Buffer.from(await result.arrayBuffer());
  assert.equal(hash(bytes), vendorDigest, 'Electron archive checksum mismatch');
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, vendorName), bytes);
  return bytes;
}

assert.equal(process.platform, 'win32');
assert.equal(manifest.devDependencies.electron, version, 'Update the independently pinned Electron archive before packaging');
const release = resolve('release', manifest.version);
await mkdir(release, { recursive: true });
const temporary = await mkdtemp(join(release, '.build-'));
try {
  const zip = join(temporary, vendorName);
  const staged = join(temporary, 'electron');
  const input = join(temporary, 'app');
  await mkdir(staged);
  await writeFile(zip, await vendorArchive());
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', staged], { stdio: 'inherit', windowsHide: true });
  await rm(join(staged, 'resources', 'default_app.asar'), { force: true });

  for (const notice of ['LICENSE', 'LICENSES.chromium.html']) {
    assert((await readFile(join(staged, notice))).length > 0, `Missing Electron notice: ${notice}`);
  }
  const licenses = join(staged, 'licenses');
  await mkdir(licenses);
  await copyFile('THIRD_PARTY_NOTICES.md', join(staged, 'THIRD_PARTY_NOTICES.md'));
  await mkdir(join(staged, 'docs'));
  for (const file of ['licensing.md', 'dependency-licenses.md']) {
    await copyFile(join('docs', file), join(staged, 'docs', file));
  }
  for (const dependency of ['react', 'react-dom', 'scheduler']) {
    await copyFile(join('node_modules', dependency, 'LICENSE'), join(licenses, `${dependency}-LICENSE.txt`));
  }

  const files = [
    'src/main.cjs', 'src/preload.cjs', 'src/local-json.cjs', 'src/profile-store.cjs', 'src/recognition.cjs',
    'src/windows-automation.cjs', 'src/windows-startup.cjs', 'src/workspaces.cjs', 'src/executable-approval.cjs',
    'src/workspace-launch.cjs', 'src/workspace-icons.json', 'src/window-layouts.json',
    'dist/index.html', 'dist/dashboard.js', 'dist/dashboard.css', 'dist/inference.worker.js',
    ...['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map((file) => `dist/runtime/${file}`),
  ];
  for (const file of files) {
    const destination = join(input, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(file, destination);
  }
  await mkdir(join(input, 'dist', 'models'));
  for (const name of Object.keys(modelAssets)) {
    const bytes = await verifiedModelAsset(name);
    await writeFile(join(input, 'dist', 'models', name), bytes);
    if (!name.endsWith('.onnx')) await writeFile(join(licenses, name), bytes);
  }
  const helper = await readFile('dist/native/windows-automation.exe');
  await writeFile(join(staged, 'resources', 'windows-automation.exe'), helper);
  await writeFile(join(input, 'dist', 'native-helper.json'), JSON.stringify({ sha256: hash(helper) }));
  const { name, productName, main } = manifest;
  await writeFile(join(input, 'package.json'), JSON.stringify({ name, productName, version: manifest.version, main }));
  const archive = join(staged, ...archivePath);
  await asar.createPackage(input, archive);
  const integrity = [{ file: archivePath.join('\\'), alg: 'SHA256', value: hash(asar.getRawHeader(archive).headerString) }];
  const original = join(staged, 'electron.exe');
  const pe = NtExecutable.from(await readFile(original), { ignoreCert: true });
  const resources = NtExecutableResource.from(pe);
  const [info] = Resource.VersionInfo.fromEntries(resources.entries);
  const [language] = info.getAllLanguagesForStringValues();
  info.setFileVersion(...manifest.version.split('.').map(Number), 0);
  info.setProductVersion(...manifest.version.split('.').map(Number), 0);
  info.setStringValues(language, { FileDescription: productName, ProductName: productName, OriginalFilename: executableName });
  info.outputToResourceEntries(resources.entries);
  resources.entries.push({ type: 'INTEGRITY', id: 'ELECTRONASAR', ...language, bin: Buffer.from(JSON.stringify(integrity)) });
  resources.outputResource(pe);
  const executable = join(staged, executableName);
  await writeFile(executable, patchFuses(Buffer.from(pe.generate())));
  await rm(original);

  const binary = await readFile(executable);
  assert.deepEqual(binary, patchFuses(Buffer.from(binary)), 'Electron fuse verification failed');
  const resource = NtExecutableResource.from(NtExecutable.from(binary)).entries.find(({ type, id }) => type === 'INTEGRITY' && id === 'ELECTRONASAR');
  assert.deepEqual(JSON.parse(Buffer.from(resource.bin)), integrity);
  const output = join(release, 'Smart Workstation-win32-x64');
  await rename(staged, output);
  const checksums = [await readFile(join(output, executableName)), await readFile(join(output, ...archivePath)), helper];
  const paths = [executableName, 'resources/app.asar', 'resources/windows-automation.exe'];
  await writeFile(join(release, 'SHA256SUMS.txt'), checksums.map((bytes, i) => `${hash(bytes)}  ${paths[i]}`).join('\n') + '\n');
  console.log(join(output, executableName));
} finally {
  await rm(temporary, { recursive: true, force: true });
}

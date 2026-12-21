import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const cache = new URL('../.cache/models/', import.meta.url);
const zooRevision = '48b10fa505aeb51fbd127fc60a5c660040e823b7';
export const models = [
  {
    name: 'yunet.onnx',
    folder: 'face_detection_yunet',
    file: 'face_detection_yunet_2023mar.onnx',
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  },
  {
    name: 'sface.onnx',
    folder: 'face_recognition_sface',
    file: 'face_recognition_sface_2021dec.onnx',
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
  },
];

const notices = {
  'yunet.onnx.LICENSE': 'c83b8120c50ccbd4c4f96edf53141bdd566ebb8f8e9227e415326aa1b1aba958',
  'sface.onnx.LICENSE': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'onnxruntime-LICENSE': '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
  'onnxruntime-ThirdPartyNotices.txt': 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc',
};
export const modelAssets = Object.freeze({ ...Object.fromEntries(models.map(({ name, sha256 }) => [name, sha256])), ...notices });

function checksum(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function verifiedModelAsset(name) {
  if (!Object.hasOwn(modelAssets, name)) throw new Error('Unrecognized model asset.');
  const bytes = await readFile(new URL(name, cache)).catch(() => null);
  if (!bytes || checksum(bytes) !== modelAssets[name]) {
    throw new Error(`Missing or invalid ${name}. Run npm run setup:models before building.`);
  }
  return bytes;
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(cache, { recursive: true });
  const urls = new Map(models.flatMap(({ name, folder, file }) => [
    [name, `https://media.githubusercontent.com/media/opencv/opencv_zoo/${zooRevision}/models/${folder}/${file}`],
    [`${name}.LICENSE`, `https://raw.githubusercontent.com/opencv/opencv_zoo/${zooRevision}/models/${folder}/LICENSE`],
  ]));
  for (const name of Object.keys(notices).filter((name) => name.startsWith('onnxruntime-'))) {
    urls.set(name, `https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.23.2/${name.slice('onnxruntime-'.length)}`);
  }
  await Promise.all([...urls].map(async ([name, url]) => {
    if (!await verifiedModelAsset(name).catch(() => false)) {
      const bytes = await download(url);
      if (checksum(bytes) !== modelAssets[name]) throw new Error(`Checksum mismatch: ${name}`);
      await writeFile(new URL(name, cache), bytes);
    }
    console.log(`Verified ${name}`);
  }));
}

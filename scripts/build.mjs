import { build } from 'esbuild';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { modelAssets, verifiedModelAsset } from './prepare-models.mjs';

await mkdir('dist/models', { recursive: true });
for (const name of Object.keys(modelAssets)) await writeFile(`dist/models/${name}`, await verifiedModelAsset(name));
if (process.platform === 'win32') {
  execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'scripts\\build-native.cmd'], { stdio: 'inherit', windowsHide: true });
}
await mkdir('dist/runtime', { recursive: true });
await Promise.all([
  build({
    entryPoints: ['src/renderer/dashboard.jsx', 'src/renderer/inference.worker.js'],
    bundle: true,
    format: 'esm',
    outdir: 'dist',
    jsx: 'automatic',
    external: ['/runtime/*'],
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  copyFile('src/renderer/index.html', 'dist/index.html'),
  ...['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map(
    (file) => copyFile(`node_modules/onnxruntime-web/dist/${file}`, `dist/runtime/${file}`),
  ),
]);

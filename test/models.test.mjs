import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web/wasm';
import { alignment, detect, embed } from '../src/renderer/face-models.mjs';

ort.env.wasm.numThreads = 1;

test('the local YuNet and SFace graphs execute through ONNX Runtime Web WASM', async (t) => {
  const model = async (name) => ort.InferenceSession.create(
    await readFile(new URL(`../.cache/models/${name}.onnx`, import.meta.url)), { executionProviders: ['wasm'], logSeverityLevel: 3 },
  );
  const detector = await model('yunet');
  t.after(() => detector.release());
  const [,, height, width] = detector.inputMetadata[0].shape;
  assert.ok(width > 0 && height > 0);
  assert.deepEqual(await detect(ort, detector, new Uint8ClampedArray(width * height * 4), width, height), []);

  const recognizer = await model('sface');
  t.after(() => recognizer.release());
  const vector = await embed(ort, recognizer, new Uint8ClampedArray(112 * 112 * 4));
  assert.equal(vector.length, 128);
  assert.ok(vector.every(Number.isFinite));
  assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-6);
});

test('alignment maps five source landmarks onto the SFace crop', () => {
  const targets = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
  const landmarks = targets.map(([x, y]) => [300 - 2 * y, 100 + 2 * x]);
  const [a, b, c, d, e, f] = alignment(landmarks);
  landmarks.forEach(([x, y], index) => {
    assert.ok(Math.abs(a * x + c * y + e - targets[index][0]) < 1e-6);
    assert.ok(Math.abs(b * x + d * y + f - targets[index][1]) < 1e-6);
  });
});

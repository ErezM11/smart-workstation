import * as ort from '/runtime/ort.wasm.min.mjs';
import { alignment, detect, embed, loadModels } from './face-models.mjs';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('/runtime/', self.location.href).href;

const aligned = new OffscreenCanvas(112, 112);
const alignedContext = aligned.getContext('2d', { willReadFrequently: true });
let models;
let frame;
let context;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      models = await loadModels(ort, new URL('/models/', self.location.href));
      const [,, height, width] = models.detector.inputMetadata[0].shape;
      frame = new OffscreenCanvas(Number(width) || 640, Number(height) || 640);
      context = frame.getContext('2d', { willReadFrequently: true, alpha: false });
      self.postMessage({ type: 'ready' });
      return;
    }

    const bitmap = data.bitmap;
    try {
      const scale = Math.min(frame.width / bitmap.width, frame.height / bitmap.height);
      context.fillStyle = 'black';
      context.fillRect(0, 0, frame.width, frame.height);
      context.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
    } finally {
      bitmap.close();
    }
    const started = performance.now();
    const pixels = context.getImageData(0, 0, frame.width, frame.height);
    const faces = await detect(ort, models.detector, pixels.data, frame.width, frame.height);
    let result = { kind: faces.length === 0 ? 'empty' : 'multiple' };
    if (faces.length === 1) {
      const face = faces[0];
      const transform = alignment(face.landmarks);
      result = { kind: 'unclear' };
      if (face.width >= 70 && face.height >= 70 && transform.every(Number.isFinite)) {
        alignedContext.resetTransform();
        alignedContext.clearRect(0, 0, 112, 112);
        alignedContext.setTransform(...transform);
        alignedContext.drawImage(frame, 0, 0);
        const embedding = await embed(ort, models.recognizer, alignedContext.getImageData(0, 0, 112, 112).data);
        result = { kind: 'face', embedding };
      }
    }
    self.postMessage({ type: 'frame', result, elapsed: Math.round(performance.now() - started) });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};

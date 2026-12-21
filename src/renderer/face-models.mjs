const alignedSize = 112;
const anchors = [
  [38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366],
  [41.5493, 92.3655], [70.7299, 92.2041],
];

export async function loadModels(ort, modelDirectory) {
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
  const detector = await ort.InferenceSession.create(new URL('yunet.onnx', modelDirectory).href, options);
  const recognizer = await ort.InferenceSession.create(new URL('sface.onnx', modelDirectory).href, options);
  return { detector, recognizer };
}

function tensor(ort, rgba, width, height, blueFirst) {
  const area = width * height;
  const pixels = new Float32Array(area * 3);
  for (let index = 0; index < area; index += 1) {
    pixels[index] = rgba[index * 4 + (blueFirst ? 2 : 0)];
    pixels[area + index] = rgba[index * 4 + 1];
    pixels[area * 2 + index] = rgba[index * 4 + (blueFirst ? 0 : 2)];
  }
  return new ort.Tensor('float32', pixels, [1, 3, height, width]);
}

function overlap(a, b) {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = width * height;
  return intersection / (a.width * a.height + b.width * b.height - intersection);
}

export async function detect(ort, model, pixels, width, height) {
  const outputs = await model.run({ [model.inputNames[0]]: tensor(ort, pixels, width, height, true) });
  const candidates = [];
  for (const stride of [8, 16, 32]) {
    const columns = width / stride;
    const classes = outputs[`cls_${stride}`].data;
    const objects = outputs[`obj_${stride}`].data;
    const boxes = outputs[`bbox_${stride}`].data;
    const points = outputs[`kps_${stride}`].data;
    const clamp = (value) => Math.max(0, Math.min(1, value));
    for (let index = 0; index < classes.length; index += 1) {
      const score = Math.sqrt(clamp(classes[index]) * clamp(objects[index]));
      if (score < 0.75) continue;
      const col = index % columns;
      const row = Math.floor(index / columns);
      const box = index * 4;
      const faceWidth = Math.exp(boxes[box + 2]) * stride;
      const faceHeight = Math.exp(boxes[box + 3]) * stride;
      candidates.push({
        x: (col + boxes[box]) * stride - faceWidth / 2,
        y: (row + boxes[box + 1]) * stride - faceHeight / 2,
        width: faceWidth, height: faceHeight, score,
        landmarks: anchors.map((_, point) => {
          const offset = index * 10 + point * 2;
          return [(col + points[offset]) * stride, (row + points[offset + 1]) * stride];
        }),
      });
    }
  }
  const kept = [];
  candidates.sort((a, b) => b.score - a.score);
  for (const face of candidates) {
    if (!kept.some((other) => overlap(face, other) > 0.3)) kept.push(face);
    if (kept.length === 2) break;
  }
  return kept;
}

export function alignment(landmarks) {
  const center = ([x, y], point) => [x + point[0] / 5, y + point[1] / 5];
  const [sx, sy] = landmarks.reduce(center, [0, 0]);
  const [tx, ty] = anchors.reduce(center, [0, 0]);
  let dot = 0;
  let cross = 0;
  let energy = 0;
  for (const [index, [x, y]] of landmarks.entries()) {
    const dx = x - sx;
    const dy = y - sy;
    const targetX = anchors[index][0] - tx;
    const targetY = anchors[index][1] - ty;
    dot += dx * targetX + dy * targetY;
    cross += dx * targetY - dy * targetX;
    energy += dx * dx + dy * dy;
  }
  const a = dot / energy;
  const b = cross / energy;
  return [a, b, -b, a, tx - a * sx + b * sy, ty - b * sx - a * sy];
}

export async function embed(ort, model, pixels) {
  const results = await model.run({ [model.inputNames[0]]: tensor(ort, pixels, alignedSize, alignedSize, false) });
  const vector = results[model.outputNames[0]].data;
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm <= 0) throw new Error('SFace produced an invalid embedding.');
  return Array.from(vector, (value) => value / norm);
}

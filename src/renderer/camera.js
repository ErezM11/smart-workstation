const tickMs = 250;

export function startCamera(video, { observe, status }) {
  const worker = new Worker(new URL('./inference.worker.js', location.href), { type: 'module' });
  let stopped = false;
  let opening;
  let stream;
  let timer;
  let lastVideoTime = -1;
  let lastFreshFrame = performance.now();

  function stop() {
    if (stopped) return stream ? undefined : opening;
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    worker.terminate();
    // Once tracks exist, releasing them does not depend on the preview starting.
    return stream ? undefined : opening;
  }

  function fail(kind) {
    if (stopped) return;
    stop();
    status(kind);
  }

  function nextFrame(delay = tickMs) {
    if (!stopped) timer = setTimeout(frame, delay);
  }

  async function frame() {
    if (stopped) return;
    const track = stream.getVideoTracks()[0];
    if (track.readyState !== 'live') return fail('camera-error');
    if (track.muted || video.readyState < 2 || video.currentTime === lastVideoTime) {
      if (performance.now() - lastFreshFrame > 5_000) return fail('camera-error');
      nextFrame();
      return;
    }
    lastVideoTime = video.currentTime;
    lastFreshFrame = performance.now();
    try {
      const bitmap = await createImageBitmap(video);
      if (stopped) bitmap.close();
      else worker.postMessage({ type: 'frame', bitmap }, [bitmap]);
    } catch {
      fail('camera-error');
    }
  }

  async function open() {
    try {
      const captured = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } },
      });
      if (stopped) {
        captured.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = captured;
      video.srcObject = stream;
      status('streaming');
      await video.play();
      lastFreshFrame = performance.now();
      nextFrame(0);
    } catch {
      fail('camera-error');
    }
  }

  status('starting');
  worker.onmessage = async ({ data }) => {
    if (stopped) return;
    if (data.type === 'ready' && !opening) opening = open();
    if (data.type === 'error') {
      fail('model-error');
    }
    if (data.type === 'frame') {
      await observe(data.result);
      nextFrame(Math.max(0, tickMs - data.elapsed));
    }
  };
  worker.onerror = () => {
    fail('model-error');
  };
  worker.postMessage({ type: 'init' });
  return stop;
}

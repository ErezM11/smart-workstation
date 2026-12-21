import { useEffect, useRef, useState } from 'react';
import recognition from '../recognition.cjs';
import { startCamera } from './camera.js';
import { Dialog } from './dialog.jsx';

const { ENROLLMENT_SAMPLES } = recognition;
const statusText = {
  starting: 'Starting the camera…', empty: 'Center your face in the frame.',
  multiple: 'Keep only one face in view.', unclear: 'Move closer and look toward the camera.',
  unknown: 'Looking for a match. Try facing the light.', matching: 'Hold still for a moment…',
  ambiguous: 'The match is unclear. Look directly at the camera.',
  face: 'Slowly turn your head as we capture samples.', saving: 'Saving your encrypted face profile…',
};

export function FaceDialog({ mode, interrupted, cameraAvailable, onClose, onManual, onRetry, onRecognized, onEnrolled, onCameraActive }) {
  const [status, setStatus] = useState('starting');
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const video = useRef(null);
  const callbacks = useRef(null);
  callbacks.current = { onRecognized, onEnrolled, onCameraActive };
  const enrolling = mode === 'enroll';

  useEffect(() => {
    if (interrupted) return;
    const ipc = window.workstation;
    let disposed = false;
    let stopped = false;
    let id;
    let stopCamera;
    let releasing;
    let timer;
    let heartbeat;
    let nextSampleAt = 0;
    const samples = [];

    function release() {
      if (stopped) return releasing;
      stopped = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      releasing = stopCamera?.();
      samples.length = 0;
      callbacks.current.onCameraActive(false);
      return releasing;
    }

    function fail(message) {
      const releasePending = release();
      if (id) void Promise.resolve(releasePending).then(() => ipc.endCapture(id)).catch(() => {});
      if (!disposed) setError(message);
    }

    async function observe(observation) {
      if (stopped) return;
      try {
        if (!enrolling) {
          const result = await ipc.checkFace(id, observation);
          if (stopped) return;
          if (result === 'recognized') {
            await release();
            await ipc.finishRecognition(id);
            if (!disposed) callbacks.current.onRecognized();
          } else if (result === 'stopped') {
            fail('Recognition ended. You can try again or continue manually.');
          } else {
            setStatus(result);
          }
          return;
        }

        setStatus(observation.kind);
        if (observation.kind !== 'face' || performance.now() < nextSampleAt) return;
        samples.push(observation.embedding);
        nextSampleAt = performance.now() + 700;
        setCount(samples.length);
        if (samples.length === ENROLLMENT_SAMPLES) {
          const completed = samples.slice();
          await release();
          setStatus('saving');
          await ipc.enroll(id, completed);
          if (!disposed) callbacks.current.onEnrolled();
        }
      } catch (failure) {
        fail(failure.message);
      }
    }

    async function start() {
      try {
        id = await ipc.beginCapture(mode);
        if (disposed) {
          await ipc.endCapture(id);
          return;
        }
        heartbeat = setInterval(() => { void ipc.captureHeartbeat(id).catch(() => {}); }, 750);
        timer = setTimeout(() => fail(enrolling ? 'Enrollment timed out. Try again with your face centered.'
          : 'We couldn’t recognize you. Try again in better light or continue manually.'), enrolling ? 40_000 : 15_000);
        stopCamera = startCamera(video.current, {
          observe,
          status(value) {
            if (value === 'camera-error') fail('The camera is unavailable. Check Windows camera permissions or close other apps using it.');
            else if (value === 'model-error') fail('The local recognition models could not start.');
            else if (value === 'streaming') {
              callbacks.current.onCameraActive(true);
              setStatus('empty');
            }
            else setStatus(value);
          },
        });
      } catch (failure) {
        fail(failure.message);
      }
    }

    void start();
    return () => {
      disposed = true;
      const releasePending = release();
      if (id) void Promise.resolve(releasePending).then(() => ipc.endCapture(id)).catch(() => {});
    };
  }, [mode, enrolling, interrupted]);

  const failure = error || (interrupted && (enrolling ? 'Enrollment was interrupted.' : 'Recognition was interrupted.'));
  const saving = status === 'saving' && !failure;
  return (
    <Dialog title={enrolling ? 'Set up face recognition' : 'Finding your profile'} onClose={onClose} locked={saving} className="face-dialog">
      {!failure && <div className="camera-preview" hidden={saving}>
        <video ref={video} muted playsInline autoPlay aria-label="Camera preview" />
        <span className="camera-reticle" aria-hidden="true" />
      </div>}
      <p className={failure ? 'error' : 'muted'} role={failure ? 'alert' : 'status'}>{failure || statusText[status]}</p>
      {enrolling && !failure && <div className="sample-progress">
        <progress value={count} max={ENROLLMENT_SAMPLES} aria-label="Enrollment samples captured" />
        <span>{count} of {ENROLLMENT_SAMPLES} samples</span>
      </div>}
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={onClose} disabled={saving}>{failure ? 'Close' : 'Cancel'}</button>
        {!enrolling && <button type="button" className={`button ${failure ? 'secondary' : 'primary'}`} onClick={onManual}>Continue manually</button>}
        {failure && <button type="button" className="button primary" onClick={onRetry} disabled={!cameraAvailable}>Retry</button>}
      </div>
    </Dialog>
  );
}

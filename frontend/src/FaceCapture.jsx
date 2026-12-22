import { useEffect, useRef, useState } from 'react';
import { probeChallengeStep } from './api.js';

const BLINK_FPS = 20;
const BLINK_SECONDS = 5.0;
const TURN_FPS = 15;
const TURN_SECONDS = 4.5;
const MIN_BLINK_FRAMES = 6;
const MIN_TURN_FRAMES = 4;
const W = 320;
const H = 240;
const COUNTDOWN_SECONDS = 2;
const COUNTDOWN_TICK_MS = 500;

const wait = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function instruction(step) {
  if (step.action === 'blink') {
    return step.count === 1 ? 'Blink once' : `Blink ${step.count} times`;
  }
  return step.action === 'turn_left'
    ? 'Slowly turn your head to your left'
    : 'Slowly turn your head to your right';
}

function shortLabel(step) {
  if (step.action === 'blink') return `Blink ${step.count}×`;
  return step.action === 'turn_left' ? 'Turn left' : 'Turn right';
}

const EyeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

const TurnLeftIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
    <path d="M19 12H6M11 7l-5 5 5 5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const TurnRightIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
    <path d="M5 12h13M13 7l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SunIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" strokeLinecap="round" />
  </svg>
);

const FrameIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" strokeLinecap="round" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const GlassesIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="7" cy="14" r="3" />
    <circle cx="17" cy="14" r="3" />
    <path d="M10 14h4M4 14l2-6M20 14l-2-6M4 20 20 4" strokeLinecap="round" />
  </svg>
);

const CameraOffIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M16 16v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2l1.5-2h6l1.5 2h1a2 2 0 0 1 2 2v5" strokeLinecap="round" />
    <path d="m22 8-4 3 4 3V8z" strokeLinejoin="round" />
    <path d="m3 3 18 18" strokeLinecap="round" />
  </svg>
);

function StepActionIcon({ action }) {
  if (action === 'blink') return <EyeIcon />;
  return action === 'turn_left' ? <TurnLeftIcon /> : <TurnRightIcon />;
}

export default function FaceCapture({ token, steps, flow, identifier, onDone, onCancel, title }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const runIdRef = useRef(0);

  const [phase, setPhase] = useState('asking'); // asking | ready | countdown | recording | blocked
  const [countdown, setCountdown] = useState(COUNTDOWN_SECONDS);
  const [current, setCurrent] = useState(0);
  const [progress, setProgress] = useState(0);
  const [liveHint, setLiveHint] = useState('');

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        if (!cancelled) setPhase('ready');
      })
      .catch(() => !cancelled && setPhase('blocked'));

    return () => {
      cancelled = true;
      runIdRef.current += 1;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function startWithCountdown() {
    const runId = ++runIdRef.current;
    setPhase('countdown');
    for (let n = COUNTDOWN_SECONDS; n >= 1; n--) {
      if (runId !== runIdRef.current) return;
      setCountdown(n);
      await wait(COUNTDOWN_TICK_MS);
    }
    if (runId !== runIdRef.current) return;
    await record(runId);
  }

  function cancelCountdown() {
    runIdRef.current += 1;
    setCountdown(COUNTDOWN_SECONDS);
    setPhase('ready');
  }

  async function record(runId) {
    const video = videoRef.current;
    if (!video || runId !== runIdRef.current) return;

    setPhase('recording');
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const shots = [];
    const segments = [];

    for (let s = 0; s < steps.length; s++) {
      if (runId !== runIdRef.current) return;
      setCurrent(s);
      setLiveHint('');
      const isBlink = steps[s].action === 'blink';
      const fps = isBlink ? BLINK_FPS : TURN_FPS;
      const ticks = Math.round(fps * (isBlink ? BLINK_SECONDS : TURN_SECONDS));
      const minFrames = isBlink ? MIN_BLINK_FRAMES : MIN_TURN_FRAMES;
      const probeEvery = isBlink ? 2 : 1;
      const frameInterval = 1000 / fps;
      const start = shots.length;
      const stepBlobs = [];
      let sentCount = 0;
      let stepConfirmed = false;
      let probing = false;

      for (let t = 0; t < ticks; t++) {
        if (runId !== runIdRef.current) return;
        const began = performance.now();
        ctx.drawImage(video, 0, 0, W, H); // not mirrored on purpose
        const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.68));
        if (runId !== runIdRef.current) return;
        shots.push(blob);
        stepBlobs.push(blob);

        if (
          token &&
          !stepConfirmed &&
          !probing &&
          stepBlobs.length > sentCount &&
          (t % probeEvery === 0 || stepBlobs.length >= minFrames)
        ) {
          probing = true;
          const batchEnd = stepBlobs.length;
          const payloadFrames = stepBlobs.slice(sentCount, batchEnd);
          sentCount = batchEnd;
          probeChallengeStep({ token, stepIndex: s, frames: payloadFrames })
            .then((res) => {
              if (runId !== runIdRef.current) return;
              if (isBlink && typeof res.blinks === 'number' && !res.passed) {
                setLiveHint(`${res.blinks} of ${res.target} blink${res.target === 1 ? '' : 's'} detected`);
              }
              if (res.passed) {
                stepConfirmed = true;
              }
            })
            .catch(() => {})
            .finally(() => {
              probing = false;
            });
        }

        if (stepConfirmed && stepBlobs.length >= minFrames) {
          setProgress((s + 1) / steps.length);
          break;
        }
        setProgress((s + t / ticks) / steps.length);
        await wait(frameInterval - (performance.now() - began));
      }
      segments.push({ action: steps[s].action, start, end: shots.length });
    }
    if (runId !== runIdRef.current) return;
    setLiveHint('');
    setProgress(1);
    onDone(shots, segments);
  }

  const R = 132;
  const C = 2 * Math.PI * R;
  const ringProgress =
    phase === 'countdown'
      ? (COUNTDOWN_SECONDS - countdown + 1) / COUNTDOWN_SECONDS
      : phase === 'recording'
      ? progress
      : 0;

  return (
    <div className="face">
      <div className="face-top">
        <span className="flow-pill">
          {flow === 'register' ? 'New profile setup' : 'Live sign-in check'}
        </span>
        <h2>{title}</h2>
        {identifier && <span className="ident-pill">{identifier}</span>}
      </div>

      <div className="challenge-pills" aria-label="Verification sequence">
        {steps.map((step, idx) => {
          const stateClass =
            phase === 'recording'
              ? idx < current
                ? 'done'
                : idx === current
                ? 'active'
                : ''
              : '';
          return (
            <span key={`${step.action}-${idx}`} className={`challenge-pill ${stateClass}`}>
              <span>{phase === 'recording' && idx < current ? '✓' : idx + 1}.</span>
              <span>{shortLabel(step)}</span>
            </span>
          );
        })}
      </div>

      <div className="lens-wrap">
        <div className="lens">
          <video ref={videoRef} autoPlay playsInline muted />

          {/* Framing guide overlay */}
          {(phase === 'ready' || phase === 'countdown' || phase === 'recording') && (
            <svg className="lens-guide" viewBox="0 0 252 252" aria-hidden="true">
              <ellipse
                cx="126"
                cy="122"
                rx="64"
                ry="84"
                className={`guide-oval ${
                  phase === 'recording' ? 'recording' : phase === 'countdown' ? 'countdown' : ''
                }`}
              />
              {phase !== 'recording' && (
                <>
                  <path d="M52 72V56h16M200 72V56h-16M52 180v16h16M200 180v16h-16" className="guide-tick" fill="none" />
                </>
              )}
            </svg>
          )}

          {phase === 'asking' && (
            <div className="lens-overlay solid">
              <div className="spinner" style={{ borderTopColor: '#fff', borderColor: 'rgba(255,255,255,0.2)' }} />
            </div>
          )}

          {phase === 'blocked' && (
            <div className="lens-overlay solid">
              <CameraOffIcon />
            </div>
          )}

          {phase === 'countdown' && (
            <div className="lens-overlay" aria-live="assertive">
              <span key={countdown} className="countdown-num">
                {countdown}
              </span>
              <span className="countdown-label">Hold steady</span>
            </div>
          )}

          {/* Outer progress ring */}
          <svg className="lens-ring" viewBox="0 0 280 280" aria-hidden="true">
            <circle cx="140" cy="140" r={R} className="track" />
            <circle
              cx="140"
              cy="140"
              r={R}
              className={`bar ${phase === 'countdown' ? 'countdown-bar' : ''}`}
              strokeDasharray={C}
              strokeDashoffset={C * (1 - ringProgress)}
              transform="rotate(-90 140 140)"
            />
          </svg>
        </div>

        {phase === 'ready' && (
          <div className="lens-status-badge">
            <span className="ready-dot" />
            Align face in oval
          </div>
        )}
        {phase === 'countdown' && (
          <div className="lens-status-badge">
            <span className="ready-dot" />
            Starting in {countdown}…
          </div>
        )}
        {phase === 'recording' && (
          <div className="lens-status-badge">
            <span className="rec-dot" />
            REC · Step {current + 1}/{steps.length}
          </div>
        )}
      </div>

      <div
        className={`prompt-card ${
          phase === 'recording' ? 'recording' : phase === 'countdown' ? 'countdown' : ''
        }`}
        aria-live="polite"
      >
        {phase === 'asking' && (
          <>
            <p className="prompt-main">Allow camera access</p>
            <p className="prompt-sub">Confirm the browser permission prompt to continue.</p>
          </>
        )}
        {phase === 'blocked' && (
          <>
            <p className="prompt-main">Camera access is blocked</p>
            <p className="prompt-sub">
              Allow camera access in your browser’s site settings, then reload this page.
            </p>
          </>
        )}
        {phase === 'ready' && (
          <>
            <p className="prompt-main">Center your face inside the oval</p>
            <p className="prompt-sub">A quick countdown runs before recording starts.</p>
          </>
        )}
        {phase === 'countdown' && (
          <>
            <p className="prompt-main">Starting in {countdown}…</p>
            <p className="prompt-sub">Look straight ahead — first up: {shortLabel(steps[0])}.</p>
          </>
        )}
        {phase === 'recording' && (
          <>
            <p className="prompt-main">
              <StepActionIcon action={steps[current].action} />
              <span>{instruction(steps[current])}</span>
            </p>
            <p className="prompt-sub">
              Step {current + 1} of {steps.length} ·{' '}
              {liveHint
                ? liveHint
                : steps[current].action === 'blink'
                ? 'Blink naturally (advances as soon as detected)'
                : 'Turn your head (advances as soon as detected)'}
            </p>
          </>
        )}
      </div>

      {phase === 'ready' && (
        <div className="framing-tips" aria-label="Framing checklist">
          <div className="tip-item">
            <FrameIcon />
            <span>Face centered</span>
          </div>
          <div className="tip-item">
            <SunIcon />
            <span>Good light</span>
          </div>
          <div className="tip-item">
            <GlassesIcon />
            <span>No glasses</span>
          </div>
        </div>
      )}

      <div className="btn-stack">
        {phase === 'ready' && (
          <button className="primary" onClick={startWithCountdown}>
            Start face check
          </button>
        )}
        {phase === 'countdown' && (
          <button className="secondary" onClick={cancelCountdown}>
            Cancel countdown
          </button>
        )}
        {(phase === 'asking' || phase === 'ready' || phase === 'blocked') && (
          <button className="secondary" onClick={onCancel}>
            Back
          </button>
        )}
      </div>
    </div>
  );
}

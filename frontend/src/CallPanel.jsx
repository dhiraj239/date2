import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import {
  acceptCall,
  endCall,
  getActiveCalls,
  getCallConfig,
  getCallContacts,
  getDeviceKey,
  getEncryptedKeyPackages,
  initiateCall,
  postEncryptedKeyPackage,
  registerDeviceKey,
  rejectCall,
} from './api.js';
import {
  createLiveKitE2EE,
  generateDeviceKeyPair,
  generateRandomCallKeyBytes,
  unwrapCallKeyFromPeer,
  wrapCallKeyForPeer,
} from './e2ee.js';

const PhoneCallIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const VideoCallIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="2" y="6" width="14" height="12" rx="2.5" />
    <path d="m16 10 6-3.5v11L16 14z" strokeLinejoin="round" />
  </svg>
);

const MicIcon = ({ muted }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5 10.5a7 7 0 0 0 14 0M12 17.5v4M8.5 21.5h7" strokeLinecap="round" />
    {muted && <path d="M3 3l18 18" strokeLinecap="round" />}
  </svg>
);

const CamIcon = ({ off }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="2" y="6" width="14" height="12" rx="2.5" />
    <path d="m16 10 6-3.5v11L16 14z" strokeLinejoin="round" />
    {off && <path d="M3 3l18 18" strokeLinecap="round" />}
  </svg>
);

const HangupIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
    <path d="M22 15.5c-2.8-2.3-6.3-3.5-10-3.5s-7.2 1.2-10 3.5l2.1 2.9a1.5 1.5 0 0 0 2 .3l2.6-1.7a1.5 1.5 0 0 0 .7-1.3v-1.2c1.7-.3 3.5-.3 5.2 0v1.2c0 .5.3 1 .7 1.3l2.6 1.7a1.5 1.5 0 0 0 2-.3l2.1-2.9z" strokeLinejoin="round" />
  </svg>
);

function formatDuration(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export default function CallPanel({ session, currentUser }) {
  const [contacts, setContacts] = useState([]);
  const [target, setTarget] = useState('');
  const [livekitReady, setLivekitReady] = useState(true);
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null); // { callId, peerName, peerIdent, callType, status }
  const [connStatus, setConnStatus] = useState('');
  const [duration, setDuration] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [e2eeActive, setE2eeActive] = useState(false);
  const [callError, setCallError] = useState('');
  const [busy, setBusy] = useState(false);

  const roomRef = useRef(null);
  const deviceKeyRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);

  useEffect(() => {
    getCallConfig()
      .then((cfg) => setLivekitReady(Boolean(cfg.livekit_configured)))
      .catch(() => {});

    if (!session) return;
    getCallContacts(session)
      .then((res) => {
        const list = res.contacts || [];
        setContacts(list);
        if (list.length && !target) {
          setTarget(list[0].identifier);
        }
      })
      .catch(() => {});

    generateDeviceKeyPair()
      .then((kp) => {
        deviceKeyRef.current = kp;
        return registerDeviceKey(session, kp.publicJwk);
      })
      .catch(() => {});
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const poll = () => {
      getActiveCalls(session)
        .then((res) => {
          const list = res.calls || [];
          const incoming = list.find((c) => c.direction === 'incoming' && c.status === 'ringing');
          setIncomingCall(incoming || null);
          if (activeCall) {
            const match = list.find((c) => c.call_id === activeCall.callId);
            if (!match) {
              cleanupRoom();
              setActiveCall(null);
            } else if (match.status === 'active' && activeCall.status !== 'active') {
              setActiveCall((prev) => (prev ? { ...prev, status: 'active' } : null));
              setConnStatus('Connected');
            }
          }
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 2500);
    return () => clearInterval(timer);
  }, [session, activeCall?.callId, activeCall?.status]);

  useEffect(() => {
    if (!activeCall || connStatus !== 'Connected') {
      setDuration(0);
      return;
    }
    const timer = setInterval(() => setDuration((d) => d + 1), 1000);
    return () => clearInterval(timer);
  }, [activeCall?.callId, connStatus]);

  useEffect(() => () => cleanupRoom(), []);

  function cleanupRoom() {
    if (roomRef.current) {
      try {
        roomRef.current.disconnect();
      } catch {
        // ignore
      }
      roomRef.current = null;
    }
    setE2eeActive(false);
    setMicMuted(false);
    setCamOff(false);
  }

  async function connectToLiveKit({ livekitUrl, token, callType, callKeyBytes }) {
    let e2eeOptions;
    try {
      if (callKeyBytes && typeof Worker !== 'undefined') {
        e2eeOptions = await createLiveKitE2EE(callKeyBytes);
        setE2eeActive(true);
      }
    } catch {
      e2eeOptions = undefined;
    }

    const room = new Room(e2eeOptions ? { e2ee: e2eeOptions } : {});
    if (e2eeOptions) {
      await room.setE2EEEnabled(true).catch(() => {});
    }
    roomRef.current = room;

    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Video && remoteVideoRef.current) {
        track.attach(remoteVideoRef.current);
      } else if (track.kind === Track.Kind.Audio && remoteAudioRef.current) {
        track.attach(remoteAudioRef.current);
      }
    });

    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach();
    });

    room.on(RoomEvent.Reconnecting, () => setConnStatus('Reconnecting…'));
    room.on(RoomEvent.Reconnected, () => setConnStatus('Connected'));
    room.on(RoomEvent.Disconnected, () => {
      cleanupRoom();
      setActiveCall(null);
      setConnStatus('');
    });

    await room.connect(livekitUrl, token);
    await room.localParticipant.setMicrophoneEnabled(true);
    if (callType === 'video') {
      await room.localParticipant.setCameraEnabled(true);
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (camPub?.track && localVideoRef.current) {
        camPub.track.attach(localVideoRef.current);
      }
    }
    setConnStatus('Connected');
  }

  async function startCall(callType) {
    setCallError('');
    const callee = target.trim();
    if (!callee) {
      setCallError('Select a contact or enter an email/phone to call.');
      return;
    }
    setBusy(true);
    try {
      const res = await initiateCall(session, { calleeIdentifier: callee, callType });
      const peerObj = contacts.find((c) => c.identifier === callee);
      setActiveCall({
        callId: res.call_id,
        peerIdent: callee,
        peerName: peerObj?.name || callee,
        callType,
        status: 'ringing',
      });
      setConnStatus('Calling…');

      const callKeyBytes = generateRandomCallKeyBytes();
      if (deviceKeyRef.current) {
        getDeviceKey(session, callee)
          .then((peerKey) =>
            wrapCallKeyForPeer(callKeyBytes, deviceKeyRef.current.privateKey, peerKey.public_key_jwk),
          )
          .then((ct) =>
            postEncryptedKeyPackage(session, res.call_id, {
              recipientIdentifier: callee,
              ciphertextB64: ct,
            }),
          )
          .catch(() => {});
      }

      await connectToLiveKit({
        livekitUrl: res.livekit_url,
        token: res.token,
        callType,
        callKeyBytes,
      });
    } catch (err) {
      setCallError(err.message);
      cleanupRoom();
      setActiveCall(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept() {
    if (!incomingCall) return;
    setCallError('');
    setBusy(true);
    try {
      const res = await acceptCall(session, incomingCall.call_id);
      setActiveCall({
        callId: incomingCall.call_id,
        peerIdent: incomingCall.peer_identifier,
        peerName: incomingCall.peer_name,
        callType: incomingCall.call_type,
        status: 'active',
      });
      setIncomingCall(null);
      setConnStatus('Connecting…');

      let callKeyBytes = null;
      if (deviceKeyRef.current) {
        try {
          const [pkgRes, peerKey] = await Promise.all([
            getEncryptedKeyPackages(session, res.call_id),
            getDeviceKey(session, incomingCall.peer_identifier),
          ]);
          const latest = pkgRes.packages?.[0];
          if (latest?.ciphertext_b64) {
            callKeyBytes = await unwrapCallKeyFromPeer(
              latest.ciphertext_b64,
              deviceKeyRef.current.privateKey,
              peerKey.public_key_jwk,
            );
          }
        } catch {
          callKeyBytes = null;
        }
      }

      await connectToLiveKit({
        livekitUrl: res.livekit_url,
        token: res.token,
        callType: res.call_type,
        callKeyBytes,
      });
    } catch (err) {
      setCallError(err.message);
      cleanupRoom();
      setActiveCall(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!incomingCall) return;
    await rejectCall(session, incomingCall.call_id).catch(() => {});
    setIncomingCall(null);
  }

  async function handleEndCall() {
    if (!activeCall) return;
    const id = activeCall.callId;
    cleanupRoom();
    setActiveCall(null);
    setConnStatus('');
    await endCall(session, id).catch(() => {});
  }

  async function toggleMic() {
    if (!roomRef.current) return;
    const next = !micMuted;
    await roomRef.current.localParticipant.setMicrophoneEnabled(!next).catch(() => {});
    setMicMuted(next);
  }

  async function toggleCam() {
    if (!roomRef.current) return;
    const next = !camOff;
    await roomRef.current.localParticipant.setCameraEnabled(!next).catch(() => {});
    setCamOff(next);
  }

  if (incomingCall && !activeCall) {
    return (
      <div className="call-panel">
        <div className="call-incoming">
          <div className="call-avatar" aria-hidden="true">
            {(incomingCall.peer_name || '?')[0].toUpperCase()}
          </div>
          <h3>{incomingCall.peer_name}</h3>
          <p className="call-sub">
            Incoming {incomingCall.call_type === 'video' ? 'Video' : 'Audio'} Call
          </p>
          <div className="call-actions-row">
            <button type="button" className="call-btn accept" disabled={busy} onClick={handleAccept}>
              {incomingCall.call_type === 'video' ? <VideoCallIcon /> : <PhoneCallIcon />}
              <span>Accept</span>
            </button>
            <button type="button" className="call-btn reject" disabled={busy} onClick={handleReject}>
              <HangupIcon />
              <span>Reject</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeCall) {
    const isVideo = activeCall.callType === 'video';
    return (
      <div className="call-panel">
        <div className="call-active">
          <div className="call-active-head">
            <div>
              <strong>{activeCall.peerName}</strong>
              <span className="call-status-meta">
                {connStatus || 'Connecting…'} · {formatDuration(duration)}
              </span>
            </div>
            {e2eeActive && <span className="e2ee-pill">E2EE</span>}
          </div>

          <div className={`call-stage ${isVideo ? 'video' : 'audio'}`}>
            <audio ref={remoteAudioRef} autoPlay />
            {isVideo ? (
              <>
                <video ref={remoteVideoRef} className="remote-video" autoPlay playsInline />
                <video ref={localVideoRef} className="local-video" autoPlay playsInline muted />
              </>
            ) : (
              <div className="audio-stage">
                <div className="call-avatar large" aria-hidden="true">
                  {(activeCall.peerName || '?')[0].toUpperCase()}
                </div>
                <span>Audio call in progress</span>
              </div>
            )}
          </div>

          <div className="call-controls">
            <button
              type="button"
              className={`ctrl-btn ${micMuted ? 'off' : ''}`}
              onClick={toggleMic}
              aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              <MicIcon muted={micMuted} />
            </button>
            {isVideo && (
              <button
                type="button"
                className={`ctrl-btn ${camOff ? 'off' : ''}`}
                onClick={toggleCam}
                aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
              >
                <CamIcon off={camOff} />
              </button>
            )}
            <button
              type="button"
              className="ctrl-btn end"
              onClick={handleEndCall}
              aria-label="End call"
            >
              <HangupIcon />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="call-panel">
      <div className="call-header">
        <strong>Audio & Video Call</strong>
        <span className={`lk-status ${livekitReady ? 'ok' : 'warn'}`}>
          {livekitReady ? 'LiveKit Ready' : 'Configure LiveKit in .env'}
        </span>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="call-target">
          Select user to call
        </label>
        {contacts.length > 0 ? (
          <select
            id="call-target"
            className="select-input"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setCallError('');
            }}
          >
            {contacts.map((c) => (
              <option key={c.identifier} value={c.identifier}>
                {c.name !== c.identifier ? `${c.name} (${c.identifier})` : c.identifier}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="call-target"
            type="text"
            className="call-input"
            placeholder="Enter recipient email or phone"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setCallError('');
            }}
          />
        )}
      </div>

      {callError && (
        <div className="alert bad" role="alert">
          <span>{callError}</span>
        </div>
      )}

      <div className="call-actions-row">
        <button
          type="button"
          className="call-btn audio"
          disabled={busy || !session}
          onClick={() => startCall('audio')}
        >
          <PhoneCallIcon />
          <span>Audio Call</span>
        </button>
        <button
          type="button"
          className="call-btn video"
          disabled={busy || !session}
          onClick={() => startCall('video')}
        >
          <VideoCallIcon />
          <span>Video Call</span>
        </button>
      </div>
    </div>
  );
}

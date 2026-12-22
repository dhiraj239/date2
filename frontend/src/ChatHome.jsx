import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import {
  acceptCall,
  acceptFriendRequest,
  endCall,
  getActiveCalls,
  getCallConfig,
  getChatInbox,
  getChatMessages,
  getDeviceKey,
  getEncryptedKeyPackages,
  getFriends,
  initiateCall,
  postEncryptedKeyPackage,
  registerDeviceKey,
  rejectCall,
  rejectFriendRequest,
  sendChatMessage,
  sendFriendRequest,
} from './api.js';
import {
  createLiveKitE2EE,
  generateDeviceKeyPair,
  generateRandomCallKeyBytes,
  unwrapCallKeyFromPeer,
  wrapCallKeyForPeer,
} from './e2ee.js';

const PhoneCallIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const VideoCallIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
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

const SendIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const LockSmallIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" strokeLinecap="round" />
  </svg>
);

const ChatNavIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" strokeLinejoin="round" />
  </svg>
);

const HomeNavIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" strokeLinejoin="round" />
  </svg>
);

const UserNavIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" strokeLinecap="round" />
  </svg>
);

const LogoutNavIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function formatDuration(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatTime(epoch) {
  try {
    return new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const AVATAR_TONES = [
  'linear-gradient(135deg, #6366f1, #4f46e5)',
  'linear-gradient(135deg, #10b981, #059669)',
  'linear-gradient(135deg, #f59e0b, #d97706)',
  'linear-gradient(135deg, #ec4899, #db2777)',
  'linear-gradient(135deg, #0ea5e9, #0284c7)',
  'linear-gradient(135deg, #8b5cf6, #7c3aed)',
];

function avatarBg(name) {
  const ch = (name || 'A').charCodeAt(0);
  return AVATAR_TONES[ch % AVATAR_TONES.length];
}

function playTone(freq = 660, durationMs = 140) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  } catch {
    // ignore autoplay restrictions
  }
}

function showBrowserNotification(title, body) {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch {
    // ignore
  }
}

const QUICK_EMOJIS = ['👋', '👍', '❤️', '😂', '🎉', '🔥'];
const QUICK_REPLIES = [
  'Hi there 👋',
  'Ready for a quick call?',
  'Let’s hop on video!',
];

export default function ChatHome({ session, currentUser, onSignOut }) {
  const [view, setView] = useState('home'); // 'home' | 'messages' | 'profile'
  const [profileUser, setProfileUser] = useState(null);
  const [contacts, setContacts] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [discoverUsers, setDiscoverUsers] = useState([]);
  const [busyFriendId, setBusyFriendId] = useState('');
  const [friendLookup, setFriendLookup] = useState('');
  const [search, setSearch] = useState('');
  const [selectedPeer, setSelectedPeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [showEmojis, setShowEmojis] = useState(false);

  const [livekitReady, setLivekitReady] = useState(true);
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [connStatus, setConnStatus] = useState('');
  const [duration, setDuration] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [e2eeActive, setE2eeActive] = useState(false);
  const [callError, setCallError] = useState('');
  const [busyCall, setBusyCall] = useState(false);
  const [unreadBySender, setUnreadBySender] = useState({});
  const [toast, setToast] = useState(null);
  const [notifPerm, setNotifPerm] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  );

  const roomRef = useRef(null);
  const deviceKeyRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const threadEndRef = useRef(null);
  const viewHistoryRef = useRef([]);
  const lastInboxIdRef = useRef(null);
  const notifiedCallIdRef = useRef('');
  const knownReqIdsRef = useRef(null);
  const selectedPeerRef = useRef(null);

  useEffect(() => {
    selectedPeerRef.current = selectedPeer;
  }, [selectedPeer]);

  const refreshFriends = async () => {
    if (!session) return;
    try {
      const res = await getFriends(session);
      const friendsList = res.friends || [];
      const reqList = res.incoming_requests || [];
      const discList = res.discover || [];

      setContacts(friendsList);
      setIncomingRequests(reqList);
      setDiscoverUsers(discList);

      // Notify on newly arrived friend requests
      if (knownReqIdsRef.current === null) {
        knownReqIdsRef.current = new Set(reqList.map((r) => r.id));
      } else {
        for (const r of reqList) {
          if (!knownReqIdsRef.current.has(r.id)) {
            knownReqIdsRef.current.add(r.id);
            playTone(740, 140);
            showBrowserNotification(
              'New Friend Request',
              `${r.requester_name} (${r.requester_id}) wants to connect`,
            );
            setToast({
              senderId: r.requester_id,
              senderName: `${r.requester_name} (${r.requester_id})`,
              body: 'Sent you a friend request',
              requestId: r.id,
            });
          }
        }
      }

      const cur = selectedPeerRef.current;
      if (!cur && friendsList.length > 0) {
        setSelectedPeer(friendsList[0]);
      } else if (!cur && discList.length > 0) {
        setSelectedPeer(discList[0]);
      } else if (cur) {
        const updatedFriend = friendsList.find((f) => f.identifier === cur.identifier);
        const updatedDisc = discList.find((d) => d.identifier === cur.identifier);
        if (updatedFriend) setSelectedPeer(updatedFriend);
        else if (updatedDisc) setSelectedPeer(updatedDisc);
      }
    } catch {
      // ignore transient poll errors
    }
  };

  useEffect(() => {
    getCallConfig()
      .then((cfg) => setLivekitReady(Boolean(cfg.livekit_configured)))
      .catch(() => {});

    if (!session) return;
    refreshFriends();
    const friendTimer = setInterval(refreshFriends, 3000);

    generateDeviceKeyPair()
      .then((kp) => {
        deviceKeyRef.current = kp;
        return registerDeviceKey(session, kp.publicJwk);
      })
      .catch(() => {});

    return () => clearInterval(friendTimer);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let closed = false;
    let ws = null;
    let reconnectTimer = null;
    let pingTimer = null;

    const connectWs = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/ws?token=${encodeURIComponent(session)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        pingTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send('ping');
        }, 15000);
      };

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'incoming_call' && data.call) {
            const c = data.call;
            setIncomingCall(c);
            if (notifiedCallIdRef.current !== c.call_id) {
              notifiedCallIdRef.current = c.call_id;
              playTone(587, 260);
              showBrowserNotification(
                `Incoming ${c.call_type === 'video' ? 'Video' : 'Audio'} Call`,
                `From ${c.peer_name} (${c.peer_identifier})`,
              );
            }
          } else if (data.type === 'call_updated') {
            if (data.status === 'ended' || data.status === 'rejected') {
              setIncomingCall((prev) => (prev?.call_id === data.call_id ? null : prev));
              setActiveCall((prev) => {
                if (prev?.callId === data.call_id) {
                  cleanupRoom();
                  setConnStatus('');
                  return null;
                }
                return prev;
              });
            } else if (data.status === 'active') {
              setActiveCall((prev) =>
                prev?.callId === data.call_id ? { ...prev, status: 'active' } : prev,
              );
              if ((roomRef.current?.remoteParticipants?.size || 0) === 0) {
                setConnStatus('Connecting…');
              }
            }
          } else if (data.type === 'chat_message' && data.message) {
            const m = data.message;
            if (lastInboxIdRef.current === null || m.id > lastInboxIdRef.current) {
              lastInboxIdRef.current = m.id;
            }
            const curPeerId = selectedPeerRef.current?.identifier;
            if (curPeerId === m.sender_id) {
              setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
            } else {
              setUnreadBySender((prev) => ({
                ...prev,
                [m.sender_id]: (prev[m.sender_id] || 0) + 1,
              }));
              setToast({
                senderId: m.sender_id,
                senderName: m.sender_name || m.sender_id,
                body: m.body,
              });
            }
            playTone(740, 160);
            showBrowserNotification(`Message from ${m.sender_name || m.sender_id}`, m.body);
          } else if (data.type === 'friend_request' || data.type === 'friend_accepted') {
            refreshFriends();
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (!closed) {
          reconnectTimer = setTimeout(connectWs, 2000);
        }
      };
    };

    connectWs();
    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [session]);

  useEffect(() => {
    if (!incomingCall || activeCall) {
      document.title = 'Date2';
      return;
    }
    const label = `📞 Call from ${incomingCall.peer_name || incomingCall.peer_identifier}`;
    let flip = false;
    document.title = label;
    const t = setInterval(() => {
      flip = !flip;
      document.title = flip ? 'Date2' : label;
    }, 900);
    return () => {
      clearInterval(t);
      document.title = 'Date2';
    };
  }, [incomingCall?.call_id, Boolean(activeCall)]);

  useEffect(() => {
    const peerIsFriend = contacts.some((f) => f.identifier === selectedPeer?.identifier);
    if (!session || !selectedPeer?.identifier || !peerIsFriend) {
      setMessages([]);
      return;
    }
    let active = true;
    const load = () => {
      getChatMessages(session, selectedPeer.identifier)
        .then((res) => {
          if (active) setMessages(res.messages || []);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [session, selectedPeer?.identifier]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedPeer?.identifier]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const pollInbox = () => {
      const afterId = lastInboxIdRef.current ?? 0;
      getChatInbox(session, afterId)
        .then((res) => {
          if (!active) return;
          const list = res.messages || [];
          if (list.length === 0) {
            if (lastInboxIdRef.current === null) lastInboxIdRef.current = 0;
            return;
          }
          const maxId = list[list.length - 1].id;
          if (lastInboxIdRef.current === null) {
            // Initial load: record latest ID without alerting for historical messages
            lastInboxIdRef.current = maxId;
            return;
          }
          lastInboxIdRef.current = maxId;
          const currentPeerId = selectedPeerRef.current?.identifier;
          const latest = list[list.length - 1];
          setUnreadBySender((prev) => {
            const next = { ...prev };
            for (const m of list) {
              if (m.sender_id !== currentPeerId) {
                next[m.sender_id] = (next[m.sender_id] || 0) + 1;
              }
            }
            return next;
          });
          playTone(740, 150);
          showBrowserNotification(
            `Message from ${latest.sender_name || latest.sender_id}`,
            latest.body,
          );
          if (latest.sender_id !== currentPeerId) {
            setToast({
              senderId: latest.sender_id,
              senderName: latest.sender_name || latest.sender_id,
              body: latest.body,
            });
          }
        })
        .catch(() => {});
    };
    pollInbox();
    const timer = setInterval(pollInbox, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [session]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!session) return;
    const poll = () => {
      getActiveCalls(session)
        .then((res) => {
          const list = res.calls || [];
          const incoming = list.find((c) => c.direction === 'incoming' && c.status === 'ringing');
          setIncomingCall(incoming || null);
          if (incoming && notifiedCallIdRef.current !== incoming.call_id) {
            notifiedCallIdRef.current = incoming.call_id;
            playTone(587, 220);
            showBrowserNotification(
              `Incoming ${incoming.call_type === 'video' ? 'Video' : 'Audio'} Call`,
              `From ${incoming.peer_name} (${incoming.peer_identifier})`,
            );
          }
          if (activeCall) {
            const match = list.find((c) => c.call_id === activeCall.callId);
            if (!match) {
              cleanupRoom();
              setActiveCall(null);
              setConnStatus('');
            } else {
              const hasRemote = (roomRef.current?.remoteParticipants?.size || 0) > 0;
              if (match.status === 'ringing') {
                setConnStatus(hasRemote ? 'Connected' : (match.peer_online ? 'Ringing…' : 'Offline'));
              } else if (match.status === 'active') {
                if (activeCall.status !== 'active') {
                  setActiveCall((prev) => (prev ? { ...prev, status: 'active' } : null));
                }
                setConnStatus(hasRemote ? 'Connected' : 'Connecting…');
              }
            }
          }
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => clearInterval(timer);
  }, [session, activeCall?.callId, activeCall?.status]);

  useEffect(() => {
    if (!incomingCall || activeCall) return;
    const ringTimer = setInterval(() => playTone(587, 220), 2600);
    return () => clearInterval(ringTimer);
  }, [incomingCall?.call_id, Boolean(activeCall)]);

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
    setAudioBlocked(false);
  }

  function attachTrack(track) {
    if (track.kind === Track.Kind.Video && remoteVideoRef.current) {
      track.attach(remoteVideoRef.current);
      remoteVideoRef.current.play?.().catch(() => {});
    } else if (track.kind === Track.Kind.Audio && remoteAudioRef.current) {
      track.attach(remoteAudioRef.current);
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1.0;
      remoteAudioRef.current.play?.().catch(() => {});
    }
  }

  async function connectToLiveKit({ livekitUrl, token, callType, callKeyBytes, initialStatus }) {
    let e2eeOptions;
    try {
      if (callKeyBytes && typeof Worker !== 'undefined') {
        e2eeOptions = await createLiveKitE2EE(callKeyBytes);
        setE2eeActive(true);
      }
    } catch {
      e2eeOptions = undefined;
    }

    const roomOpts = {
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      ...(e2eeOptions ? { e2ee: e2eeOptions } : {}),
    };
    const room = new Room(roomOpts);
    if (e2eeOptions) {
      await room.setE2EEEnabled(true).catch(() => {});
    }
    roomRef.current = room;

    room.on(RoomEvent.TrackSubscribed, (track) => {
      attachTrack(track);
      setConnStatus('Connected');
    });

    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      setAudioBlocked(!room.canPlaybackAudio);
    });

    room.on(RoomEvent.ParticipantConnected, () => {
      setConnStatus('Connected');
    });

    room.on(RoomEvent.ParticipantDisconnected, () => {
      if (room.remoteParticipants.size === 0) {
        setConnStatus('Connecting…');
      }
    });

    room.on(RoomEvent.TrackUnsubscribed, (track) => track.detach());
    room.on(RoomEvent.Reconnecting, () => setConnStatus('Reconnecting…'));
    room.on(RoomEvent.Reconnected, () => {
      setConnStatus(room.remoteParticipants.size > 0 ? 'Connected' : 'Connecting…');
    });
    room.on(RoomEvent.Disconnected, () => {
      cleanupRoom();
      setActiveCall(null);
      setConnStatus('');
    });

    await room.connect(livekitUrl, token);
    await room.startAudio().catch(() => {});
    setAudioBlocked(!room.canPlaybackAudio);

    // Attach any tracks already published by remote participants before connect() resolved
    room.remoteParticipants.forEach((p) => {
      p.trackPublications.forEach((pub) => {
        if (pub.track) attachTrack(pub.track);
      });
    });

    await room.localParticipant.setMicrophoneEnabled(true, {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    if (callType === 'video') {
      await room.localParticipant.setCameraEnabled(true);
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (camPub?.track && localVideoRef.current) {
        camPub.track.attach(localVideoRef.current);
      }
    }
    if (room.remoteParticipants.size > 0) {
      setConnStatus('Connected');
    } else if (initialStatus) {
      setConnStatus(initialStatus);
    }
  }

  async function startCall(callType, targetPeer = selectedPeer) {
    if (!targetPeer?.identifier) return;
    setSelectedPeer(targetPeer);
    setView('messages');
    setCallError('');
    setBusyCall(true);
    const callee = targetPeer.identifier;
    const initialStatus = targetPeer.online ? 'Ringing…' : 'Offline';
    try {
      const res = await initiateCall(session, { calleeIdentifier: callee, callType });
      setActiveCall({
        callId: res.call_id,
        peerIdent: callee,
        peerName: targetPeer.name || callee,
        callType,
        status: 'ringing',
      });
      setConnStatus(initialStatus);

      let syncedKeyBytes = null;
      if (deviceKeyRef.current) {
        try {
          const candidateKey = generateRandomCallKeyBytes();
          const peerKey = await getDeviceKey(session, callee);
          const ct = await wrapCallKeyForPeer(candidateKey, deviceKeyRef.current.privateKey, peerKey.public_key_jwk);
          await postEncryptedKeyPackage(session, res.call_id, {
            recipientIdentifier: callee,
            ciphertextB64: ct,
          });
          syncedKeyBytes = candidateKey;
        } catch {
          syncedKeyBytes = null;
        }
      }

      await connectToLiveKit({
        livekitUrl: res.livekit_url,
        token: res.token,
        callType,
        callKeyBytes: syncedKeyBytes,
        initialStatus,
      });
    } catch (err) {
      setCallError(err.message);
      cleanupRoom();
      setActiveCall(null);
      setConnStatus('');
    } finally {
      setBusyCall(false);
    }
  }

  async function handleAccept() {
    if (!incomingCall) return;
    setCallError('');
    setBusyCall(true);
    try {
      const res = await acceptCall(session, incomingCall.call_id);
      const peerObj = contacts.find((c) => c.identifier === incomingCall.peer_identifier);
      if (peerObj) setSelectedPeer(peerObj);
      setView('messages');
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
      setBusyCall(false);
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

  async function sendQuickText(text) {
    if (!text.trim() || !selectedPeer?.identifier || sendingMsg) return;
    setSendingMsg(true);
    setCallError('');
    try {
      const saved = await sendChatMessage(session, {
        recipientIdentifier: selectedPeer.identifier,
        body: text.trim(),
      });
      setMessages((prev) => [...prev, saved]);
      setDraft('');
      setShowEmojis(false);
    } catch (err) {
      setCallError(err.message);
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    await sendQuickText(draft);
  }

  async function handleAddFriend(identifier) {
    setBusyFriendId(identifier);
    setCallError('');
    try {
      await sendFriendRequest(session, identifier);
      await refreshFriends();
    } catch (err) {
      setCallError(err.message);
    } finally {
      setBusyFriendId('');
    }
  }

  async function handleAcceptFriend(requestId, peerId) {
    setBusyFriendId(String(requestId));
    setCallError('');
    try {
      await acceptFriendRequest(session, requestId);
      await refreshFriends();
      if (peerId) {
        setSelectedPeer((prev) => (prev?.identifier === peerId ? { ...prev, friendship_status: 'accepted' } : prev));
      }
    } catch (err) {
      setCallError(err.message);
    } finally {
      setBusyFriendId('');
    }
  }

  async function handleRejectFriend(requestId) {
    setBusyFriendId(String(requestId));
    setCallError('');
    try {
      await rejectFriendRequest(session, requestId);
      await refreshFriends();
    } catch (err) {
      setCallError(err.message);
    } finally {
      setBusyFriendId('');
    }
  }

  const myId = (currentUser?.identifier || '').trim().toLowerCase();

  const filteredContacts = contacts.filter((c) => {
    if ((c.identifier || '').trim().toLowerCase() === myId) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.identifier.toLowerCase().includes(q);
  });

  const filteredDiscover = discoverUsers.filter((u) => {
    if ((u.identifier || '').trim().toLowerCase() === myId) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.name.toLowerCase().includes(q) || u.identifier.toLowerCase().includes(q);
  });

  const isSelectedFriend = Boolean(
    selectedPeer && contacts.some((f) => f.identifier === selectedPeer.identifier),
  );

  const totalUnread = Object.values(unreadBySender).reduce((sum, n) => sum + (n || 0), 0);
  const allPeople = [...filteredContacts, ...filteredDiscover];
  const activeProfile = profileUser || {
    identifier: currentUser.identifier,
    name: currentUser.name || currentUser.identifier,
    online: true,
    isSelf: true,
  };

  useEffect(() => {
    try {
      window.history.replaceState({ date2View: 'home', profileId: null }, '');
    } catch {
      // ignore
    }
    const onPopState = (ev) => {
      const st = ev.state;
      if (st && st.date2View) {
        setView(st.date2View);
        if (st.date2View === 'profile') {
          if (st.profileId) {
            const found = [...contacts, ...discoverUsers].find((u) => u.identifier === st.profileId);
            setProfileUser(found || { identifier: st.profileId, name: st.profileId });
          } else {
            setProfileUser(null);
          }
        }
      } else {
        setView('home');
        setProfileUser(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateTo(nextView, nextProfile = null) {
    if (nextView === view && (nextView !== 'profile' || nextProfile?.identifier === profileUser?.identifier)) {
      return;
    }
    viewHistoryRef.current.push({ view, profileUser });
    setView(nextView);
    if (nextView === 'profile') {
      setProfileUser(nextProfile);
    }
    try {
      window.history.pushState(
        { date2View: nextView, profileId: nextProfile?.identifier || null },
        '',
      );
    } catch {
      // ignore
    }
  }

  function goBack() {
    if (viewHistoryRef.current.length > 0) {
      const prev = viewHistoryRef.current.pop();
      setView(prev.view);
      setProfileUser(prev.profileUser || null);
      try {
        window.history.back();
      } catch {
        // ignore
      }
    } else {
      setView('home');
      setProfileUser(null);
    }
  }

  function openUserProfile(u) {
    navigateTo('profile', u);
  }

  function openMessagesWith(u) {
    setSelectedPeer(u);
    setUnreadBySender((prev) => {
      const next = { ...prev };
      delete next[u.identifier];
      return next;
    });
    setCallError('');
    navigateTo('messages');
  }

  return (
    <div className="ig-app-wrap">
      <header className="ig-topbar">
        <button type="button" className="ig-brand" onClick={() => navigateTo('home')}>
          <span className="ig-brand-mark">D2</span>
          <strong>Date2</strong>
        </button>

        <input
          type="search"
          className="ig-top-search"
          placeholder="Search people…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <nav className="ig-top-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={`ig-nav-btn ${view === 'home' ? 'active' : ''}`}
            onClick={() => navigateTo('home')}
            title="Home"
          >
            <HomeNavIcon />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={`ig-nav-btn ${view === 'messages' ? 'active' : ''}`}
            onClick={() => navigateTo('messages')}
            title="Messages"
          >
            <ChatNavIcon />
            <span>Messages</span>
            {totalUnread > 0 && <span className="ig-nav-badge">{totalUnread}</span>}
          </button>
          <button
            type="button"
            className={`ig-nav-btn ${view === 'profile' && !profileUser ? 'active' : ''}`}
            onClick={() => navigateTo('profile', null)}
            title="Profile"
          >
            <UserNavIcon />
            <span>Profile</span>
          </button>
          <button
            type="button"
            className="modern-signout-btn"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogoutNavIcon />
          </button>
        </nav>
      </header>

      {incomingCall && !activeCall && (
        <div className="incoming-call-overlay" role="dialog" aria-modal="true" aria-label="Incoming call">
          <div className="incoming-call-modal">
            <div
              className="chat-avatar profile-hero ringing"
              style={{ background: avatarBg(incomingCall.peer_name || incomingCall.peer_identifier), color: '#fff' }}
              aria-hidden="true"
            >
              {(incomingCall.peer_name || incomingCall.peer_identifier || '?')[0].toUpperCase()}
            </div>
            <span className="incoming-call-type">
              Incoming {incomingCall.call_type === 'video' ? 'Video' : 'Audio'} Call
            </span>
            <h3>{incomingCall.peer_name || incomingCall.peer_identifier}</h3>
            <p className="incoming-call-id">{incomingCall.peer_identifier}</p>
            <div className="incoming-call-actions">
              <button type="button" className="call-btn reject big" disabled={busyCall} onClick={handleReject}>
                Decline
              </button>
              <button type="button" className="call-btn accept big" disabled={busyCall} onClick={handleAccept}>
                Accept
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'home' && (
        <main className="ig-home-main">
          {incomingRequests.length > 0 && (
            <section className="ig-requests-panel">
              <div className="ig-section-head">
                <h2>Friend Requests</h2>
                <span className="chat-count-pill req">{incomingRequests.length}</span>
              </div>
              <div className="ig-requests-grid">
                {incomingRequests.map((req) => (
                  <div key={req.id} className="ig-req-card">
                    <div
                      className="chat-avatar"
                      style={{ background: avatarBg(req.requester_name || req.requester_id), color: '#fff' }}
                    >
                      {(req.requester_name || req.requester_id || '?')[0].toUpperCase()}
                    </div>
                    <div className="ig-req-meta">
                      <strong>{req.requester_name}</strong>
                      <span>{req.requester_id}</span>
                    </div>
                    <div className="ig-req-btns">
                      <button
                        type="button"
                        className="friend-btn accept"
                        disabled={busyFriendId === String(req.id)}
                        onClick={() => handleAcceptFriend(req.id, req.requester_id)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="friend-btn reject"
                        disabled={busyFriendId === String(req.id)}
                        onClick={() => handleRejectFriend(req.id)}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="ig-people-panel">
            <div className="ig-section-head">
              <div>
                <h2>People on Date2</h2>
                <p>Add friends first — Message &amp; Call unlock once they accept.</p>
              </div>
              <form
                className="friend-lookup-form ig-inline-add"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const target = friendLookup.trim();
                  if (!target) return;
                  await handleAddFriend(target);
                  setFriendLookup('');
                }}
              >
                <input
                  type="text"
                  className="friend-lookup-input"
                  placeholder="Add by email or phone…"
                  value={friendLookup}
                  onChange={(e) => setFriendLookup(e.target.value)}
                />
                <button
                  type="submit"
                  className="friend-btn add"
                  disabled={!friendLookup.trim() || Boolean(busyFriendId)}
                >
                  Add
                </button>
              </form>
            </div>

            {allPeople.length === 0 ? (
              <div className="ig-empty-card">
                <p>No other users registered yet. Share your forwarded URL with a friend so they can sign up!</p>
              </div>
            ) : (
              <div className="ig-user-grid">
                {allPeople.map((u) => {
                  const isFriend = u.friendship_status === 'accepted';
                  return (
                    <article key={u.identifier} className="ig-user-card">
                      <button
                        type="button"
                        className="ig-user-card-head"
                        onClick={() => openUserProfile(u)}
                      >
                        <div
                          className={`chat-avatar large-card ${u.online ? 'online' : 'offline'}`}
                          style={{ background: avatarBg(u.name || u.identifier), color: '#fff' }}
                        >
                          {(u.name || u.identifier || '?')[0].toUpperCase()}
                        </div>
                        <strong>{u.name || u.identifier}</strong>
                        <span className="ig-user-id">{u.identifier}</span>
                        <span className={`ig-presence ${u.online ? 'on' : 'off'}`}>
                          {u.online ? 'Online' : 'Offline'}
                        </span>
                      </button>

                      <div className="ig-user-actions">
                        {isFriend ? (
                          <>
                            <button
                              type="button"
                              className="friend-btn add ig-msg-btn"
                              onClick={() => openMessagesWith(u)}
                            >
                              Message
                            </button>
                            <button
                              type="button"
                              className="icon-call-btn audio"
                              disabled={busyCall || Boolean(activeCall)}
                              onClick={() => startCall('audio', u)}
                              title="Audio Call"
                            >
                              <PhoneCallIcon />
                            </button>
                            <button
                              type="button"
                              className="icon-call-btn video"
                              disabled={busyCall || Boolean(activeCall)}
                              onClick={() => startCall('video', u)}
                              title="Video Call"
                            >
                              <VideoCallIcon />
                            </button>
                          </>
                        ) : u.friendship_status === 'outgoing_pending' ? (
                          <span className="friend-status-pill">Requested</span>
                        ) : u.friendship_status === 'incoming_pending' ? (
                          <>
                            <button
                              type="button"
                              className="friend-btn accept"
                              disabled={busyFriendId === String(u.request_id)}
                              onClick={() => handleAcceptFriend(u.request_id, u.identifier)}
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              className="friend-btn reject"
                              disabled={busyFriendId === String(u.request_id)}
                              onClick={() => handleRejectFriend(u.request_id)}
                            >
                              Decline
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="friend-btn add"
                            disabled={busyFriendId === u.identifier}
                            onClick={() => handleAddFriend(u.identifier)}
                          >
                            {busyFriendId === u.identifier ? 'Sending…' : 'Add Friend'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}

      {view === 'profile' && (() => {
        const liveMatch = activeProfile.isSelf
          ? activeProfile
          : allPeople.find((p) => p.identifier === activeProfile.identifier) || activeProfile;
        const isFriend = !liveMatch.isSelf && liveMatch.friendship_status === 'accepted';
        return (
          <main className="ig-profile-main">
            <button type="button" className="ig-back-btn" onClick={goBack}>
              ← Back
            </button>
            <div className="ig-profile-card">
              <div
                className={`chat-avatar profile-hero ${liveMatch.online ? 'online' : 'offline'}`}
                style={{ background: avatarBg(liveMatch.name || liveMatch.identifier), color: '#fff' }}
              >
                {(liveMatch.name || liveMatch.identifier || '?')[0].toUpperCase()}
              </div>
              <div className="ig-profile-info">
                <div className="ig-profile-title-row">
                  <h2>{liveMatch.name || liveMatch.identifier}</h2>
                  <span className={`ig-presence ${liveMatch.online ? 'on' : 'off'}`}>
                    {liveMatch.online ? 'Online' : 'Offline'}
                  </span>
                </div>
                <p className="ig-profile-ident">{liveMatch.identifier}</p>
                <p className="ig-profile-status">
                  {liveMatch.isSelf
                    ? 'Your Date2 Profile · End-to-end encrypted identity'
                    : isFriend
                      ? 'Connected Friend · End-to-end encrypted chat & calls enabled'
                      : liveMatch.friendship_status === 'outgoing_pending'
                        ? 'Friend Request Sent · Waiting for acceptance'
                        : liveMatch.friendship_status === 'incoming_pending'
                          ? 'Sent you a friend request'
                          : 'Not connected · Add as friend to message or call'}
                </p>

                <div className="ig-profile-actions">
                  {liveMatch.isSelf ? (
                    <>
                      <button type="button" className="friend-btn add large" onClick={() => setView('messages')}>
                        Open Messages
                      </button>
                      {notifPerm === 'default' && (
                        <button
                          type="button"
                          className="notif-enable-btn"
                          onClick={() => {
                            if (typeof Notification !== 'undefined') {
                              Notification.requestPermission().then((p) => setNotifPerm(p));
                            }
                          }}
                        >
                          Enable browser alerts
                        </button>
                      )}
                    </>
                  ) : isFriend ? (
                    <>
                      <button
                        type="button"
                        className="friend-btn add large"
                        onClick={() => openMessagesWith(liveMatch)}
                      >
                        Message
                      </button>
                      <button
                        type="button"
                        className="icon-call-btn audio"
                        disabled={busyCall || Boolean(activeCall)}
                        onClick={() => startCall('audio', liveMatch)}
                      >
                        <PhoneCallIcon />
                        <span>Call</span>
                      </button>
                      <button
                        type="button"
                        className="icon-call-btn video"
                        disabled={busyCall || Boolean(activeCall)}
                        onClick={() => startCall('video', liveMatch)}
                      >
                        <VideoCallIcon />
                        <span>Video</span>
                      </button>
                    </>
                  ) : liveMatch.friendship_status === 'outgoing_pending' ? (
                    <span className="friend-status-pill large">Requested</span>
                  ) : liveMatch.friendship_status === 'incoming_pending' ? (
                    <>
                      <button
                        type="button"
                        className="friend-btn accept large"
                        disabled={busyFriendId === String(liveMatch.request_id)}
                        onClick={() => handleAcceptFriend(liveMatch.request_id, liveMatch.identifier)}
                      >
                        Accept Friend Request
                      </button>
                      <button
                        type="button"
                        className="friend-btn reject large"
                        disabled={busyFriendId === String(liveMatch.request_id)}
                        onClick={() => handleRejectFriend(liveMatch.request_id)}
                      >
                        Decline
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="friend-btn add large"
                      disabled={busyFriendId === liveMatch.identifier}
                      onClick={() => handleAddFriend(liveMatch.identifier)}
                    >
                      {busyFriendId === liveMatch.identifier ? 'Sending…' : 'Add Friend'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </main>
        );
      })()}

      {view === 'messages' && (
        <div className="chat-shell modern-light">
      {/* Left Contacts Drawer */}
      <aside className="chat-sidebar">
        <div className="chat-me-bar">
          <div className="chat-me-left">
            <div
              className="chat-avatar me"
              style={{ background: avatarBg(currentUser.name || currentUser.identifier), color: '#fff' }}
              aria-hidden="true"
            >
              {(currentUser.name || currentUser.identifier || '?')[0].toUpperCase()}
            </div>
            <div className="chat-me-info">
              <strong>Messages</strong>
              <span>{currentUser.name || currentUser.identifier}</span>
            </div>
          </div>
          <button
            type="button"
            className="modern-signout-btn"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogoutNavIcon />
          </button>
        </div>

        <div className="chat-search-wrap">
          <input
            type="search"
            className="chat-search"
            placeholder="Search people…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="chat-section-label">
            <span>Friends</span>
            <span className="chat-count-pill">{filteredContacts.length}</span>
          </div>
        </div>

        <div className="chat-contact-list" role="list">
          {incomingRequests.length > 0 && (
            <div className="friend-req-box">
              <div className="chat-section-label friend-req-label">
                <span>Friend Requests</span>
                <span className="chat-count-pill req">{incomingRequests.length}</span>
              </div>
              {incomingRequests.map((req) => (
                <div key={req.id} className="friend-req-card">
                  <div
                    className="chat-avatar"
                    style={{ background: avatarBg(req.requester_name || req.requester_id), color: '#fff' }}
                    aria-hidden="true"
                  >
                    {(req.requester_name || req.requester_id || '?')[0].toUpperCase()}
                  </div>
                  <div className="chat-contact-meta">
                    <strong>{req.requester_name}</strong>
                    <span>{req.requester_id}</span>
                    <div className="friend-req-actions">
                      <button
                        type="button"
                        className="friend-btn accept"
                        disabled={busyFriendId === String(req.id)}
                        onClick={() => handleAcceptFriend(req.id, req.requester_id)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="friend-btn reject"
                        disabled={busyFriendId === String(req.id)}
                        onClick={() => handleRejectFriend(req.id)}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {filteredContacts.length === 0 ? (
            <p className="chat-empty-note">No friends yet. Add someone below to start chatting & calling.</p>
          ) : (
            filteredContacts.map((c) => {
              const isSelected = selectedPeer?.identifier === c.identifier;
              return (
                <button
                  key={c.identifier}
                  type="button"
                  className={`chat-contact-item ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedPeer(c);
                    setUnreadBySender((prev) => {
                      const next = { ...prev };
                      delete next[c.identifier];
                      return next;
                    });
                    setCallError('');
                  }}
                >
                  <div
                    className={`chat-avatar ${c.online ? 'online' : 'offline'}`}
                    style={{ background: avatarBg(c.name || c.identifier), color: '#fff' }}
                    aria-hidden="true"
                  >
                    {(c.name || c.identifier || '?')[0].toUpperCase()}
                  </div>
                  <div className="chat-contact-meta">
                    <strong>{c.name || c.identifier}</strong>
                    <span>{c.identifier}</span>
                  </div>
                  {unreadBySender[c.identifier] > 0 && (
                    <span className="unread-pill">{unreadBySender[c.identifier]}</span>
                  )}
                </button>
              );
            })
          )}

          <div className="discover-box">
            <div className="chat-section-label">
              <span>People · Add Friend</span>
              <span className="chat-count-pill">{filteredDiscover.length}</span>
            </div>
            <form
              className="friend-lookup-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const target = friendLookup.trim();
                if (!target) return;
                await handleAddFriend(target);
                setFriendLookup('');
              }}
            >
              <input
                type="text"
                className="friend-lookup-input"
                placeholder="Add by email or phone…"
                value={friendLookup}
                onChange={(e) => setFriendLookup(e.target.value)}
              />
              <button
                type="submit"
                className="friend-btn add"
                disabled={!friendLookup.trim() || Boolean(busyFriendId)}
              >
                Add
              </button>
            </form>
            {filteredDiscover.map((u) => {
                const isSelected = selectedPeer?.identifier === u.identifier;
                return (
                  <div
                    key={u.identifier}
                    className={`discover-item ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedPeer(u);
                      setCallError('');
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setSelectedPeer(u);
                    }}
                  >
                    <div
                      className="chat-avatar"
                      style={{ background: avatarBg(u.name || u.identifier), color: '#fff' }}
                      aria-hidden="true"
                    >
                      {(u.name || u.identifier || '?')[0].toUpperCase()}
                    </div>
                    <div className="chat-contact-meta">
                      <strong>{u.name || u.identifier}</strong>
                      <span>{u.identifier}</span>
                    </div>
                    {u.friendship_status === 'outgoing_pending' ? (
                      <span className="friend-status-pill">Requested</span>
                    ) : u.friendship_status === 'incoming_pending' ? (
                      <button
                        type="button"
                        className="friend-btn accept"
                        disabled={busyFriendId === String(u.request_id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAcceptFriend(u.request_id, u.identifier);
                        }}
                      >
                        Accept
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="friend-btn add"
                        disabled={busyFriendId === u.identifier}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAddFriend(u.identifier);
                        }}
                      >
                        Add
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </aside>

      {/* Right Main Chat & Call Workspace */}
      <section className="chat-main" aria-live="polite">
        {selectedPeer ? (
          <>
            <header className="chat-header">
              <div className="chat-peer-head" onClick={() => openUserProfile(selectedPeer)} style={{ cursor: 'pointer' }}>
                <div
                  className={`chat-avatar ${selectedPeer.online ? 'online' : 'offline'}`}
                  style={{ background: avatarBg(selectedPeer.name || selectedPeer.identifier), color: '#fff' }}
                  aria-hidden="true"
                >
                  {(selectedPeer.name || selectedPeer.identifier || '?')[0].toUpperCase()}
                </div>
                <div>
                  <strong>{selectedPeer.name || selectedPeer.identifier}</strong>
                  <span className="chat-peer-sub">
                    <LockSmallIcon />
                    <span>
                      {selectedPeer.online ? 'Online' : 'Offline'} · {livekitReady ? 'End-to-end encrypted' : 'Configure LiveKit in .env'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="chat-header-actions">
                {notifPerm === 'default' && (
                  <button
                    type="button"
                    className="notif-enable-btn"
                    onClick={() => {
                      if (typeof Notification !== 'undefined') {
                        Notification.requestPermission().then((p) => setNotifPerm(p));
                      }
                    }}
                  >
                    Enable alerts
                  </button>
                )}
                <button
                  type="button"
                  className="icon-call-btn audio"
                  disabled={!isSelectedFriend || busyCall || Boolean(activeCall)}
                  onClick={() => startCall('audio')}
                  title={isSelectedFriend ? 'Start Audio Call' : 'Add as friend first to call'}
                  aria-label="Start Audio Call"
                >
                  <PhoneCallIcon />
                  <span>Call</span>
                </button>
                <button
                  type="button"
                  className="icon-call-btn video"
                  disabled={!isSelectedFriend || busyCall || Boolean(activeCall)}
                  onClick={() => startCall('video')}
                  title={isSelectedFriend ? 'Start Video Call' : 'Add as friend first to video call'}
                  aria-label="Start Video Call"
                >
                  <VideoCallIcon />
                  <span>Video</span>
                </button>
              </div>
            </header>

            {activeCall && (
              <div className="active-call-drawer">
                <div className="call-active-head">
                  <div>
                    <strong>{activeCall.peerName}</strong>
                    <span className="call-status-meta">
                      {connStatus || 'Connecting…'}
                      {connStatus === 'Connected' ? ` · ${formatDuration(duration)}` : ''}
                    </span>
                  </div>
                  {e2eeActive && <span className="e2ee-pill">E2EE</span>}
                </div>

                <div className={`call-stage ${activeCall.callType}`}>
                  <audio ref={remoteAudioRef} autoPlay />
                  {activeCall.callType === 'video' ? (
                    <>
                      <video ref={remoteVideoRef} className="remote-video" autoPlay playsInline />
                      <video ref={localVideoRef} className="local-video" autoPlay playsInline muted />
                    </>
                  ) : (
                    <div className="audio-stage">
                      <div className="call-avatar large" aria-hidden="true">
                        {(activeCall.peerName || '?')[0].toUpperCase()}
                      </div>
                      <div className="audio-waves" aria-hidden="true">
                        <span /><span /><span /><span /><span />
                      </div>
                      <span>Encrypted audio call</span>
                    </div>
                  )}
                </div>

                <div className="call-controls">
                  {audioBlocked && (
                    <button
                      type="button"
                      className="friend-btn accept"
                      onClick={() => {
                        roomRef.current?.startAudio().then(() => setAudioBlocked(false)).catch(() => {});
                        remoteAudioRef.current?.play?.().catch(() => {});
                      }}
                    >
                      Enable Speaker
                    </button>
                  )}
                  <button
                    type="button"
                    className={`ctrl-btn ${micMuted ? 'off' : ''}`}
                    onClick={toggleMic}
                    aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                  >
                    <MicIcon muted={micMuted} />
                  </button>
                  {activeCall.callType === 'video' && (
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
            )}

            {callError && (
              <div className="alert bad chat-alert" role="alert">
                <span>{callError}</span>
              </div>
            )}

            {!isSelectedFriend ? (
              <div className="chat-thread-empty">
                <div
                  className="chat-avatar empty-hero"
                  style={{ background: avatarBg(selectedPeer.name || selectedPeer.identifier), color: '#fff' }}
                  aria-hidden="true"
                >
                  {(selectedPeer.name || selectedPeer.identifier || '?')[0].toUpperCase()}
                </div>
                <h3>{selectedPeer.name || selectedPeer.identifier}</h3>
                <p>
                  {selectedPeer.friendship_status === 'outgoing_pending'
                    ? 'Friend request sent. Once accepted, you can chat and start end-to-end encrypted audio & video calls.'
                    : selectedPeer.friendship_status === 'incoming_pending'
                      ? `${selectedPeer.name || selectedPeer.identifier} sent you a friend request. Accept it to unlock end-to-end chat and calls.`
                      : 'Add as a friend first. Once the request is accepted, you can chat and make end-to-end encrypted calls.'}
                </p>
                {selectedPeer.friendship_status === 'outgoing_pending' ? (
                  <span className="friend-status-pill large">Friend Request Sent</span>
                ) : selectedPeer.friendship_status === 'incoming_pending' ? (
                  <div className="friend-req-actions large">
                    <button
                      type="button"
                      className="friend-btn accept large"
                      disabled={busyFriendId === String(selectedPeer.request_id)}
                      onClick={() => handleAcceptFriend(selectedPeer.request_id, selectedPeer.identifier)}
                    >
                      Accept Friend Request
                    </button>
                    <button
                      type="button"
                      className="friend-btn reject large"
                      disabled={busyFriendId === String(selectedPeer.request_id)}
                      onClick={() => handleRejectFriend(selectedPeer.request_id)}
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="friend-btn add large"
                    disabled={busyFriendId === selectedPeer.identifier}
                    onClick={() => handleAddFriend(selectedPeer.identifier)}
                  >
                    {busyFriendId === selectedPeer.identifier ? 'Sending…' : 'Add Friend'}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="chat-thread">
                  <div className="chat-e2ee-notice">
                    <LockSmallIcon />
                    <span>Verified Date2 session · Encrypted LiveKit calls</span>
                  </div>
                  {messages.length === 0 ? (
                    <div className="chat-thread-empty">
                      <div
                        className="chat-avatar empty-hero"
                        style={{ background: avatarBg(selectedPeer.name || selectedPeer.identifier), color: '#fff' }}
                        aria-hidden="true"
                      >
                        {(selectedPeer.name || selectedPeer.identifier || '?')[0].toUpperCase()}
                      </div>
                      <h3>{selectedPeer.name || selectedPeer.identifier}</h3>
                      <p>Start a conversation or launch an encrypted audio or video call.</p>
                      <div className="quick-reply-row">
                        {QUICK_REPLIES.map((qr) => (
                          <button
                            key={qr}
                            type="button"
                            className="quick-reply-chip"
                            disabled={sendingMsg}
                            onClick={() => sendQuickText(qr)}
                          >
                            {qr}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((m) => {
                      const isMine = m.sender_id === currentUser.identifier;
                      return (
                        <div key={m.id} className={`chat-bubble-row ${isMine ? 'mine' : 'theirs'}`}>
                          {!isMine && (
                            <div
                              className="chat-msg-avatar"
                              style={{ background: avatarBg(selectedPeer.name || selectedPeer.identifier) }}
                              aria-hidden="true"
                            >
                              {(selectedPeer.name || selectedPeer.identifier || '?')[0].toUpperCase()}
                            </div>
                          )}
                          <div className={`chat-bubble ${isMine ? 'mine' : 'theirs'}`}>
                            <p>{m.body}</p>
                            <span className="chat-time">
                              {formatTime(m.created_at)}
                              {isMine && ' · ✓✓'}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={threadEndRef} />
                </div>

                {showEmojis && (
                  <div className="emoji-bar" role="toolbar" aria-label="Quick emojis">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        className="emoji-btn"
                        onClick={() => setDraft((d) => `${d}${em}`)}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                <form className="chat-composer" onSubmit={handleSendMessage}>
                  <button
                    type="button"
                    className={`emoji-toggle-btn ${showEmojis ? 'active' : ''}`}
                    onClick={() => setShowEmojis((v) => !v)}
                    aria-label="Toggle emoji picker"
                    title="Insert emoji"
                  >
                    😊
                  </button>
                  <input
                    type="text"
                    className="chat-composer-input"
                    placeholder={`Message ${selectedPeer.name || selectedPeer.identifier}…`}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <button type="submit" className="chat-send-btn" disabled={sendingMsg || !draft.trim()} aria-label="Send message">
                    <SendIcon />
                  </button>
                </form>
              </>
            )}
          </>
        ) : (
          <div className="chat-thread-empty">
            <p>Select a user from the left to chat or start an audio/video call.</p>
          </div>
        )}
      </section>
    </div>
      )}

      {toast && (
        <div className="msg-toast" role="status">
          <div className="msg-toast-body">
            <strong>{toast.senderName}</strong>
            <span>{toast.body}</span>
          </div>
          <button
            type="button"
            className="msg-toast-btn"
            onClick={() => {
              if (toast.requestId) {
                handleAcceptFriend(toast.requestId, toast.senderId);
              } else {
                const found = contacts.find((c) => c.identifier === toast.senderId);
                if (found) setSelectedPeer(found);
                setUnreadBySender((prev) => {
                  const next = { ...prev };
                  delete next[toast.senderId];
                  return next;
                });
                setView('messages');
              }
              setToast(null);
            }}
          >
            {toast.requestId ? 'Accept' : 'Open'}
          </button>
        </div>
      )}
    </div>
  );
}

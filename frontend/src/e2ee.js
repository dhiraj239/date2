/**
 * WebCrypto ECDH P-256 + AES-GCM key exchange for LiveKit ExternalE2EEKeyProvider.
 * Private keys are generated in-browser with extractable=false and never leave the device.
 */
import { ExternalE2EEKeyProvider } from 'livekit-client';

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function generateDeviceKeyPair() {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey'],
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { privateKey: kp.privateKey, publicJwk };
}

export function generateRandomCallKeyBytes() {
  return crypto.getRandomValues(new Uint8Array(32));
}

async function deriveSharedAesKey(myPrivateKey, peerPublicJwk) {
  const peerPub = await crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function wrapCallKeyForPeer(callKeyBytes, myPrivateKey, peerPublicJwk) {
  const aesKey = await deriveSharedAesKey(myPrivateKey, peerPublicJwk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, callKeyBytes),
  );
  const combined = new Uint8Array(iv.length + ct.length);
  combined.set(iv, 0);
  combined.set(ct, iv.length);
  return toBase64(combined);
}

export async function unwrapCallKeyFromPeer(ciphertextB64, myPrivateKey, peerPublicJwk) {
  const combined = fromBase64(ciphertextB64);
  const iv = combined.slice(0, 12);
  const ct = combined.slice(12);
  const aesKey = await deriveSharedAesKey(myPrivateKey, peerPublicJwk);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  return new Uint8Array(plain);
}

export async function createLiveKitE2EE(callKeyBytes) {
  const keyProvider = new ExternalE2EEKeyProvider();
  await keyProvider.setKey(callKeyBytes);
  return {
    keyProvider,
    worker: new Worker(new URL('livekit-client/e2ee-worker', import.meta.url), { type: 'module' }),
  };
}

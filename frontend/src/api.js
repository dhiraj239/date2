async function parse(res) {
  const text = await res.text();
  let body = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = {};
    }
  }
  if (!res.ok) {
    if (typeof body.message === 'string' && body.message) {
      throw new Error(body.message);
    }
    if (typeof body.detail === 'string' && body.detail) {
      throw new Error(body.detail);
    }
    if (Array.isArray(body.detail) && body.detail.length) {
      const msg = body.detail.map((item) => item?.msg).filter(Boolean).join(' ');
      if (msg) throw new Error(msg);
    }
    if (res.status === 500 && text.trim() === 'Internal Server Error') {
      throw new Error(
        'Backend encountered an internal server error (HTTP 500). Check the uvicorn terminal output.',
      );
    }
    if (res.status >= 500) {
      throw new Error(
        `Unable to reach the backend service (HTTP ${res.status}). Ensure the backend server is running on port 8000.`,
      );
    }
    throw new Error('Something went wrong. Try again.');
  }
  return body;
}

function request(url, options) {
  return fetch(url, options)
    .catch(() => {
      throw new Error('Network error. Check that the dev server and backend are running.');
    })
    .then(parse);
}

export const accountExists = (identifier) =>
  request(`/api/account?identifier=${encodeURIComponent(identifier)}`);

export const sendEmailOtp = (kind, { email, name = '' }) =>
  request(
    kind === 'register'
      ? '/api/signup/send-otp'
      : kind === 'reset'
      ? '/api/password/forgot/send-otp'
      : '/api/login/send-otp',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name }),
    },
  );

export const verifyEmailOtp = (kind, { otpToken, email, code }) =>
  request(
    kind === 'register'
      ? '/api/signup/verify-otp'
      : kind === 'reset'
      ? '/api/password/forgot/verify-otp'
      : '/api/login/verify-otp',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otp_token: otpToken, email, code }),
    },
  );

export const resetPassword = ({ otpToken, email, newPassword, confirmPassword }) =>
  request('/api/password/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      otp_token: otpToken,
      email,
      new_password: newPassword,
      confirm_password: confirmPassword,
    }),
  });

export const getChallenge = () => request('/api/challenge', { method: 'POST' });

export const getOAuthProviders = () => request('/api/oauth/providers');

export const getOAuthTicket = (ticket) =>
  request(`/api/oauth/ticket?ticket=${encodeURIComponent(ticket)}`);

export function verifyDocument({ country, docType, file }) {
  const form = new FormData();
  form.append('country', country);
  form.append('doc_type', docType);
  form.append('document', file);
  return request('/api/signup/verify-document', { method: 'POST', body: form });
}

export function probeChallengeStep({ token, stepIndex, frames }) {
  const form = new FormData();
  form.append('token', token);
  form.append('step_index', String(stepIndex));
  frames.forEach((blob, i) => form.append('frames', blob, `probe-${i}.jpg`));
  return request('/api/challenge/probe', { method: 'POST', body: form });
}

export function submitFace(
  kind,
  { identifier, name, password, confirmPassword, otpToken, oauthTicket, docToken, token, segments, frames },
) {
  const form = new FormData();
  form.append('identifier', identifier);
  if (otpToken) {
    form.append('otp_token', otpToken);
  }
  if (oauthTicket) {
    form.append('oauth_ticket', oauthTicket);
  }
  if (docToken) {
    form.append('doc_token', docToken);
  }
  if (kind === 'register') {
    form.append('name', name ?? '');
    form.append('password', password ?? '');
    form.append('confirm_password', confirmPassword ?? '');
  }
  form.append('token', token);
  form.append('segments', JSON.stringify(segments));
  frames.forEach((blob, i) => form.append('frames', blob, `frame-${i}.jpg`));
  const path = kind === 'register' ? '/api/register' : '/api/login';
  return request(path, { method: 'POST', body: form });
}

function authHeaders(session) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session}`,
  };
}

export const getCallConfig = () => request('/api/calls/config');

export const getCallContacts = (session) =>
  request('/api/calls/contacts', { headers: { Authorization: `Bearer ${session}` } });

export const registerDeviceKey = (session, publicKeyJwk) =>
  request('/api/calls/device-key', {
    method: 'POST',
    headers: authHeaders(session),
    body: JSON.stringify({ public_key_jwk: publicKeyJwk }),
  });

export const getDeviceKey = (session, identifier) =>
  request(`/api/calls/device-key/${encodeURIComponent(identifier)}`, {
    headers: { Authorization: `Bearer ${session}` },
  });

export const initiateCall = (session, { calleeIdentifier, callType }) =>
  request('/api/calls/initiate', {
    method: 'POST',
    headers: authHeaders(session),
    body: JSON.stringify({ callee_identifier: calleeIdentifier, call_type: callType }),
  });

export const acceptCall = (session, callId) =>
  request(`/api/calls/${encodeURIComponent(callId)}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session}` },
  });

export const rejectCall = (session, callId) =>
  request(`/api/calls/${encodeURIComponent(callId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session}` },
  });

export const endCall = (session, callId) =>
  request(`/api/calls/${encodeURIComponent(callId)}/end`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session}` },
  });

export const getActiveCalls = (session) =>
  request('/api/calls/active', { headers: { Authorization: `Bearer ${session}` } });

export const postEncryptedKeyPackage = (session, callId, { recipientIdentifier, ciphertextB64, keyVersion = 1 }) =>
  request(`/api/calls/${encodeURIComponent(callId)}/keys`, {
    method: 'POST',
    headers: authHeaders(session),
    body: JSON.stringify({
      recipient_identifier: recipientIdentifier,
      ciphertext_b64: ciphertextB64,
      key_version: keyVersion,
    }),
  });

export const getEncryptedKeyPackages = (session, callId) =>
  request(`/api/calls/${encodeURIComponent(callId)}/keys`, {
    headers: { Authorization: `Bearer ${session}` },
  });

export const getChatMessages = (session, peer) =>
  request(`/api/chat/messages?peer=${encodeURIComponent(peer)}`, {
    headers: { Authorization: `Bearer ${session}` },
  });

export const getChatInbox = (session, afterId = 0) =>
  request(`/api/chat/inbox?after_id=${afterId}`, {
    headers: { Authorization: `Bearer ${session}` },
  });

export const sendChatMessage = (session, { recipientIdentifier, body, isEncrypted = false }) =>
  request('/api/chat/messages', {
    method: 'POST',
    headers: authHeaders(session),
    body: JSON.stringify({
      recipient_identifier: recipientIdentifier,
      body,
      is_encrypted: isEncrypted,
    }),
  });

export const getFriends = (session) =>
  request('/api/friends', { headers: { Authorization: `Bearer ${session}` } });

export const sendFriendRequest = (session, targetIdentifier) =>
  request('/api/friends/request', {
    method: 'POST',
    headers: authHeaders(session),
    body: JSON.stringify({ target_identifier: targetIdentifier }),
  });

export const acceptFriendRequest = (session, requestId) =>
  request(`/api/friends/${encodeURIComponent(requestId)}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session}` },
  });

export const rejectFriendRequest = (session, requestId) =>
  request(`/api/friends/${encodeURIComponent(requestId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session}` },
  });

import { useEffect, useRef, useState } from 'react';
import ChatHome from './ChatHome.jsx';
import FaceCapture from './FaceCapture.jsx';
import {
  accountExists,
  getChallenge,
  getOAuthProviders,
  getOAuthTicket,
  resetPassword,
  sendEmailOtp,
  submitFace,
  verifyDocument,
  verifyEmailOtp,
} from './api.js';

const BrandMark = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" strokeLinecap="round" />
    <circle cx="9.5" cy="10" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="10" r="1" fill="currentColor" stroke="none" />
    <path d="M9.5 14.5c.8.9 1.7 1.3 2.5 1.3s1.7-.4 2.5-1.3" strokeLinecap="round" />
  </svg>
);

const UserIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 19.5c.8-3.2 3.4-4.8 7-4.8s6.2 1.6 7 4.8" strokeLinecap="round" />
  </svg>
);

const MailIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="m4 7 8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const PhoneIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18.5h2" strokeLinecap="round" />
  </svg>
);

const LockIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" strokeLinecap="round" />
  </svg>
);

const EyeOpenIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

const EyeClosedIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <path d="M17.9 17.9A10.7 10.7 0 0 1 12 19.5c-6.2 0-10-7.5-10-7.5a18.5 18.5 0 0 1 4.9-5.7M9.9 4.7A9.6 9.6 0 0 1 12 4.5c6.2 0 10 7.5 10 7.5a18.3 18.3 0 0 1-2.5 3.6M3 3l18 18" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ArrowRightIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const AlertIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" />
    <path d="M12 7.5v5.5M12 16.2h.01" strokeLinecap="round" />
  </svg>
);

const CheckIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
    <path d="M5 12.5 9.5 17 19 7.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ShieldIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M12 3 4.5 6.2v5.4c0 4.6 3.2 8.7 7.5 9.9 4.3-1.2 7.5-5.3 7.5-9.9V6.2L12 3z" strokeLinejoin="round" />
    <path d="m9.2 12.2 1.9 1.9 3.8-4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ScanIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" strokeLinecap="round" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const UserLockIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5.5 19.5c.8-3.1 3.3-4.8 6.5-4.8s5.7 1.7 6.5 4.8" strokeLinecap="round" />
  </svg>
);

const GoogleIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.7-2.4 3.5v2.9h3.9c2.3-2.1 3.5-5.2 3.5-8.5z" />
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.9-2.9c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.9-2.1-6.9-5H1.1v3C3.1 21.3 7.2 24 12 24z" />
    <path fill="#FBBC05" d="M5.1 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3v-3H1.1C.4 8.3 0 10.1 0 12s.4 3.7 1.1 5.3l4-3z" />
    <path fill="#EA4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.2 0 3.1 2.7 1.1 6.7l4 3c1-2.9 3.7-5 6.9-5z" />
  </svg>
);

const AppleIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M16.4 12.6c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.6 0-1.6-.8-2.7-.7-1.4 0-2.7.8-3.4 2.1-1.5 2.5-.4 6.3 1 8.3.7 1 1.5 2.1 2.6 2 1 0 1.4-.7 2.7-.7 1.2 0 1.6.7 2.7.7 1.1 0 1.8-1 2.5-2 .8-1.1 1.1-2.2 1.1-2.3-.1 0-2.2-.8-2.2-3.3zM14.3 6.3c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z" />
  </svg>
);

const FacebookIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
    <path d="M24 12.1C24 5.4 18.6 0 12 0S0 5.4 0 12.1C0 18.1 4.4 23.1 10.1 24v-8.4H7.1v-3.5h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9v2.3h3.3l-.5 3.5h-2.8V24C19.6 23.1 24 18.1 24 12.1z" />
  </svg>
);

const EMPTY_OTP = ['', '', '', '', '', ''];

const COUNTRY_DOC_MAP = [
  { code: 'IN', label: 'India', docs: ['Aadhaar Card', 'PAN Card', 'Passport', 'Driving Licence', 'Voter ID'] },
  { code: 'US', label: 'United States', docs: ['Passport', "Driver's License", 'State ID Card'] },
  { code: 'GB', label: 'United Kingdom', docs: ['Passport', 'Driving Licence', 'Biometric Residence Permit'] },
  { code: 'CA', label: 'Canada', docs: ['Passport', "Driver's Licence", 'Provincial ID Card'] },
  { code: 'AU', label: 'Australia', docs: ['Passport', "Driver's Licence", 'Photo ID Card'] },
  { code: 'EU', label: 'European Union', docs: ['National ID Card', 'Passport', 'Residence Permit'] },
  { code: 'OTHER', label: 'Other Country', docs: ['Passport', 'National ID Card', "Driver's License"] },
];

function getPasswordStrength(pw) {
  const checks = {
    uppercase: /[A-Z]/.test(pw),
    number: /\d/.test(pw),
    length: pw.length >= 8,
  };
  const metCount = Object.values(checks).filter(Boolean).length;
  if (!pw) return { score: 0, level: '', label: '', checks };
  if (metCount <= 1) {
    return { score: 1, level: 'weak', label: 'Weak password. Must contain;', checks };
  }
  if (metCount === 2) {
    return { score: 2, level: 'fair', label: 'Fair password. Must contain;', checks };
  }
  return { score: 3, level: 'strong', label: 'Strong password.', checks };
}

function PasswordStrengthMeter({ password }) {
  if (!password) return null;
  const { score, level, label, checks } = getPasswordStrength(password);
  const rules = [
    { key: 'uppercase', text: 'At least 1 uppercase', met: checks.uppercase },
    { key: 'number', text: 'At least 1 number', met: checks.number },
    { key: 'length', text: 'At least 8 characters', met: checks.length },
  ];
  return (
    <div className="pw-strength" aria-live="polite">
      <div className="pw-seg-track" aria-hidden="true">
        {[1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={`pw-seg-line ${idx <= score ? `active ${level}` : ''}`}
          />
        ))}
      </div>
      <p className="pw-strength-subtitle">{label}</p>
      <ul className="pw-check-list">
        {rules.map((r) => (
          <li key={r.key} className={`pw-check-item ${r.met ? 'met' : ''}`}>
            <span className={`pw-check-dot ${r.met ? 'met' : ''}`} aria-hidden="true">
              {r.met ? '✓' : '✕'}
            </span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState('start'); // start | otp | reset_pw | reset_done | face | checking | failed | done
  const [byPhone, setByPhone] = useState(false);
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [flow, setFlow] = useState('login'); // login | register | reset
  const [otpToken, setOtpToken] = useState('');
  const [devOtpCode, setDevOtpCode] = useState('');
  const [otpDigits, setOtpDigits] = useState(EMPTY_OTP);
  const [resendWait, setResendWait] = useState(0);
  const [challenge, setChallenge] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [suggestFlow, setSuggestFlow] = useState('');
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState('');
  const [signedInName, setSignedInName] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [loginAlertSent, setLoginAlertSent] = useState(false);
  const [loginAlertPreview, setLoginAlertPreview] = useState(false);
  const [oauthProviders, setOauthProviders] = useState({ google: false, apple: false, facebook: false });
  const [oauthTicket, setOauthTicket] = useState('');
  const [docCountry, setDocCountry] = useState('IN');
  const [docType, setDocType] = useState('Aadhaar Card');
  const [docFile, setDocFile] = useState(null);
  const [docPreview, setDocPreview] = useState('');
  const [docToken, setDocToken] = useState('');
  const [docChecking, setDocChecking] = useState(false);
  const [docVerifiedMsg, setDocVerifiedMsg] = useState('');

  const otpRefs = useRef([]);
  const docInputRef = useRef(null);
  const docReqIdRef = useRef(0);

  useEffect(() => {
    getOAuthProviders()
      .then((p) => setOauthProviders(p))
      .catch(() => {});

    const savedSession = sessionStorage.getItem('auraface_session');
    if (savedSession) {
      fetch('/api/me', { headers: { Authorization: `Bearer ${savedSession}` } })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((me) => {
          setSessionToken(savedSession);
          setSignedIn(me.identifier);
          setSignedInName(me.name || '');
          setView('call');
          if (window.location.pathname !== '/call') {
            window.history.replaceState({}, '', '/call');
          }
        })
        .catch(() => {
          sessionStorage.removeItem('auraface_session');
        });
    }

    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('oauth_error');
    const ticketParam = params.get('oauth_ticket');
    if (errParam || ticketParam) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (errParam) {
      setError(errParam);
      return;
    }
    if (ticketParam) {
      setBusy(true);
      getOAuthTicket(ticketParam)
        .then(async (info) => {
          const nextFlow = info.exists ? 'login' : 'register';
          setFlow(nextFlow);
          setByPhone(false);
          setIdentifier(info.email);
          setName(info.name || '');
          setOauthTicket(ticketParam);
          // Temporarily skip document step for demo testing
          // if (nextFlow === 'register') {
          //   setView('document');
          // } else {
          const ch = await getChallenge();
          setChallenge(ch);
          setAttempt((n) => n + 1);
          setView('face');
          // }
        })
        .catch((err) => setError(err.message))
        .finally(() => setBusy(false));
    }
  }, []);

  useEffect(() => {
    if (view !== 'otp' || resendWait <= 0) return;
    const timer = setTimeout(() => setResendWait((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [view, resendWait]);

  useEffect(() => {
    if (view === 'otp') {
      otpRefs.current[0]?.focus();
    }
  }, [view]);

  function switchFlow(nextFlow) {
    if (nextFlow === flow) return;
    setFlow(nextFlow);
    setView('start');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setOtpToken('');
    setOauthTicket('');
    setDocToken('');
    setDocFile(null);
    setDocPreview('');
    setOtpDigits(EMPTY_OTP);
    setResendWait(0);
    setError('');
    setSuggestFlow('');
  }

  function handleSocialAuth(provider) {
    setError('');
    setSuggestFlow('');
    if (!oauthProviders[provider]) {
      const envHint =
        provider === 'google'
          ? 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET'
          : provider === 'facebook'
          ? 'FACEBOOK_CLIENT_ID and FACEBOOK_CLIENT_SECRET'
          : 'APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY';
      const label = provider.charAt(0).toUpperCase() + provider.slice(1);
      setError(`${label} sign-in is not configured yet. Add ${envHint} in backend/.env.`);
      return;
    }
    window.location.href = `/api/oauth/${provider}/start?flow=${encodeURIComponent(flow)}`;
  }

  function switchMethod(usePhone) {
    if (usePhone === byPhone) return;
    setByPhone(usePhone);
    setIdentifier('');
    setError('');
    setSuggestFlow('');
  }

  async function begin(e) {
    e.preventDefault();
    setError('');
    setSuggestFlow('');

    if (flow === 'register') {
      if (name.trim().length < 2) {
        setError('Enter your full name.');
        return;
      }
      if (byPhone) {
        const digits = identifier.replace(/[\s\-()]/g, '');
        if (!/^\+?\d{8,15}$/.test(digits)) {
          setError('Enter a valid phone number with 8 to 15 digits.');
          return;
        }
      } else {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim())) {
          setError('Enter a valid email address.');
          return;
        }
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }

      setBusy(true);
      try {
        const res = await sendEmailOtp('register', {
          email: identifier.trim(),
          name: name.trim(),
        });
        setOtpToken(res.otp_token);
        setDevOtpCode(res.dev_code || '');
        setOtpDigits(EMPTY_OTP);
        setResendWait(res.cooldown ?? 30);
        setView('otp');
      } catch (err) {
        setError(err.message);
        if (err.message.toLowerCase().includes('already exists')) {
          setSuggestFlow('login');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!identifier.trim()) {
      setError(byPhone ? 'Enter your phone number.' : 'Enter your email address.');
      return;
    }

    if (byPhone) {
      const digits = identifier.replace(/[\s\-()]/g, '');
      if (!/^\+?\d{8,15}$/.test(digits)) {
        setError('Enter a valid phone number with 8 to 15 digits.');
        return;
      }
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim())) {
        setError('Enter a valid email address.');
        return;
      }
    }

    setBusy(true);
    try {
      const res = await sendEmailOtp(flow, { email: identifier.trim() });
      setOtpToken(res.otp_token);
      setDevOtpCode(res.dev_code || '');
      setOtpDigits(EMPTY_OTP);
      setResendWait(res.cooldown ?? 30);
      setView('otp');
    } catch (err) {
      setError(err.message);
      if (err.message.toLowerCase().includes('no account found')) {
        setSuggestFlow('register');
      }
    } finally {
      setBusy(false);
    }
  }

  function handleOtpChange(index, raw) {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }
    if (clean.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6 && index + i < 6; i++) {
        next[index + i] = clean[i];
      }
      setOtpDigits(next);
      const focusIdx = Math.min(5, index + clean.length);
      otpRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleOtpKeyDown(index, e) {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (otpDigits[index]) {
        const next = [...otpDigits];
        next[index] = '';
        setOtpDigits(next);
      } else if (index > 0) {
        const next = [...otpDigits];
        next[index - 1] = '';
        setOtpDigits(next);
        otpRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'Delete') {
      e.preventDefault();
      if (otpDigits[index]) {
        const next = [...otpDigits];
        next[index] = '';
        setOtpDigits(next);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleOtpPaste(e) {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = [...EMPTY_OTP];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    otpRefs.current[Math.min(5, pasted.length)]?.focus();
  }

  async function verifyOtpAndContinue(e) {
    e.preventDefault();
    setError('');
    const code = otpDigits.join('');
    if (code.length !== 6) {
      setError(byPhone ? 'Enter the 6-digit verification code sent via SMS.' : 'Enter the 6-digit verification code sent to your email.');
      return;
    }
    setBusy(true);
    try {
      await verifyEmailOtp(flow, {
        otpToken,
        email: identifier.trim(),
        code,
      });
      if (flow === 'reset') {
        setPassword('');
        setConfirmPassword('');
        setShowPassword(false);
        setShowConfirmPassword(false);
        setView('reset_pw');
      // Temporarily skip document step for demo testing
      // } else if (flow === 'register') {
      //   setView('document');
      } else {
        setChallenge(await getChallenge());
        setAttempt((n) => n + 1);
        setView('face');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function clearDocumentSelection() {
    docReqIdRef.current += 1;
    setDocChecking(false);
    setDocFile(null);
    setDocPreview('');
    setDocToken('');
    setDocVerifiedMsg('');
    setError('');
    if (docInputRef.current) {
      docInputRef.current.value = '';
    }
  }

  function handleDocCountryChange(code) {
    docReqIdRef.current += 1;
    setDocChecking(false);
    setDocCountry(code);
    const found = COUNTRY_DOC_MAP.find((c) => c.code === code);
    const nextType = found && found.docs.length ? found.docs[0] : docType;
    setDocType(nextType);
    setDocToken('');
    setDocVerifiedMsg('');
    setError('');
    if (docFile) {
      runDocumentVerification(code, nextType, docFile);
    }
  }

  async function runDocumentVerification(country, type, file) {
    const reqId = ++docReqIdRef.current;
    setDocChecking(true);
    setDocToken('');
    setDocVerifiedMsg('');
    setError('');
    try {
      const res = await verifyDocument({ country, docType: type, file });
      if (reqId !== docReqIdRef.current) return;
      if (!res?.verified || !res?.doc_token) {
        throw new Error(res?.message || 'Document verification failed. Please try again.');
      }
      setDocToken(res.doc_token);
      setDocVerifiedMsg(res.message || 'Document verified successfully.');
    } catch (err) {
      if (reqId !== docReqIdRef.current) return;
      setDocToken('');
      setDocVerifiedMsg('');
      setError(err.message || 'Document verification failed. Please try again.');
    } finally {
      if (reqId === docReqIdRef.current) {
        setDocChecking(false);
      }
    }
  }

  function handleDocFileChange(file) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Unsupported file format. Upload a clear JPG, PNG, or WebP photo.');
      return;
    }
    setError('');
    setDocFile(file);
    const reader = new FileReader();
    reader.onload = () => setDocPreview(String(reader.result || ''));
    reader.readAsDataURL(file);
    runDocumentVerification(docCountry, docType, file);
  }

  async function handleDocumentSubmit(e) {
    e.preventDefault();
    setError('');
    if (!docToken) {
      setError(`Upload and verify a valid ${docType} before continuing.`);
      return;
    }
    setBusy(true);
    try {
      setChallenge(await getChallenge());
      setAttempt((n) => n + 1);
      setView('face');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await resetPassword({
        otpToken,
        email: identifier.trim(),
        newPassword: password,
        confirmPassword,
      });
      setView('reset_done');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function resendOtp() {
    if (resendWait > 0 || busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await sendEmailOtp(flow, {
        email: identifier.trim(),
        name: name.trim(),
      });
      setOtpToken(res.otp_token);
      setOtpDigits(EMPTY_OTP);
      setResendWait(res.cooldown ?? 30);
      otpRefs.current[0]?.focus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function finished(frames, segments) {
    setView('checking');
    try {
      const out = await submitFace(flow, {
        identifier,
        name: name.trim(),
        password,
        confirmPassword,
        otpToken,
        oauthTicket,
        docToken,
        token: challenge.token,
        segments,
        frames,
      });
      setSignedIn(out.identifier);
      setSignedInName(out.name || name.trim());
      setSessionToken(out.session || '');
      if (out.session) {
        sessionStorage.setItem('auraface_session', out.session);
      }
      setLoginAlertSent(Boolean(out.login_alert_sent));
      setLoginAlertPreview(Boolean(out.login_alert_preview));
      window.history.pushState({}, '', '/call');
      setView('call');
    } catch (err) {
      setError(err.message);
      setSuggestFlow('');
      setView('failed');
    }
  }

  async function retry() {
    setError('');
    setSuggestFlow('');
    setBusy(true);
    try {
      setChallenge(await getChallenge());
      setAttempt((n) => n + 1);
      setView('face');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    sessionStorage.removeItem('auraface_session');
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setView('start');
    setName('');
    setIdentifier('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setOtpToken('');
    setOauthTicket('');
    setDocToken('');
    setDocFile(null);
    setDocPreview('');
    setOtpDigits(EMPTY_OTP);
    setResendWait(0);
    setError('');
    setSuggestFlow('');
    setSignedIn('');
    setSignedInName('');
    setSessionToken('');
    setLoginAlertSent(false);
    setLoginAlertPreview(false);
  }

  const isRegister = flow === 'register';
  const isReset = flow === 'reset';
  const usesEmailOtp = true;
  const stepOneDone = view !== 'start';
  const emailStepDone =
    view === 'document' ||
    view === 'face' ||
    view === 'checking' ||
    view === 'failed' ||
    view === 'done' ||
    view === 'reset_pw' ||
    view === 'reset_done';
  const emailStepActive = view === 'otp';
  const docStepDone = view === 'face' || view === 'checking' || view === 'failed' || view === 'done';
  const docStepActive = view === 'document';
  const faceStepDone = view === 'done' || view === 'reset_done';
  const faceStepActive =
    view === 'face' || view === 'checking' || view === 'failed' || view === 'reset_pw';
  const hasConfirmInput = confirmPassword.length > 0;
  const passwordsMatch = password === confirmPassword;
  const activeCountry = COUNTRY_DOC_MAP.find((c) => c.code === docCountry) || COUNTRY_DOC_MAP[0];

  return (
    <div className="shell">
      <main className="workspace">
        {view === 'call' ? (
          <ChatHome
            session={sessionToken}
            currentUser={{ identifier: signedIn, name: signedInName }}
            onSignOut={reset}
          />
        ) : (
        <div className="auth-wrap">
          <div className="stepper" aria-label="Sign-in steps">
            <div className={`step-node ${stepOneDone ? 'done' : 'active'}`}>
              <span className="step-num">{stepOneDone ? '✓' : '1'}</span>
              <span>{isRegister ? 'Details' : isReset ? 'Account' : 'Log in'}</span>
            </div>
            {usesEmailOtp && (
              <>
                <div className={`step-line ${stepOneDone ? 'done' : ''}`} />
                <div
                  className={`step-node ${
                    emailStepDone ? 'done' : emailStepActive ? 'active' : ''
                  }`}
                >
                  <span className="step-num">{emailStepDone ? '✓' : '2'}</span>
                  <span>Verify code</span>
                </div>
              </>
            )}
            {/* Document verification step temporarily commented out for demo testing
            {isRegister && (
              <>
                <div className={`step-line ${emailStepDone ? 'done' : ''}`} />
                <div
                  className={`step-node ${
                    docStepDone ? 'done' : docStepActive ? 'active' : ''
                  }`}
                >
                  <span className="step-num">{docStepDone ? '✓' : '3'}</span>
                  <span>Document</span>
                </div>
              </>
            )}
            */}
            <div
              className={`step-line ${
                (usesEmailOtp ? emailStepDone : stepOneDone) ? 'done' : ''
              }`}
            />
            <div
              className={`step-node ${
                faceStepDone ? 'done' : faceStepActive ? 'active' : ''
              }`}
            >
              <span className="step-num">
                {faceStepDone ? '✓' : usesEmailOtp ? '3' : '2'}
              </span>
              <span>{isReset ? 'New password' : 'Face check'}</span>
            </div>
          </div>

          <section className="card" aria-live="polite">
            {view === 'start' && (
              <>
                {!isReset && (
                  <div className="mode-tabs" role="tablist" aria-label="Authentication mode">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!isRegister}
                      className={`mode-tab ${!isRegister ? 'active' : ''}`}
                      onClick={() => switchFlow('login')}
                    >
                      Log in
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isRegister}
                      className={`mode-tab ${isRegister ? 'active' : ''}`}
                      onClick={() => switchFlow('register')}
                    >
                      Sign up
                    </button>
                  </div>
                )}

                <div className="card-head">
                  <h1>
                    {isRegister
                      ? 'Create your account'
                      : isReset
                      ? 'Recover your password'
                      : 'Welcome back'}
                  </h1>
                  <p className="lede">
                    {isRegister
                      ? byPhone
                        ? 'Enter your name and phone number to receive a 6-digit verification code.'
                        : 'Enter your details to receive a 6-digit email verification code.'
                      : isReset
                      ? byPhone
                        ? 'Enter your registered phone number to receive a 6-digit recovery code.'
                        : 'Enter your registered email address to receive a 6-digit recovery code.'
                      : byPhone
                      ? 'Enter your phone number to receive a 6-digit verification code.'
                      : 'Enter your email to receive a 6-digit sign-in code before your face check.'}
                  </p>
                </div>

                <div className="segmented" role="tablist" aria-label="Contact method">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!byPhone}
                    className={`seg-btn ${!byPhone ? 'active' : ''}`}
                    onClick={() => switchMethod(false)}
                  >
                    <MailIcon /> Email
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={byPhone}
                    className={`seg-btn ${byPhone ? 'active' : ''}`}
                    onClick={() => switchMethod(true)}
                  >
                    <PhoneIcon /> Phone
                  </button>
                </div>

                <form className="auth-form" onSubmit={begin} noValidate>
                  {isRegister && (
                    <div className="field">
                      <label className="field-label" htmlFor="name-input">
                        Full name
                      </label>
                      <div className="input-wrap">
                        <span className="input-icon">
                          <UserIcon />
                        </span>
                        <input
                          id="name-input"
                          type="text"
                          autoComplete="name"
                          placeholder="Alex Morgan"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="field">
                    <label className="field-label" htmlFor="identifier-input">
                      {byPhone ? 'Phone number' : 'Email address'}
                    </label>
                    <div className="input-wrap">
                      <span className="input-icon">
                        {byPhone ? <PhoneIcon /> : <MailIcon />}
                      </span>
                      <input
                        id="identifier-input"
                        type={byPhone ? 'tel' : 'email'}
                        inputMode={byPhone ? 'tel' : 'email'}
                        autoComplete={byPhone ? 'tel' : 'email'}
                        placeholder={byPhone ? '+1 555 234 5678' : 'you@company.com'}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                      />
                    </div>
                    {byPhone && (
                      <p className="field-hint">Include country code for international numbers (e.g. +1 or +91).</p>
                    )}
                    {!isRegister && !isReset && (
                      <div className="forgot-row">
                        <button
                          type="button"
                          className="text-link forgot-link"
                          onClick={() => switchFlow('reset')}
                        >
                          Forgot password?
                        </button>
                      </div>
                    )}
                  </div>

                  {isRegister && (
                    <>
                      <div className="field">
                        <label className="field-label" htmlFor="password-input">
                          Password
                        </label>
                        <div className="input-wrap">
                          <span className="input-icon">
                            <LockIcon />
                          </span>
                          <input
                            id="password-input"
                            className="has-toggle"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            placeholder="At least 8 characters"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            className="pw-toggle"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
                          </button>
                        </div>
                        <PasswordStrengthMeter password={password} />
                      </div>

                      <div className="field">
                        <label className="field-label" htmlFor="confirm-password-input">
                          Confirm password
                        </label>
                        <div className="input-wrap">
                          <span className="input-icon">
                            <LockIcon />
                          </span>
                          <input
                            id="confirm-password-input"
                            className="has-toggle"
                            type={showConfirmPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            placeholder="Re-enter your password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            className="pw-toggle"
                            onClick={() => setShowConfirmPassword((v) => !v)}
                            aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                          >
                            {showConfirmPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
                          </button>
                        </div>
                        {hasConfirmInput && (
                          <p className={`field-hint ${passwordsMatch ? 'ok' : 'bad'}`}>
                            {passwordsMatch ? 'Passwords match' : 'Passwords do not match'}
                          </p>
                        )}
                      </div>
                    </>
                  )}

                  {error && (
                    <div className="alert bad" role="alert">
                      <AlertIcon />
                      <div className="alert-body">
                        <span>{error}</span>
                        {suggestFlow && (
                          <button
                            type="button"
                            className="alert-action"
                            onClick={() => switchFlow(suggestFlow)}
                          >
                            {suggestFlow === 'register'
                              ? 'Switch to Sign up instead'
                              : 'Switch to Log in instead'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <button className="primary" disabled={busy}>
                    {busy
                      ? usesEmailOtp
                        ? 'Sending code…'
                        : 'Checking account…'
                      : isReset
                      ? 'Send recovery code'
                      : usesEmailOtp
                      ? 'Send verification code'
                      : 'Log in with face'}
                    {!busy && <ArrowRightIcon />}
                  </button>
                </form>

                {!isReset && (
                  <>
                    <div className="social-divider">
                      <span>or {isRegister ? 'sign up' : 'continue'} with</span>
                    </div>
                    <div className="social-grid">
                      <button
                        type="button"
                        className="social-btn"
                        disabled={busy}
                        onClick={() => handleSocialAuth('google')}
                      >
                        <GoogleIcon />
                        <span>Google</span>
                      </button>
                      <button
                        type="button"
                        className="social-btn"
                        disabled={busy}
                        onClick={() => handleSocialAuth('apple')}
                      >
                        <AppleIcon />
                        <span>Apple</span>
                      </button>
                      <button
                        type="button"
                        className="social-btn"
                        disabled={busy}
                        onClick={() => handleSocialAuth('facebook')}
                      >
                        <FacebookIcon />
                        <span>Facebook</span>
                      </button>
                    </div>
                  </>
                )}

                <p className="footnote">
                  {isReset ? (
                    <>
                      Remembered your password?{' '}
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => switchFlow('login')}
                      >
                        Back to Log in
                      </button>
                    </>
                  ) : (
                    <>
                      {isRegister ? 'Already have an account? ' : 'Don’t have an account? '}
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => switchFlow(isRegister ? 'login' : 'register')}
                      >
                        {isRegister ? 'Log in' : 'Sign up'}
                      </button>
                    </>
                  )}
                </p>
              </>
            )}

            {view === 'otp' && (
              <>
                <div className="otp-header">
                  <div className="otp-badge" aria-hidden="true">
                    {byPhone ? <PhoneIcon /> : <MailIcon />}
                  </div>
                  <h2>
                    {isRegister
                      ? byPhone
                        ? 'Verify your phone'
                        : 'Check your email'
                      : isReset
                      ? 'Confirm your recovery'
                      : 'Confirm your sign-in'}
                  </h2>
                  <p className="lede">
                    We sent a 6-digit verification code for <strong>{identifier.trim()}</strong>. Enter it below to continue.
                  </p>
                </div>

                <form className="auth-form" onSubmit={verifyOtpAndContinue} noValidate>
                  {devOtpCode && (
                    <div className="dev-banner" role="status">
                      <div>
                        <span>Demo SMS code:</span>
                        <span className="dev-banner-code">{devOtpCode}</span>
                      </div>
                      <button
                        type="button"
                        className="dev-fill-btn"
                        onClick={() => setOtpDigits(devOtpCode.split('').slice(0, 6))}
                      >
                        Fill code
                      </button>
                    </div>
                  )}

                  <div className="field">
                    <label className="field-label" htmlFor="otp-0">
                      Verification code
                    </label>
                    <div className="otp-grid" onPaste={handleOtpPaste}>
                      {otpDigits.map((digit, idx) => (
                        <input
                          key={idx}
                          id={`otp-${idx}`}
                          ref={(el) => {
                            otpRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                          maxLength={6}
                          aria-label={`Digit ${idx + 1}`}
                          className="otp-box"
                          value={digit}
                          onChange={(e) => handleOtpChange(idx, e.target.value)}
                          onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        />
                      ))}
                    </div>
                  </div>

                  {error && (
                    <div className="alert bad" role="alert">
                      <AlertIcon />
                      <span>{error}</span>
                    </div>
                  )}

                  <button className="primary" disabled={busy}>
                    {busy
                      ? 'Verifying code…'
                      : isReset
                      ? 'Verify & reset password'
                      : 'Verify & continue to face check'}
                    {!busy && <ArrowRightIcon />}
                  </button>

                  <div className="otp-resend">
                    <span>Didn’t receive it?</span>
                    <button
                      type="button"
                      className="text-link"
                      disabled={resendWait > 0 || busy}
                      onClick={resendOtp}
                    >
                      {resendWait > 0 ? `Resend in ${resendWait}s` : 'Resend code'}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setView('start');
                    }}
                  >
                    {isRegister ? 'Back to details' : isReset ? 'Back to account' : 'Back to log in'}
                  </button>
                </form>
              </>
            )}

            {view === 'reset_pw' && (
              <>
                <div className="card-head">
                  <h2>Set a new password</h2>
                  <p className="lede">
                    Create a new password for <strong>{identifier.trim()}</strong>.
                  </p>
                </div>

                <form className="auth-form" onSubmit={handleResetPassword} noValidate>
                  <div className="field">
                    <label className="field-label" htmlFor="new-password-input">
                      New password
                    </label>
                    <div className="input-wrap">
                      <span className="input-icon">
                        <LockIcon />
                      </span>
                      <input
                        id="new-password-input"
                        className="has-toggle"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pw-toggle"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
                      </button>
                    </div>
                    <PasswordStrengthMeter password={password} />
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="confirm-new-password-input">
                      Confirm new password
                    </label>
                    <div className="input-wrap">
                      <span className="input-icon">
                        <LockIcon />
                      </span>
                      <input
                        id="confirm-new-password-input"
                        className="has-toggle"
                        type={showConfirmPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="Re-enter your new password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pw-toggle"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      >
                        {showConfirmPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
                      </button>
                    </div>
                    {hasConfirmInput && (
                      <p className={`field-hint ${passwordsMatch ? 'ok' : 'bad'}`}>
                        {passwordsMatch ? 'Passwords match' : 'Passwords do not match'}
                      </p>
                    )}
                  </div>

                  {error && (
                    <div className="alert bad" role="alert">
                      <AlertIcon />
                      <span>{error}</span>
                    </div>
                  )}

                  <button className="primary" disabled={busy}>
                    {busy ? 'Updating password…' : 'Update password'}
                    {!busy && <ArrowRightIcon />}
                  </button>

                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => switchFlow('login')}
                  >
                    Cancel
                  </button>
                </form>
              </>
            )}

            {view === 'reset_done' && (
              <div className="status-view">
                <div className="status-badge good" aria-hidden="true">
                  <CheckIcon />
                </div>
                <h2>Password updated</h2>
                <p className="lede">
                  Your password for <strong>{identifier.trim()}</strong> has been reset. You can now log in with your account and live face check.
                </p>
                <button
                  type="button"
                  className="primary"
                  onClick={() => switchFlow('login')}
                >
                  Back to Log in
                </button>
              </div>
            )}

            {view === 'document' && (
              <>
                <div className="card-head">
                  <h2>Verify your ID document</h2>
                  <p className="lede">
                    Select your country and upload a clear photo of an official government ID. Selfies or unrelated photos are rejected.
                  </p>
                </div>

                <form className="auth-form" onSubmit={handleDocumentSubmit} noValidate>
                  <div className="field">
                    <label className="field-label" htmlFor="doc-country">
                      Country / Region
                    </label>
                    <select
                      id="doc-country"
                      className="select-input"
                      value={docCountry}
                      onChange={(e) => handleDocCountryChange(e.target.value)}
                    >
                      {COUNTRY_DOC_MAP.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="doc-type">
                      Document type
                    </label>
                    <select
                      id="doc-type"
                      className="select-input"
                      value={docType}
                      onChange={(e) => {
                        const nextType = e.target.value;
                        setDocType(nextType);
                        setDocToken('');
                        setDocVerifiedMsg('');
                        setError('');
                        if (docFile) {
                          runDocumentVerification(docCountry, nextType, docFile);
                        }
                      }}
                    >
                      {activeCountry.docs.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="doc-upload">
                      Upload {docType}
                    </label>
                    <input
                      ref={docInputRef}
                      id="doc-upload"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => handleDocFileChange(e.target.files?.[0])}
                    />
                    <div
                      className={`doc-dropzone ${docPreview ? 'has-file' : ''}`}
                      onClick={() => docInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          docInputRef.current?.click();
                        }
                      }}
                    >
                      {docPreview ? (
                        <div className="doc-preview-wrap">
                          <img src={docPreview} alt="Uploaded ID document preview" className="doc-preview-img" />
                          <div className="doc-preview-actions">
                            <span className="doc-file-name">{docFile?.name}</span>
                            <button
                              type="button"
                              className="text-link doc-remove-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                clearDocumentSelection();
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="doc-empty">
                          <strong>Click to upload {docType}</strong>
                          <span>JPG, PNG, or WebP · Clear full-card photo with visible portrait</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {docChecking && (
                    <div className="alert info" role="status">
                      <div className="spinner doc-spinner" aria-hidden="true" />
                      <span>Verifying {docType}…</span>
                    </div>
                  )}

                  {docVerifiedMsg && !docChecking && (
                    <div className="alert good" role="status">
                      <CheckIcon />
                      <span>{docVerifiedMsg}</span>
                    </div>
                  )}

                  {error && (
                    <div className="alert bad" role="alert">
                      <AlertIcon />
                      <span>{error}</span>
                    </div>
                  )}

                  <button className="primary" disabled={busy || docChecking || !docToken}>
                    {busy ? 'Loading face check…' : 'Continue to face check'}
                    {!busy && <ArrowRightIcon />}
                  </button>

                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setView(oauthTicket ? 'start' : 'otp');
                    }}
                  >
                    {oauthTicket ? 'Back' : 'Back to code'}
                  </button>
                </form>
              </>
            )}

            {view === 'face' && challenge && (
              <FaceCapture
                key={attempt}
                token={challenge.token}
                steps={challenge.steps}
                flow={flow}
                identifier={identifier.trim()}
                title={isRegister ? 'Set up face sign-in' : 'Verify it’s you'}
                onDone={finished}
                onCancel={() => {
                  setError('');
                  setSuggestFlow('');
                  setView(usesEmailOtp ? 'otp' : 'start');
                }}
              />
            )}

            {view === 'checking' && (
              <div className="status-view">
                <div className="status-badge checking" aria-hidden="true">
                  <div className="spinner" />
                </div>
                <h2>Checking your recording</h2>
                <p className="lede">
                  Confirming liveness steps and matching your facial signature. This takes a few seconds.
                </p>
              </div>
            )}

            {view === 'failed' && (
              <div className="status-view">
                <div className="status-badge bad" aria-hidden="true">
                  <AlertIcon />
                </div>
                <h2>That didn’t work</h2>
                <div className="alert bad" role="alert">
                  <AlertIcon />
                  <span>{error}</span>
                </div>
                <div className="btn-stack" style={{ marginTop: 6 }}>
                  <button className="primary" onClick={retry} disabled={busy}>
                    {busy ? 'Loading check…' : 'Try again'}
                  </button>
                  <button className="secondary" onClick={reset} disabled={busy}>
                    Start over
                  </button>
                </div>
              </div>
            )}

            {view === 'done' && (
              <div className="status-view">
                <div className="status-badge good" aria-hidden="true">
                  <CheckIcon />
                </div>
                <h2>{isRegister ? 'Account created' : 'You’re signed in'}</h2>
                <p className="lede">
                  {isRegister
                    ? (byPhone ? 'Your phone number and live face profile are verified.' : 'Your email and live face profile are verified.')
                    : loginAlertSent
                    ? `Live face verification passed. A sign-in notification was sent to ${signedIn}.`
                    : loginAlertPreview
                    ? 'Live face verification passed. Add SMTP credentials in backend/.env to receive sign-in alert emails.'
                    : 'Your live face verification passed.'}
                </p>

                <div className="account-summary">
                  {signedInName && (
                    <div className="summary-row">
                      <span>Name</span>
                      <strong>{signedInName}</strong>
                    </div>
                  )}
                  <div className="summary-row">
                    <span>Account</span>
                    <strong>{signedIn}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Mode</span>
                    <strong>{isRegister ? 'New enrollment' : 'Live sign-in'}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Status</span>
                    <span className="verified-tag">Verified live</span>
                  </div>
                </div>

                <CallPanel
                  session={sessionToken}
                  currentUser={{ identifier: signedIn, name: signedInName }}
                />

                <button className="secondary" onClick={reset}>
                  Sign out
                </button>
              </div>
            )}
          </section>
        </div>
        )}
      </main>
    </div>
  );
}

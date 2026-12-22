"""
Face sign-in service.

- Embeddings: AuraFace-v1 (Apache 2.0, ArcFace-style, 512-d)
- Liveness: the server hands out a random, single-use challenge (blink N times,
  turn left, turn right, in random order). The browser records a short burst of
  frames for each step and the server checks that the movements really happened.
- One face, one account: every new embedding is compared with all stored ones.
"""
import hashlib
import hmac
import json
import os
import random
import re
import secrets
import sqlite3
import subprocess
import tempfile
import threading
import time
from typing import Optional
from urllib.parse import urlencode

import cv2
import numpy as np
from fastapi import BackgroundTasks, Body, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from huggingface_hub import snapshot_download
from insightface.app import FaceAnalysis
from insightface.model_zoo import get_model
from pydantic import BaseModel

try:
    from backend import calls, db_manager, doc_validator, mailer, oauth, sms
except ImportError:
    import calls, db_manager, doc_validator, mailer, oauth, sms

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(BASE_DIR, "models", "auraface")
DB_PATH = os.environ.get("FACE_DB", os.path.join(BASE_DIR, "faces.db"))
# Cosine similarity at or above this counts as "same person". Tune on your own data.
MATCH_THRESHOLD = float(os.environ.get("MATCH_THRESHOLD", "0.45"))

CHALLENGE_TTL = 180         # seconds the browser has to finish
MIN_SEGMENT, MAX_SEGMENT = 4, 120   # frames per challenge step (20 fps blink / 15 fps turns)
MAX_FRAMES = 300
MAX_FRAME_BYTES = 1_000_000
TURN_LIMIT = 0.16           # nose offset / eye distance that counts as a head turn
FRONTAL_LIMIT = 0.10        # offset below this counts as facing the camera

# ---------------------------------------------------------------- models
if not os.path.exists(os.path.join(MODEL_DIR, "glintr100.onnx")):
    snapshot_download("fal/AuraFace-v1", local_dir=MODEL_DIR)

PROVIDERS = ["CPUExecutionProvider"]
detector = FaceAnalysis(
    name="auraface",
    root=BASE_DIR,
    allowed_modules=["detection", "landmark_3d_68"],
    providers=PROVIDERS,
)
detector.prepare(ctx_id=-1, det_size=(256, 256))

recognizer = get_model(os.path.join(MODEL_DIR, "glintr100.onnx"), providers=PROVIDERS)
recognizer.prepare(ctx_id=-1)

# ---------------------------------------------------------------- storage
write_lock = threading.Lock()


def db():
    return db_manager.db._sqlite_conn()


def start_session(user_id: int) -> str:
    return db_manager.db.create_session(user_id)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 210_000)
    return f"pbkdf2_sha256${salt.hex()}${digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme, salt_hex, hash_hex = encoded.split("$", 2)
    except ValueError:
        return False
    if scheme != "pbkdf2_sha256":
        return False
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 210_000
    )
    return hmac.compare_digest(digest.hex(), hash_hex)


def normalize_identifier(raw: str) -> str:
    value = raw.strip().lower()
    if "@" in value:
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            raise HTTPException(400, "Enter a valid email address.")
        return value
    digits = re.sub(r"[\s\-()]", "", value)
    if not re.fullmatch(r"\+?\d{8,15}", digits):
        raise HTTPException(400, "Enter a valid phone number.")
    return digits


# ---------------------------------------------------------------- challenges & email OTPs
challenges = {}
challenge_lock = threading.Lock()

OTP_TTL = 600               # 10 minutes to verify email OTP
OTP_VERIFIED_TTL = 900      # 15 minutes to finish face capture once email verified
OTP_RESEND_COOLDOWN = 30    # seconds between OTP sends to the same email
OTP_MAX_ATTEMPTS = 5
email_otps = {}
otp_lock = threading.Lock()


class SendOtpRequest(BaseModel):
    email: str
    name: str = ""


class VerifyOtpRequest(BaseModel):
    otp_token: str
    email: str
    code: str


class ResetPasswordRequest(BaseModel):
    otp_token: str
    email: str
    new_password: str
    confirm_password: Optional[str] = None


def _otp_digest(otp_token: str, code: str) -> str:
    return hashlib.sha256(f"{otp_token}:{code}".encode("utf-8")).hexdigest()


def _prune_otps(now: float) -> None:
    for key in [k for k, v in email_otps.items() if v["expires"] < now]:
        del email_otps[key]


def _issue_otp(ident: str, name: str, purpose: str) -> dict:
    now = time.time()
    code = f"{secrets.randbelow(1_000_000):06d}"
    otp_token = secrets.token_urlsafe(24)

    with otp_lock:
        _prune_otps(now)
        for existing in email_otps.values():
            if (
                existing["email"] == ident
                and existing["purpose"] == purpose
                and not existing["verified"]
            ):
                wait_left = int(existing["sent_at"] + OTP_RESEND_COOLDOWN - now)
                if wait_left > 0:
                    raise HTTPException(
                        429,
                        f"Please wait {wait_left}s before requesting another verification code.",
                    )
        email_otps[otp_token] = {
            "email": ident,
            "purpose": purpose,
            "digest": _otp_digest(otp_token, code),
            "expires": now + OTP_TTL,
            "sent_at": now,
            "attempts": 0,
            "verified": False,
        }

    db_manager.db.log_otp(ident, purpose, _otp_digest(otp_token, code), now + OTP_TTL)

    is_phone = "@" not in ident

    if is_phone:
        if sms.is_sms_configured():
            try:
                sms.send_sms_otp(ident, code, purpose=purpose, ttl_minutes=OTP_TTL // 60)
            except sms.SmsConfigError as exc:
                with otp_lock:
                    email_otps.pop(otp_token, None)
                raise HTTPException(503, str(exc))
            except sms.SmsDeliveryError as exc:
                with otp_lock:
                    email_otps.pop(otp_token, None)
                raise HTTPException(502, str(exc))
            return {
                "otp_token": otp_token,
                "email": ident,
                "expires_in": OTP_TTL,
                "cooldown": OTP_RESEND_COOLDOWN,
                "delivery": "sms",
            }
        else:
            if os.environ.get("SMS_DEMO_MODE", "").strip().lower() == "true":
                print(f"[DEMO SMS] Verification code for {ident}: {code}")
                return {
                    "otp_token": otp_token,
                    "email": ident,
                    "expires_in": OTP_TTL,
                    "cooldown": OTP_RESEND_COOLDOWN,
                    "delivery": "demo_sms",
                    "dev_code": code,
                }
            with otp_lock:
                email_otps.pop(otp_token, None)
            raise HTTPException(
                503,
                "SMS service is not configured. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER (or FAST2SMS_API_KEY) in backend/.env to send SMS verification codes.",
            )

    if mailer.is_smtp_configured():
        try:
            mailer.send_otp_email(ident, name, code, purpose=purpose, ttl_minutes=OTP_TTL // 60)
        except mailer.SmtpConfigError as exc:
            with otp_lock:
                email_otps.pop(otp_token, None)
            raise HTTPException(503, str(exc))
        except mailer.SmtpDeliveryError as exc:
            with otp_lock:
                email_otps.pop(otp_token, None)
            raise HTTPException(502, str(exc))
        return {
            "otp_token": otp_token,
            "email": ident,
            "expires_in": OTP_TTL,
            "cooldown": OTP_RESEND_COOLDOWN,
            "delivery": "smtp",
        }

    # Strict SMTP mode: no dev codes allowed
    with otp_lock:
        email_otps.pop(otp_token, None)
    raise HTTPException(
        503,
        "SMTP email server is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in backend/.env to send verification codes.",
    )


def _verify_otp(otp_token: str, email: str, code: str, purpose: str) -> dict:
    ident = normalize_identifier(email)
    code_clean = re.sub(r"\s+", "", code)
    if not re.fullmatch(r"\d{6}", code_clean):
        raise HTTPException(400, "Enter the 6-digit verification code.")

    now = time.time()
    with otp_lock:
        _prune_otps(now)
        entry = email_otps.get(otp_token)
        if not entry or entry["email"] != ident or entry["purpose"] != purpose:
            raise HTTPException(400, "Verification code expired. Request a new code.")
        if not hmac.compare_digest(entry["digest"], _otp_digest(otp_token, code_clean)):
            entry["attempts"] += 1
            if entry["attempts"] >= OTP_MAX_ATTEMPTS:
                email_otps.pop(otp_token, None)
                raise HTTPException(400, "Too many incorrect attempts. Request a new code.")
            raise HTTPException(400, "Incorrect verification code. Try again.")
        entry["verified"] = True
        entry["expires"] = max(entry["expires"], now + OTP_VERIFIED_TTL)

    db_manager.db.mark_otp_verified(ident, purpose)
    return {"verified": True, "otp_token": otp_token, "email": ident}


def _require_verified_otp(otp_token: str, ident: str, purpose: str) -> None:
    now = time.time()
    with otp_lock:
        _prune_otps(now)
        otp_entry = email_otps.get(otp_token)
        if (
            not otp_entry
            or otp_entry["email"] != ident
            or otp_entry["purpose"] != purpose
            or not otp_entry["verified"]
        ):
            raise HTTPException(400, "Verify your verification code before continuing.")


def send_login_alert_safe(to_email: str, name: str, signed_in_at: str) -> None:
    if "@" in to_email:
        try:
            mailer.send_login_alert(to_email, name, signed_in_at)
        except Exception as exc:
            print(f"[mailer] Could not send sign-in notification to {to_email}: {exc}")


def make_challenge():
    steps = [
        {"action": "blink", "count": random.SystemRandom().choice([1, 2, 3])},
        {"action": "turn_left"},
        {"action": "turn_right"},
    ]
    random.SystemRandom().shuffle(steps)
    token = secrets.token_urlsafe(24)
    now = time.time()
    with challenge_lock:
        for key in [k for k, v in challenges.items() if v["expires"] < now]:
            del challenges[key]
        challenges[token] = {
            "steps": steps,
            "expires": now + CHALLENGE_TTL,
            "frame_cache": {},
            "step_readings": {},
        }
    return token, steps


def take_challenge(token: str):
    with challenge_lock:
        found = challenges.pop(token, None)  # single use, even if the attempt fails
    if not found or found["expires"] < time.time():
        raise HTTPException(400, "This check expired. Start again.")
    return found["steps"], found.get("frame_cache", {})


# ---------------------------------------------------------------- vision helpers
def eye_ratio(pts: np.ndarray) -> float:
    """Eye aspect ratio from the six landmarks around one eye."""
    vertical = np.linalg.norm(pts[1] - pts[5]) + np.linalg.norm(pts[2] - pts[4])
    horizontal = np.linalg.norm(pts[0] - pts[3])
    return float(vertical / (2 * horizontal + 1e-6))


def extract_eye_vec(img: np.ndarray, left_eye: np.ndarray, right_eye: np.ndarray):
    """Extract a normalized aligned grayscale strip covering both inner eye regions."""
    eye_gap = float(np.linalg.norm(right_eye - left_eye))
    if eye_gap < 1e-3:
        return None
    d = right_eye - left_eye
    theta = float(np.degrees(np.arctan2(d[1], d[0])))
    mid = (left_eye + right_eye) / 2.0
    scale = 24.0 / eye_gap
    M = cv2.getRotationMatrix2D((float(mid[0]), float(mid[1])), theta, scale)
    M[0, 2] += 24.0 - float(mid[0])
    M[1, 2] += 8.0 - float(mid[1])
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    strip = cv2.warpAffine(gray, M, (48, 16), flags=cv2.INTER_LINEAR)
    eyes = np.concatenate([strip[4:12, 5:19], strip[4:12, 29:43]], axis=1).astype(np.float32)
    vec = eyes.ravel()
    vec -= float(vec.mean())
    norm = float(np.linalg.norm(vec))
    if norm < 1e-6:
        return None
    return vec / norm


def measure(data: bytes, need_eye_vec: bool = True):
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(400, "One of the frames could not be read.")
    faces = detector.get(img)
    if len(faces) > 1:
        raise HTTPException(400, "Only one person can be in view.")
    if not faces:
        return None
    face = faces[0]
    lm = face.landmark_3d_68[:, :2]
    ear = (eye_ratio(lm[36:42]) + eye_ratio(lm[42:48])) / 2
    left_eye, right_eye, nose = face.kps[0], face.kps[1], face.kps[2]
    eye_gap = float(np.linalg.norm(right_eye - left_eye)) + 1e-6
    # Frames are not mirrored. Positive = nose toward image-right = user turned to their left.
    turn = float((nose[0] - (left_eye[0] + right_eye[0]) / 2) / eye_gap)
    eye_vec = extract_eye_vec(img, left_eye, right_eye) if need_eye_vec else None
    return {"img": img, "face": face, "ear": ear, "turn": turn, "eye_vec": eye_vec}


def count_dips(values, close_thresh: float, open_thresh: float) -> int:
    """Count transient dips below close_thresh that recover past open_thresh."""
    max_run = max(10, len(values) // 2)
    blinks = 0
    run = 0
    closed = False
    seen_open = False
    for val in values:
        if closed:
            if val >= open_thresh:
                if seen_open and 1 <= run <= max_run:
                    blinks += 1
                closed = False
                run = 0
                seen_open = True
            else:
                run += 1
        else:
            if val < close_thresh:
                closed = True
                run = 1
            else:
                seen_open = True
    return blinks


def count_blinks(ears) -> int:
    vals = np.array([e for e in ears if e is not None], dtype=np.float32)
    if len(vals) < 6:
        return 0
    baseline = float(np.percentile(vals, 90))
    if baseline <= 1e-6:
        return 0
    return count_dips(vals, baseline * 0.84, baseline * 0.88)


def count_patch_blinks(part) -> int:
    """Count transient eyelid closures using aligned eye-strip similarity to open eyes."""
    valid = [r for r in part if r is not None and r.get("eye_vec") is not None]
    if len(valid) < 6:
        return 0
    med_turn = float(np.median([r["turn"] for r in valid]))
    steady = [r["eye_vec"] for r in valid if abs(r["turn"] - med_turn) <= 0.10]
    if len(steady) < 4:
        steady = [r["eye_vec"] for r in valid]
    template = np.median(np.stack(steady), axis=0)
    t_norm = float(np.linalg.norm(template))
    if t_norm < 1e-6:
        return 0
    template = template / t_norm

    sims = [
        float(np.dot(r["eye_vec"], template))
        for r in valid
        if abs(r["turn"] - med_turn) <= 0.12
    ]
    if len(sims) < 6:
        return 0
    arr = np.array(sims, dtype=np.float32)
    baseline = float(np.percentile(arr, 90))
    upper = arr[arr >= float(np.median(arr))]
    upper_med = float(np.median(upper))
    noise = float(np.median(np.abs(upper - upper_med)))
    drop = max(0.055, 3.5 * noise)
    return count_dips(arr, baseline - drop, baseline - 0.50 * drop)


def detected_blinks(part) -> int:
    ears = [r["ear"] if r else None for r in part]
    return max(count_blinks(ears), count_patch_blinks(part))


def step_passed(step, part) -> bool:
    if step["action"] == "blink":
        return detected_blinks(part) >= step["count"]
    turns = [r["turn"] if r else None for r in part]
    seen = [t for t in turns if t is not None]
    if len(seen) < 4:
        return False
    if step["action"] == "turn_left":
        return max(seen) >= TURN_LIMIT
    return min(seen) <= -TURN_LIMIT


def read_upload(upload: UploadFile) -> bytes:
    data = upload.file.read(MAX_FRAME_BYTES + 1)
    if len(data) > MAX_FRAME_BYTES:
        raise HTTPException(400, "A frame was too large.")
    return data


def verify_and_embed(token: str, segments_json: str, uploads) -> np.ndarray:
    steps, frame_cache = take_challenge(token)
    if not 12 <= len(uploads) <= MAX_FRAMES:
        raise HTTPException(400, "The recording was too short or too long.")
    try:
        segments = json.loads(segments_json)
    except ValueError:
        raise HTTPException(400, "Bad recording data.")

    if [s.get("action") for s in segments] != [s["action"] for s in steps]:
        raise HTTPException(400, "The steps did not match the request.")
    cursor = 0
    for seg in segments:
        start, end = seg.get("start"), seg.get("end")
        if start != cursor or not isinstance(end, int) or end > len(uploads):
            raise HTTPException(400, "Bad recording data.")
        if not MIN_SEGMENT <= end - start <= MAX_SEGMENT:
            raise HTTPException(400, "A step was too short or too long.")
        cursor = end
    if cursor != len(uploads):
        raise HTTPException(400, "Bad recording data.")

    raw_frames = [read_upload(u) for u in uploads]
    readings: list = [None] * len(raw_frames)
    # Check the blink step first so failed blink attempts fail fast without scoring turn frames.
    ordered = sorted(
        zip(steps, segments),
        key=lambda pair: 0 if pair[0]["action"] == "blink" else 1,
    )
    for step, seg in ordered:
        need_eye = step["action"] == "blink"
        for idx in range(seg["start"], seg["end"]):
            raw = raw_frames[idx]
            digest = hashlib.sha256(raw).digest()
            cached = frame_cache.get(digest)
            if cached is not None and (not need_eye or cached.get("eye_vec") is not None):
                readings[idx] = cached
            else:
                readings[idx] = measure(raw, need_eye_vec=need_eye)
        part = readings[seg["start"]:seg["end"]]
        if not step_passed(step, part):
            if step["action"] == "blink":
                got = detected_blinks(part)
                raise HTTPException(
                    400,
                    f"Could not confirm that you were able to blink ({got} of {step['count']} detected). Try again.",
                )
            what = {
                "turn_left": "turn your head to your left",
                "turn_right": "turn your head to your right",
            }[step["action"]]
            raise HTTPException(400, f"Could not confirm that you were able to {what}. Try again.")

    seen = sum(r is not None for r in readings)
    if seen < 0.7 * len(readings):
        raise HTTPException(400, "Your face was not visible enough. Face the camera in good light.")

    # Embedding: use frontal, eyes-open frames from across the recording.
    all_ears = [r["ear"] for r in readings if r]
    open_level = np.percentile(all_ears, 70)
    good = [
        r for r in readings
        if r and abs(r["turn"]) < FRONTAL_LIMIT and r["ear"] >= 0.85 * open_level
    ]
    if len(good) < 3:
        raise HTTPException(400, "Could not get a clear front view of your face.")
    picks = [good[i] for i in np.linspace(0, len(good) - 1, min(3, len(good))).astype(int)]
    vectors = []
    for r in picks:
        v = np.asarray(recognizer.get(r["img"], r["face"]), dtype=np.float32).flatten()
        vectors.append(v / (np.linalg.norm(v) + 1e-9))
    mean = np.mean(vectors, axis=0)
    mean /= np.linalg.norm(mean) + 1e-9
    if min(float(np.dot(v, mean)) for v in vectors) < 0.7:
        raise HTTPException(400, "The face changed during the recording.")
    return mean.astype(np.float32)


# ---------------------------------------------------------------- API
app = FastAPI(title="Face sign-in")
DEFAULT_ALLOWED_ORIGINS = "http://localhost:5173,http://localhost:3050,http://127.0.0.1:3050,http://localhost:3000,http://127.0.0.1:3000,http://127.0.0.1:5173"
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("ALLOW_ORIGINS", DEFAULT_ALLOWED_ORIGINS).split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(calls.router)


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "threshold": MATCH_THRESHOLD,
        "smtp_configured": mailer.is_smtp_configured(),
        "database": db_manager.db.get_engine_name(),
        "supabase_connected": db_manager.db.is_supabase_active(),
    }


@app.get("/api/account")
def account(identifier: str):
    ident = normalize_identifier(identifier)
    exists = db_manager.db.user_exists(ident)
    return {"exists": exists}


@app.post("/api/signup/send-otp")
def send_signup_otp(payload: SendOtpRequest = Body(...)):
    clean_name = payload.name.strip()
    if len(clean_name) < 2:
        raise HTTPException(400, "Enter your full name.")
    ident = normalize_identifier(payload.email)
    if db_manager.db.user_exists(ident):
        raise HTTPException(409, "An account with this email or phone already exists. Log in instead.")
    return _issue_otp(ident, clean_name, "signup")


@app.post("/api/signup/verify-otp")
def verify_signup_otp(payload: VerifyOtpRequest = Body(...)):
    return _verify_otp(payload.otp_token, payload.email, payload.code, "signup")


@app.post("/api/login/send-otp")
def send_login_otp(payload: SendOtpRequest = Body(...)):
    ident = normalize_identifier(payload.email)
    user_name = db_manager.db.get_user_name(ident)
    if user_name is None:
        raise HTTPException(404, "No account found. Sign up instead.")
    return _issue_otp(ident, user_name or "", "login")


@app.post("/api/login/verify-otp")
def verify_login_otp(payload: VerifyOtpRequest = Body(...)):
    return _verify_otp(payload.otp_token, payload.email, payload.code, "login")


@app.post("/api/password/forgot/send-otp")
def send_forgot_password_otp(payload: SendOtpRequest = Body(...)):
    ident = normalize_identifier(payload.email)
    user_name = db_manager.db.get_user_name(ident)
    if user_name is None:
        raise HTTPException(404, "No account found with this email or phone.")
    return _issue_otp(ident, user_name or "", "reset")


@app.post("/api/password/forgot/verify-otp")
def verify_forgot_password_otp(payload: VerifyOtpRequest = Body(...)):
    return _verify_otp(payload.otp_token, payload.email, payload.code, "reset")


@app.post("/api/password/reset")
def reset_password(payload: ResetPasswordRequest = Body(...)):
    if len(payload.new_password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters.")
    if payload.confirm_password is not None and payload.confirm_password != payload.new_password:
        raise HTTPException(400, "Passwords do not match.")

    ident = normalize_identifier(payload.email)
    _require_verified_otp(payload.otp_token, ident, "reset")

    user = db_manager.db.get_user_by_identifier(ident)
    if not user:
        raise HTTPException(404, "No account found with this email or phone.")
    if user.get("password_hash") and verify_password(payload.new_password, user["password_hash"]):
        raise HTTPException(400, "New password cannot be the same as your old password.")

    pw_hash = hash_password(payload.new_password)
    if not db_manager.db.update_password(ident, pw_hash):
        raise HTTPException(500, "Could not update password. Please try again.")

    with otp_lock:
        email_otps.pop(payload.otp_token, None)
    return {"ok": True, "identifier": ident}


COUNTRY_DOCUMENTS = doc_validator.COUNTRY_DOCUMENTS
DOC_OCR_BIN = os.path.join(BASE_DIR, "doc_ocr")
MAX_DOC_BYTES = doc_validator.MAX_DOC_BYTES
DOC_TTL = 1800
verified_docs = {}
doc_lock = threading.Lock()


def _require_verified_doc(doc_token: str) -> dict:
    now = time.time()
    with doc_lock:
        for k in [k for k, v in verified_docs.items() if v["expires"] < now]:
            del verified_docs[k]
        entry = verified_docs.get(doc_token)
        if not entry:
            raise HTTPException(400, "Verify your ID document before continuing to face check.")
        return dict(entry)


@app.get("/api/documents/countries")
def document_countries():
    return COUNTRY_DOCUMENTS


@app.post("/api/signup/verify-document")
def verify_signup_document(
    country: str = Form(...),
    doc_type: str = Form(...),
    document: UploadFile = File(...),
):
    data = document.file.read(MAX_DOC_BYTES + 1)
    clean_country = country.strip().upper()
    clean_doc_type = doc_type.strip()
    try:
        checks = doc_validator.validate_id_document(
            data,
            clean_country,
            clean_doc_type,
            detector=detector,
            ocr_bin=DOC_OCR_BIN,
        )
    except doc_validator.DocumentValidationError as exc:
        return JSONResponse(status_code=exc.status_code, content=exc.to_payload())

    doc_hash = hashlib.sha256(data).hexdigest()
    doc_token = secrets.token_urlsafe(24)
    now = time.time()
    with doc_lock:
        for k in [k for k, v in verified_docs.items() if v["expires"] < now]:
            del verified_docs[k]
        verified_docs[doc_token] = {
            "country": clean_country,
            "doc_type": clean_doc_type,
            "doc_hash": doc_hash,
            "expires": now + DOC_TTL,
        }
    return {
        "success": True,
        "verified": True,
        "doc_token": doc_token,
        "country": clean_country,
        "doc_type": clean_doc_type,
        "selected_document": checks["selected_document"],
        "detected_document": checks["detected_document"],
        "message": "Document verified successfully.",
        "checks": checks,
    }


@app.post("/api/challenge")
def challenge():
    token, steps = make_challenge()
    return {"token": token, "steps": steps, "seconds_per_step": 3}


@app.post("/api/challenge/probe")
def probe_challenge_step(
    token: str = Form(...),
    step_index: int = Form(...),
    frames: list[UploadFile] = File(...),
):
    with challenge_lock:
        found = challenges.get(token)
    if not found or found["expires"] < time.time():
        raise HTTPException(400, "This check expired. Start again.")
    steps = found["steps"]
    if not 0 <= step_index < len(steps):
        raise HTTPException(400, "Invalid step index.")

    step = steps[step_index]
    raw_frames = [read_upload(u) for u in frames[:60]]
    need_eye = step["action"] == "blink"
    frame_cache = found["frame_cache"]
    new_readings = []
    for raw in raw_frames:
        digest = hashlib.sha256(raw).digest()
        cached = frame_cache.get(digest)
        if cached is not None and (not need_eye or cached.get("eye_vec") is not None):
            res = cached
        else:
            res = measure(raw, need_eye_vec=need_eye)
            frame_cache[digest] = res
        new_readings.append(res)

    with challenge_lock:
        step_hist = found["step_readings"].setdefault(step_index, [])
        step_hist.extend(new_readings)
        part = list(step_hist)

    if step["action"] == "blink":
        blinks = detected_blinks(part)
        return {
            "passed": blinks >= step["count"],
            "blinks": blinks,
            "target": step["count"],
        }

    turns = [r["turn"] for r in part if r is not None]
    if not turns:
        return {"passed": False}
    passed = (
        max(turns) >= TURN_LIMIT
        if step["action"] == "turn_left"
        else min(turns) <= -TURN_LIMIT
    )
    return {"passed": passed}


@app.get("/api/oauth/providers")
def oauth_providers():
    return oauth.get_configured_providers()


oauth_states = {}
oauth_tickets = {}
oauth_lock = threading.Lock()


def _oauth_redirect_uri(request: Request, provider: str) -> str:
    frontend_origin = os.environ.get("FRONTEND_ORIGIN", "").strip().rstrip("/")
    if frontend_origin:
        return f"{frontend_origin}/api/oauth/{provider}/callback"
    forwarded_host = request.headers.get("x-forwarded-host")
    forwarded_proto = request.headers.get("x-forwarded-proto", "http")
    if forwarded_host:
        return f"{forwarded_proto}://{forwarded_host}/api/oauth/{provider}/callback"
    base = str(request.base_url).rstrip("/")
    if ":8000" in base:
        base = base.replace(":8000", ":5173")
    return f"{base}/api/oauth/{provider}/callback"


def _frontend_return_url(request: Request, params: dict) -> str:
    frontend_origin = os.environ.get("FRONTEND_ORIGIN", "").strip().rstrip("/")
    if not frontend_origin:
        forwarded_host = request.headers.get("x-forwarded-host")
        forwarded_proto = request.headers.get("x-forwarded-proto", "http")
        if forwarded_host:
            frontend_origin = f"{forwarded_proto}://{forwarded_host}"
        else:
            frontend_origin = "http://localhost:5173"
    return f"{frontend_origin}/?{urlencode(params)}"


def _require_oauth_ticket(ticket: str, ident: str) -> dict:
    now = time.time()
    with oauth_lock:
        for k in [k for k, v in oauth_tickets.items() if v["expires"] < now]:
            del oauth_tickets[k]
        entry = oauth_tickets.get(ticket)
        if not entry or entry["email"] != ident:
            raise HTTPException(400, "Social verification expired. Please try again.")
        return dict(entry)


@app.get("/api/oauth/{provider}/start")
def oauth_start(provider: str, request: Request, flow: str = "login"):
    if provider not in ("google", "apple", "facebook"):
        raise HTTPException(404, "Unsupported OAuth provider.")
    state = secrets.token_urlsafe(24)
    redirect_uri = _oauth_redirect_uri(request, provider)
    try:
        auth_url = oauth.build_authorize_url(provider, redirect_uri, state)
    except oauth.OAuthConfigError as exc:
        raise HTTPException(503, str(exc))
    now = time.time()
    with oauth_lock:
        for k in [k for k, v in oauth_states.items() if v["expires"] < now]:
            del oauth_states[k]
        oauth_states[state] = {
            "provider": provider,
            "flow": flow if flow in ("login", "register") else "login",
            "redirect_uri": redirect_uri,
            "expires": now + 600,
        }
    return RedirectResponse(auth_url)


@app.api_route("/api/oauth/{provider}/callback", methods=["GET", "POST"])
async def oauth_callback(provider: str, request: Request):
    if request.method == "POST":
        form = await request.form()
        code = str(form.get("code") or "")
        state = str(form.get("state") or "")
        err = str(form.get("error") or "")
        apple_user = str(form.get("user") or "") or None
    else:
        code = request.query_params.get("code", "")
        state = request.query_params.get("state", "")
        err = request.query_params.get("error", "")
        apple_user = None

    if err:
        return RedirectResponse(_frontend_return_url(request, {"oauth_error": f"{provider.title()} sign-in cancelled or failed ({err})."}))

    with oauth_lock:
        st = oauth_states.pop(state, None)
    if not st or st["expires"] < time.time() or st["provider"] != provider or not code:
        return RedirectResponse(_frontend_return_url(request, {"oauth_error": "OAuth session expired. Please try again."}))

    try:
        profile = oauth.exchange_code_for_profile(provider, code, st["redirect_uri"], apple_user_json=apple_user)
    except (oauth.OAuthConfigError, oauth.OAuthExchangeError) as exc:
        return RedirectResponse(_frontend_return_url(request, {"oauth_error": str(exc)}))

    email = profile["email"]
    exists = db_manager.db.user_exists(email)
    ticket = secrets.token_urlsafe(24)
    with oauth_lock:
        oauth_tickets[ticket] = {
            "provider": provider,
            "provider_user_id": profile["provider_user_id"],
            "email": email,
            "name": profile.get("name") or email.split("@")[0],
            "exists": exists,
            "expires": time.time() + 900,
        }
    return RedirectResponse(_frontend_return_url(request, {"oauth_ticket": ticket}))


@app.get("/api/oauth/ticket")
def get_oauth_ticket(ticket: str):
    now = time.time()
    with oauth_lock:
        entry = oauth_tickets.get(ticket)
    if not entry or entry["expires"] < now:
        raise HTTPException(400, "Social sign-in session expired. Please try again.")
    return {
        "provider": entry["provider"],
        "email": entry["email"],
        "name": entry["name"],
        "exists": entry["exists"],
    }


@app.post("/api/register")
def register(
    identifier: str = Form(...),
    name: str = Form(""),
    password: str = Form(""),
    confirm_password: Optional[str] = Form(default=None),
    otp_token: str = Form(""),
    oauth_ticket: str = Form(""),
    doc_token: str = Form(""),
    token: str = Form(...),
    segments: str = Form(...),
    frames: list[UploadFile] = File(...),
):
    ident = normalize_identifier(identifier)
    # Temporarily disabled for demo testing
    # _require_verified_doc(doc_token)
    oauth_entry = None
    if oauth_ticket:
        oauth_entry = _require_oauth_ticket(oauth_ticket, ident)
        clean_name = (name.strip() or oauth_entry.get("name") or ident.split("@")[0]).strip()
        pw_hash = hash_password(password) if len(password) >= 8 else ""
    else:
        clean_name = name.strip()
        if len(clean_name) < 2:
            raise HTTPException(400, "Enter your full name.")
        if len(password) < 8:
            raise HTTPException(400, "Password must be at least 8 characters.")
        if confirm_password is not None and confirm_password != password:
            raise HTTPException(400, "Passwords do not match.")
        _require_verified_otp(otp_token, ident, "signup")
        pw_hash = hash_password(password)

    if db_manager.db.user_exists(ident):
        raise HTTPException(409, "An account with this email or phone already exists. Log in instead.")

    vec = verify_and_embed(token, segments, frames)

    with write_lock:
        all_embeddings = db_manager.db.get_all_embeddings()
        if all_embeddings:
            stored = np.stack(all_embeddings)
            if float(np.max(stored @ vec)) >= MATCH_THRESHOLD:
                raise HTTPException(409, "This face is already linked to another account.")
        user_id = db_manager.db.create_user(ident, clean_name, pw_hash, vec)
        if oauth_entry:
            db_manager.db.link_oauth_identity(user_id, oauth_entry["provider"], oauth_entry["provider_user_id"])
        session = db_manager.db.create_session(user_id)
    if otp_token:
        with otp_lock:
            email_otps.pop(otp_token, None)
    if oauth_ticket:
        with oauth_lock:
            oauth_tickets.pop(oauth_ticket, None)
    if doc_token:
        with doc_lock:
            verified_docs.pop(doc_token, None)
    return {"session": session, "identifier": ident, "name": clean_name}


@app.post("/api/login")
def login(
    background_tasks: BackgroundTasks,
    identifier: str = Form(...),
    password: str = Form(""),
    otp_token: str = Form(""),
    oauth_ticket: str = Form(""),
    token: str = Form(...),
    segments: str = Form(...),
    frames: list[UploadFile] = File(...),
):
    ident = normalize_identifier(identifier)
    has_email = "@" in ident
    oauth_entry = None
    if oauth_ticket:
        oauth_entry = _require_oauth_ticket(oauth_ticket, ident)
    else:
        _require_verified_otp(otp_token, ident, "login")

    user = db_manager.db.get_user_by_identifier(ident)
    if not user:
        raise HTTPException(404, "No account found. Sign up instead.")
    if password and user["password_hash"] and not verify_password(password, user["password_hash"]):
        raise HTTPException(401, "Incorrect password.")

    vec = verify_and_embed(token, segments, frames)
    score = float(np.dot(vec, user["embedding"]))
    if score < MATCH_THRESHOLD:
        raise HTTPException(401, "Your face does not match this account.")
    db_manager.db.log_verification(user["id"], ident, "login", True, score)
    if oauth_entry:
        db_manager.db.link_oauth_identity(user["id"], oauth_entry["provider"], oauth_entry["provider_user_id"])
    session = db_manager.db.create_session(user["id"])
    if otp_token:
        with otp_lock:
            email_otps.pop(otp_token, None)
    if oauth_ticket:
        with oauth_lock:
            oauth_tickets.pop(oauth_ticket, None)

    alert_queued = has_email and mailer.is_smtp_configured()
    alert_preview = False
    signed_in_at = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())
    if alert_queued:
        background_tasks.add_task(send_login_alert_safe, ident, user["name"] or "", signed_in_at)
    elif has_email:
        alert_preview = True
        print(f"[DEV SMTP FALLBACK] Sign-in alert for {ident} at {signed_in_at}")
    return {
        "session": session,
        "identifier": ident,
        "name": user["name"] or "",
        "login_alert_sent": alert_queued,
        "login_alert_preview": alert_preview,
    }


@app.post("/api/face-login")
def face_login(
    token: str = Form(...),
    segments: str = Form(...),
    frames: list[UploadFile] = File(...),
    identifier: Optional[str] = Form(None),
):
    """
    Authenticate a user using biometric face recognition and liveness.
    Reuses existing verify_and_embed for liveness (blink, head turns) and AuraFace 512-d embeddings.
    Performs 1:1 matching if identifier is provided, or 1:N biometric search across enrolled templates if omitted.
    """
    vec = verify_and_embed(token, segments, frames)
    matched_user = None
    best_score = 0.0

    if identifier and identifier.strip():
        ident = normalize_identifier(identifier)
        user = db_manager.db.get_user_by_identifier(ident)
        if not user:
            raise HTTPException(404, f"No enrolled biometric account found for '{ident}'.")
        score = float(np.dot(vec, user["embedding"]))
        if score < MATCH_THRESHOLD:
            raise HTTPException(401, f"Face does not match account '{ident}' (similarity {score:.2f} < {MATCH_THRESHOLD}).")
        matched_user = user
        best_score = score
    else:
        all_users = db_manager.db.get_all_users_with_embeddings()
        if not all_users:
            raise HTTPException(404, "No enrolled biometric templates found in database.")

        for u in all_users:
            score = float(np.dot(vec, u["embedding"]))
            if score > best_score:
                best_score = score
                matched_user = u

        if best_score < MATCH_THRESHOLD or not matched_user:
            raise HTTPException(401, f"Authentication failed: Unknown face. Similarity {best_score:.2f} is below threshold {MATCH_THRESHOLD}.")

    db_manager.db.log_verification(matched_user["id"], matched_user["identifier"], "face_login", True, best_score)
    session = db_manager.db.create_session(matched_user["id"])

    return {
        "success": True,
        "session": session,
        "user_id": matched_user["id"],
        "identifier": matched_user["identifier"],
        "name": matched_user.get("name") or "",
        "similarity_score": round(best_score, 4),
        "engine": db_manager.db.get_engine_name()
    }


@app.get("/api/me")
def me(authorization: str = Header(default="")):
    token = authorization.removeprefix("Bearer ").strip()
    user = db_manager.db.get_session_user(token)
    if not user:
        raise HTTPException(401, "Not signed in.")
    return {"identifier": user["identifier"], "name": user["name"] or ""}

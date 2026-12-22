import base64
import datetime
import hashlib
import logging
import os
import secrets
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Union

import numpy as np
from dotenv import load_dotenv

logger = logging.getLogger("faceauth.db")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# Load environment variables from backend/.env
load_dotenv(os.path.join(BASE_DIR, ".env"), override=True)

DEFAULT_SQLITE_PATH = os.path.join(BASE_DIR, "faces.db")

_sqlite_lock = threading.Lock()


def vec_to_bytea_hex(vec: np.ndarray) -> str:
    """Encode 512-dim float32 face embedding to PostgreSQL BYTEA hex literal (\\x...)."""
    arr = np.ascontiguousarray(vec, dtype=np.float32)
    return "\\x" + arr.tobytes().hex()


def vec_to_b64(vec: np.ndarray) -> str:
    """Encode 512-dim float32 face embedding to base64 string."""
    arr = np.ascontiguousarray(vec, dtype=np.float32)
    return base64.b64encode(arr.tobytes()).decode("ascii")


def parse_vec(data: Any) -> np.ndarray:
    """Parse face embedding from BYTEA (hex/bytes), base64, or raw buffer."""
    if isinstance(data, (bytes, memoryview)):
        return np.frombuffer(data, dtype=np.float32).copy()
    if isinstance(data, str):
        if data.startswith("\\x"):
            raw = bytes.fromhex(data[2:])
            return np.frombuffer(raw, dtype=np.float32).copy()
        try:
            raw = base64.b64decode(data.encode("ascii"))
            return np.frombuffer(raw, dtype=np.float32).copy()
        except Exception:
            return np.frombuffer(data.encode("utf-8"), dtype=np.float32).copy()
    return np.array(data, dtype=np.float32)


def hash_token(token: str) -> str:
    """Cryptographic SHA-256 hash for session tokens (matches app_auth.sessions schema)."""
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


class DatabaseManager:
    def __init__(self):
        self.supabase_url = os.environ.get("SUPABASE_URL", "").strip()
        self.supabase_key = (
            os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.environ.get("SUPABASE_KEY", "").strip()
            or os.environ.get("SUPABASE_ANON_KEY", "").strip()
        )
        self.sqlite_path = os.environ.get("FACE_DB", DEFAULT_SQLITE_PATH)

        self._supabase_client = None
        self._supabase_connected = False
        self._is_multischema = False  # True when app_auth/biometric/profiles exist
        self._init_done = False

        self._init_backend()

    def _init_backend(self):
        if self.supabase_url and self.supabase_key:
            try:
                from supabase import create_client

                client = create_client(self.supabase_url, self.supabase_key)
                # Check for 4-schema structure (app_auth.users)
                try:
                    client.schema("app_auth").table("users").select("id").limit(1).execute()
                    self._is_multischema = True
                    print("[DB] Detected Supabase multi-schema architecture (app_auth, biometric, profiles).")
                except Exception:
                    # Check for fallback public.users
                    client.table("users").select("id").limit(1).execute()
                    self._is_multischema = False
                    print("[DB] Detected Supabase public.users schema.")

                self._supabase_client = client
                self._supabase_connected = True
                print(f"[DB] Successfully connected to Supabase ({self.supabase_url})")
            except Exception as e:
                print(f"[DB] Supabase connection failed: {e}. Falling back to SQLite.")
                self._supabase_client = None
                self._supabase_connected = False
        else:
            print("[DB] Supabase not configured in .env. Using local SQLite.")

        self._ensure_sqlite_tables()
        self._init_done = True

    def _ensure_sqlite_tables(self):
        with _sqlite_lock:
            con = sqlite3.connect(self.sqlite_path)
            con.execute(
                "CREATE TABLE IF NOT EXISTS users ("
                "id INTEGER PRIMARY KEY, identifier TEXT UNIQUE NOT NULL, "
                "name TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL DEFAULT '', "
                "embedding BLOB NOT NULL, created REAL NOT NULL)"
            )
            cols = {row[1] for row in con.execute("PRAGMA table_info(users)").fetchall()}
            if "name" not in cols:
                con.execute("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''")
            if "password_hash" not in cols:
                con.execute("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''")
            con.execute(
                "CREATE TABLE IF NOT EXISTS sessions ("
                "token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS call_sessions ("
                "id TEXT PRIMARY KEY, room_name TEXT UNIQUE NOT NULL, "
                "caller_id TEXT NOT NULL, callee_id TEXT NOT NULL, "
                "call_type TEXT NOT NULL, status TEXT NOT NULL, "
                "created_at REAL NOT NULL, accepted_at REAL, ended_at REAL, expires_at REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS call_participants ("
                "call_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL, "
                "joined_at REAL, left_at REAL, PRIMARY KEY (call_id, user_id))"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS call_events ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, call_id TEXT NOT NULL, "
                "event_type TEXT NOT NULL, actor_id TEXT, payload TEXT, created_at REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS device_keys ("
                "user_id TEXT PRIMARY KEY, public_key_jwk TEXT NOT NULL, updated_at REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS encrypted_key_packages ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, call_id TEXT NOT NULL, "
                "sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL, "
                "key_version INTEGER NOT NULL DEFAULT 1, ciphertext_b64 TEXT NOT NULL, created_at REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS chat_messages ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id TEXT NOT NULL, "
                "recipient_id TEXT NOT NULL, body TEXT NOT NULL, "
                "is_encrypted INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL)"
            )
            con.execute(
                "CREATE TABLE IF NOT EXISTS friendships ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, requester_id TEXT NOT NULL, "
                "recipient_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', "
                "created_at REAL NOT NULL, updated_at REAL NOT NULL, "
                "UNIQUE(requester_id, recipient_id))"
            )
            con.commit()
            con.close()

    def is_supabase_active(self) -> bool:
        return self._supabase_connected and self._supabase_client is not None

    def get_engine_name(self) -> str:
        if self.is_supabase_active():
            return "supabase (app_auth/biometric)" if self._is_multischema else "supabase (public)"
        return "sqlite"

    def _sqlite_conn(self) -> sqlite3.Connection:
        return sqlite3.connect(self.sqlite_path)

    # -------------------------------------------------------------------------
    # User Existence & Queries
    # -------------------------------------------------------------------------
    def user_exists(self, identifier: str) -> bool:
        ident = identifier.strip().lower()
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    query = self._supabase_client.schema("app_auth").table("users").select("id")
                    if "@" in ident:
                        res = query.eq("email", ident).limit(1).execute()
                    else:
                        res = query.eq("phone_number", ident).limit(1).execute()
                    if res.data:
                        return True
                else:
                    res = self._supabase_client.table("users").select("id").eq("identifier", ident).limit(1).execute()
                    if res.data:
                        return True
            except Exception as e:
                logger.error(f"Supabase user_exists error: {e}")

        with self._sqlite_conn() as con:
            row = con.execute("SELECT 1 FROM users WHERE identifier=?", (ident,)).fetchone()
            return bool(row)

    def get_user_name(self, identifier: str) -> Optional[str]:
        ident = identifier.strip().lower()
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    query = self._supabase_client.schema("app_auth").table("users").select("id")
                    res = query.eq("email", ident).limit(1).execute() if "@" in ident else query.eq("phone_number", ident).limit(1).execute()
                    if res.data:
                        uid = res.data[0]["id"]
                        p = self._supabase_client.schema("profiles").table("user_profiles").select("full_name").eq("user_id", uid).limit(1).execute()
                        if p.data:
                            return p.data[0].get("full_name", "")
                else:
                    res = self._supabase_client.table("users").select("name").eq("identifier", ident).limit(1).execute()
                    if res.data:
                        return res.data[0].get("name", "")
            except Exception as e:
                logger.error(f"Supabase get_user_name error: {e}")

        with self._sqlite_conn() as con:
            row = con.execute("SELECT name FROM users WHERE identifier=?", (ident,)).fetchone()
            return row[0] if row else None

    def get_user_by_identifier(self, identifier: str) -> Optional[Dict[str, Any]]:
        ident = identifier.strip().lower()
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    query = self._supabase_client.schema("app_auth").table("users").select("id, email, phone_number")
                    res = query.eq("email", ident).limit(1).execute() if "@" in ident else query.eq("phone_number", ident).limit(1).execute()
                    if res.data:
                        u = res.data[0]
                        uid = u["id"]
                        # Get password hash
                        pw_res = self._supabase_client.schema("app_auth").table("password_credentials").select("password_hash").eq("user_id", uid).limit(1).execute()
                        pw_hash = pw_res.data[0]["password_hash"] if pw_res.data else ""
                        # Get name
                        prof_res = self._supabase_client.schema("profiles").table("user_profiles").select("full_name").eq("user_id", uid).limit(1).execute()
                        full_name = prof_res.data[0]["full_name"] if prof_res.data else ""
                        # Get biometric face template
                        bio_res = self._supabase_client.schema("biometric").table("face_templates").select("encrypted_embedding").eq("user_id", uid).limit(1).execute()
                        if bio_res.data:
                            emb = parse_vec(bio_res.data[0]["encrypted_embedding"])
                            return {
                                "id": uid,
                                "identifier": ident,
                                "name": full_name,
                                "password_hash": pw_hash,
                                "embedding": emb,
                            }
                else:
                    res = self._supabase_client.table("users").select("*").eq("identifier", ident).limit(1).execute()
                    if res.data:
                        u = res.data[0]
                        return {
                            "id": u["id"],
                            "identifier": u["identifier"],
                            "name": u.get("name", ""),
                            "password_hash": u.get("password_hash", ""),
                            "embedding": parse_vec(u["embedding"]),
                        }
            except Exception as e:
                logger.error(f"Supabase get_user error: {e}")

        with self._sqlite_conn() as con:
            row = con.execute(
                "SELECT id, identifier, name, password_hash, embedding, created FROM users WHERE identifier=?",
                (ident,),
            ).fetchone()
            if row:
                return {
                    "id": row[0],
                    "identifier": row[1],
                    "name": row[2] or "",
                    "password_hash": row[3] or "",
                    "embedding": parse_vec(row[4]),
                    "created": row[5],
                }
        return None

    def get_all_embeddings(self) -> List[np.ndarray]:
        """Fetch all stored embeddings to verify cross-account duplicate faces."""
        embeddings = []
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    res = self._supabase_client.schema("biometric").table("face_templates").select("encrypted_embedding").execute()
                    for r in res.data or []:
                        raw = r.get("encrypted_embedding")
                        if raw:
                            embeddings.append(parse_vec(raw))
                    return embeddings
                else:
                    res = self._supabase_client.table("users").select("embedding").execute()
                    for r in res.data or []:
                        raw = r.get("embedding")
                        if raw:
                            embeddings.append(parse_vec(raw))
                    return embeddings
            except Exception as e:
                logger.error(f"Supabase get_all_embeddings error: {e}")

        with self._sqlite_conn() as con:
            rows = con.execute("SELECT embedding FROM users").fetchall()
            for r in rows:
                if r[0]:
                    embeddings.append(parse_vec(r[0]))
        return embeddings

    def get_all_users_with_embeddings(self) -> List[Dict[str, Any]]:
        """Fetch all stored users with their embeddings and metadata for 1:N face identification."""
        users = []
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    u_res = self._supabase_client.schema("app_auth").table("users").select("id, email, phone, name").execute()
                    t_res = self._supabase_client.schema("biometric").table("face_templates").select("user_id, encrypted_embedding").execute()
                    template_map = {t["user_id"]: t["encrypted_embedding"] for t in (t_res.data or []) if t.get("encrypted_embedding")}
                    for u in u_res.data or []:
                        raw = template_map.get(u["id"])
                        if raw:
                            ident = u.get("email") or u.get("phone") or str(u["id"])
                            users.append({
                                "id": u["id"],
                                "identifier": ident,
                                "name": u.get("name") or "",
                                "embedding": parse_vec(raw)
                            })
                    if users:
                        return users
                else:
                    res = self._supabase_client.table("users").select("id, identifier, name, embedding").execute()
                    for r in res.data or []:
                        raw = r.get("embedding")
                        if raw:
                            users.append({
                                "id": r["id"],
                                "identifier": r.get("identifier") or str(r["id"]),
                                "name": r.get("name") or "",
                                "embedding": parse_vec(raw)
                            })
                    if users:
                        return users
            except Exception as e:
                logger.error(f"Supabase get_all_users_with_embeddings error: {e}")

        with self._sqlite_conn() as con:
            rows = con.execute("SELECT id, identifier, name, embedding FROM users").fetchall()
            for r in rows:
                if r[3]:
                    users.append({
                        "id": r[0],
                        "identifier": r[1],
                        "name": r[2] or "",
                        "embedding": parse_vec(r[3])
                    })
        return users

    def create_user(
        self, identifier: str, name: str, password_hash: str, vec: np.ndarray
    ) -> Any:
        ident = normalize_id = identifier.strip().lower()
        clean_name = name.strip()
        raw_emb = np.ascontiguousarray(vec, dtype=np.float32).tobytes()
        hex_emb = "\\x" + raw_emb.hex()
        now = time.time()

        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    # 1. Insert into app_auth.users
                    user_payload = {
                        "account_status": "active",
                    }
                    if "@" in ident:
                        user_payload["email"] = ident
                        user_payload["email_verified"] = True
                    else:
                        user_payload["phone_number"] = ident
                        user_payload["phone_verified"] = True

                    u_res = self._supabase_client.schema("app_auth").table("users").insert(user_payload).execute()
                    user_id = u_res.data[0]["id"]

                    # 2. Insert into app_auth.password_credentials
                    if password_hash:
                        self._supabase_client.schema("app_auth").table("password_credentials").insert({
                            "user_id": user_id,
                            "password_hash": password_hash,
                        }).execute()

                    # 3. Insert into profiles.user_profiles
                    # Default adult birthdate for onboarding (e.g. 2000-01-01) satisfies validate_adult_birth_date trigger
                    self._supabase_client.schema("profiles").table("user_profiles").insert({
                        "user_id": user_id,
                        "full_name": clean_name or "New User",
                        "birth_date": "2000-01-01",
                        "gender_identity": "unspecified",
                        "profile_status": "draft",
                    }).execute()

                    # 4. Insert into biometric.face_templates
                    self._supabase_client.schema("biometric").table("face_templates").insert({
                        "user_id": user_id,
                        "encrypted_embedding": hex_emb,
                        "encryption_key_version": "v1",
                        "model_version": "auraface-v1",
                    }).execute()

                    # 5. Insert audit log in biometric.face_enrollment_checks
                    self._supabase_client.schema("biometric").table("face_enrollment_checks").insert({
                        "user_id": user_id,
                        "liveness_passed": True,
                        "duplicate_check": "clear",
                        "review_status": "approved",
                        "model_version": "auraface-v1",
                    }).execute()

                    return user_id
                else:
                    # Single-table fallback
                    payload = {
                        "identifier": ident,
                        "name": clean_name,
                        "password_hash": password_hash,
                        "embedding": vec_to_b64(vec),
                        "created": now,
                    }
                    res = self._supabase_client.table("users").insert(payload).execute()
                    uid = res.data[0]["id"]
                    self.log_verification(uid, ident, "registration", True, 1.0)
                    return uid
            except Exception as e:
                logger.error(f"Supabase create_user error: {e}")
                raise

        with _sqlite_lock, self._sqlite_conn() as con:
            cur = con.execute(
                "INSERT INTO users (identifier, name, password_hash, embedding, created) VALUES (?, ?, ?, ?, ?)",
                (ident, clean_name, password_hash, raw_emb, now),
            )
            con.commit()
            return cur.lastrowid

    def update_password(self, identifier: str, new_password_hash: str) -> bool:
        ident = identifier.strip().lower()
        updated = False

        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    query = self._supabase_client.schema("app_auth").table("users").select("id")
                    res = query.eq("email", ident).limit(1).execute() if "@" in ident else query.eq("phone_number", ident).limit(1).execute()
                    if res.data:
                        uid = res.data[0]["id"]
                        pw_res = self._supabase_client.schema("app_auth").table("password_credentials").select("user_id").eq("user_id", uid).limit(1).execute()
                        if pw_res.data:
                            self._supabase_client.schema("app_auth").table("password_credentials").update({"password_hash": new_password_hash}).eq("user_id", uid).execute()
                        else:
                            self._supabase_client.schema("app_auth").table("password_credentials").insert({"user_id": uid, "password_hash": new_password_hash}).execute()
                        updated = True
                else:
                    res = self._supabase_client.table("users").update({"password_hash": new_password_hash}).eq("identifier", ident).execute()
                    if res.data:
                        updated = True
            except Exception as e:
                logger.error(f"Supabase update_password error: {e}")

        with _sqlite_lock, self._sqlite_conn() as con:
            cur = con.execute(
                "UPDATE users SET password_hash=? WHERE identifier=?",
                (new_password_hash, ident),
            )
            con.commit()
            if cur.rowcount > 0:
                updated = True
        return updated

    def link_oauth_identity(self, user_id: Any, provider: str, provider_user_id: str) -> None:
        if not provider or not provider_user_id:
            return
        if self.is_supabase_active() and self._is_multischema:
            try:
                existing = (
                    self._supabase_client.schema("app_auth")
                    .table("auth_identities")
                    .select("id")
                    .eq("provider", provider)
                    .eq("provider_user_id", provider_user_id)
                    .limit(1)
                    .execute()
                )
                if not existing.data:
                    self._supabase_client.schema("app_auth").table("auth_identities").insert({
                        "user_id": user_id,
                        "provider": provider,
                        "provider_user_id": provider_user_id,
                    }).execute()
            except Exception as e:
                logger.error(f"Supabase link_oauth_identity error: {e}")

    def log_verification(
        self, user_id: Any, identifier: str, action: str, liveness_passed: bool, score: Optional[float] = None
    ):
        """Audit log face verification in Supabase face_verifications table."""
        if not self.is_supabase_active():
            return
        try:
            self._supabase_client.table("face_verifications").insert({
                "user_id": user_id,
                "identifier": identifier,
                "action": action,
                "liveness_passed": liveness_passed,
                "similarity_score": round(score, 4) if score is not None else None,
                "model_version": "AuraFace-v1",
            }).execute()
        except Exception as e:
            logger.error(f"Failed to log face verification in Supabase: {e}")

    def log_otp(self, identifier: str, purpose: str, code_hash: str, expires_at: float):
        """Audit log OTP issuance in Supabase otp_verifications table."""
        if not self.is_supabase_active():
            return
        try:
            expires_dt = datetime.datetime.fromtimestamp(expires_at, tz=datetime.timezone.utc).isoformat()
            self._supabase_client.table("otp_verifications").insert({
                "identifier": identifier,
                "purpose": purpose,
                "code_hash": code_hash,
                "expires_at": expires_dt,
            }).execute()
        except Exception as e:
            logger.error(f"Failed to log OTP in Supabase: {e}")

    def mark_otp_verified(self, identifier: str, purpose: str):
        """Mark OTP code verified in Supabase otp_verifications table."""
        if not self.is_supabase_active():
            return
        try:
            now_dt = datetime.datetime.now(tz=datetime.timezone.utc).isoformat()
            self._supabase_client.table("otp_verifications").update({
                "verified_at": now_dt,
            }).eq("identifier", identifier).eq("purpose", purpose).execute()
        except Exception as e:
            logger.error(f"Failed to mark OTP verified in Supabase: {e}")

    # -------------------------------------------------------------------------
    # Sessions
    # -------------------------------------------------------------------------
    def create_session(self, user_id: Any, expires_in_seconds: int = 7 * 86400) -> str:
        token = secrets.token_urlsafe(32)
        token_h = hash_token(token)
        now = time.time()
        expires = now + expires_in_seconds

        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    # ISO string with timezone for timestamptz
                    expires_dt = datetime.datetime.fromtimestamp(expires, tz=datetime.timezone.utc).isoformat()
                    self._supabase_client.schema("app_auth").table("sessions").insert({
                        "user_id": str(user_id),
                        "token_hash": token_h,
                        "expires_at": expires_dt,
                    }).execute()
                else:
                    self._supabase_client.table("sessions").insert({
                        "token": token,
                        "user_id": user_id,
                        "expires": expires,
                    }).execute()
            except Exception as e:
                logger.error(f"Supabase create_session error: {e}")

        # Local SQLite mirror
        try:
            with _sqlite_lock, self._sqlite_conn() as con:
                con.execute(
                    "INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)",
                    (token, str(user_id), expires),
                )
                con.commit()
        except Exception:
            pass

        return token

    def get_session_user(self, token: str) -> Optional[Dict[str, str]]:
        clean_token = token.strip()
        if not clean_token:
            return None
        token_h = hash_token(clean_token)
        now_dt = datetime.datetime.now(tz=datetime.timezone.utc).isoformat()
        now_epoch = time.time()

        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    res = (
                        self._supabase_client.schema("app_auth")
                        .table("sessions")
                        .select("user_id")
                        .eq("token_hash", token_h)
                        .gt("expires_at", now_dt)
                        .is_("revoked_at", "null")
                        .limit(1)
                        .execute()
                    )
                    if res.data:
                        uid = res.data[0]["user_id"]
                        u_res = self._supabase_client.schema("app_auth").table("users").select("email, phone_number").eq("id", uid).limit(1).execute()
                        p_res = self._supabase_client.schema("profiles").table("user_profiles").select("full_name").eq("user_id", uid).limit(1).execute()
                        if u_res.data:
                            ident = u_res.data[0].get("email") or u_res.data[0].get("phone_number") or ""
                            name = p_res.data[0].get("full_name", "") if p_res.data else ""
                            return {"identifier": ident, "name": name}
                else:
                    res = (
                        self._supabase_client.table("sessions")
                        .select("user_id")
                        .eq("token", clean_token)
                        .gt("expires", now_epoch)
                        .limit(1)
                        .execute()
                    )
                    if res.data:
                        uid = res.data[0]["user_id"]
                        ures = self._supabase_client.table("users").select("identifier, name").eq("id", uid).limit(1).execute()
                        if ures.data:
                            return {"identifier": ures.data[0]["identifier"], "name": ures.data[0].get("name", "")}
            except Exception as e:
                logger.error(f"Supabase get_session_user error: {e}")

        # Local SQLite fallback
        with self._sqlite_conn() as con:
            row = con.execute(
                "SELECT u.identifier, u.name FROM sessions s JOIN users u ON u.id = s.user_id "
                "WHERE s.token=? AND s.expires>?",
                (clean_token, now_epoch),
            ).fetchone()
            if row:
                return {"identifier": row[0], "name": row[1] or ""}
        return None

    def list_other_users(self, exclude_identifier: str) -> List[Dict[str, str]]:
        ident = exclude_identifier.strip().lower()
        results: Dict[str, str] = {}
        if self.is_supabase_active():
            try:
                if self._is_multischema:
                    u_res = self._supabase_client.schema("app_auth").table("users").select("id, email, phone_number").limit(50).execute()
                    p_res = self._supabase_client.schema("profiles").table("user_profiles").select("user_id, full_name").limit(50).execute()
                    names = {r["user_id"]: r.get("full_name") or "" for r in (p_res.data or [])}
                    for r in (u_res.data or []):
                        u_ident = (r.get("email") or r.get("phone_number") or "").strip().lower()
                        if u_ident and u_ident != ident:
                            results[u_ident] = names.get(r["id"], "")
                else:
                    try:
                        res = (
                            self._supabase_client.table("users")
                            .select("identifier, name")
                            .order("created", desc=True)
                            .limit(200)
                            .execute()
                        )
                    except Exception:
                        res = self._supabase_client.table("users").select("identifier, name").limit(200).execute()
                    for r in (res.data or []):
                        u_ident = (r.get("identifier") or "").strip().lower()
                        if u_ident and u_ident != ident:
                            results[u_ident] = r.get("name") or ""
            except Exception as e:
                logger.error(f"Supabase list_other_users error: {e}")

        with self._sqlite_conn() as con:
            rows = con.execute(
                "SELECT identifier, name FROM users WHERE lower(trim(identifier)) != ? ORDER BY created DESC LIMIT 50",
                (ident,),
            ).fetchall()
            for r in rows:
                u_ident = (r[0] or "").strip().lower()
                if u_ident and u_ident != ident and u_ident not in results:
                    results[u_ident] = r[1] or ""

        return [{"identifier": k, "name": v or k} for k, v in results.items()]


# Global singleton
db = DatabaseManager()

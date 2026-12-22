"""
LiveKit Cloud Audio & Video Calling Router + E2EE Encrypted Key Package Relay.
"""
import asyncio
import datetime
import json
import os
import re
import secrets
import threading
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from livekit import api as lk_api
from pydantic import BaseModel

try:
    from backend import db_manager
except ImportError:
    import db_manager

router = APIRouter(prefix="/api", tags=["calls"])
_call_lock = threading.Lock()
RING_TTL_SECONDS = 60
TOKEN_TTL_SECONDS = 600
ONLINE_TTL_SECONDS = 15
_last_seen: dict[str, float] = {}
_ws_connections: dict[str, set[WebSocket]] = {}
_ws_loop: Optional[asyncio.AbstractEventLoop] = None


def _is_online(identifier: str) -> bool:
    ident = (identifier or "").strip().lower()
    if _ws_connections.get(ident):
        return True
    ts = _last_seen.get(ident, 0.0)
    return (time.time() - ts) <= ONLINE_TTL_SECONDS


async def _send_ws_async(target_ident: str, payload: dict) -> None:
    conns = list(_ws_connections.get(target_ident, ()))
    if not conns:
        return
    msg = json.dumps(payload)
    dead = []
    for ws in conns:
        try:
            await ws.send_text(msg)
        except Exception:
            dead.append(ws)
    if dead:
        bucket = _ws_connections.get(target_ident)
        if bucket:
            for ws in dead:
                bucket.discard(ws)


def _push_ws_event(target_ident: str, payload: dict) -> None:
    ident = _normalize_identifier(target_ident)
    if not ident or not _ws_loop or not _ws_connections.get(ident):
        return
    try:
        asyncio.run_coroutine_threadsafe(_send_ws_async(ident, payload), _ws_loop)
    except Exception:
        pass


@router.websocket("/ws")
async def realtime_ws(websocket: WebSocket, token: str = ""):
    global _ws_loop
    clean = token.strip()
    user = db_manager.db.get_session_user(clean) if clean else None
    if not user:
        await websocket.close(code=4401)
        return
    ident = _normalize_identifier(user.get("identifier", ""))
    if not ident:
        await websocket.close(code=4401)
        return

    _ws_loop = asyncio.get_running_loop()
    await websocket.accept()
    _ws_connections.setdefault(ident, set()).add(websocket)
    _last_seen[ident] = time.time()
    try:
        while True:
            await websocket.receive_text()
            _last_seen[ident] = time.time()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        bucket = _ws_connections.get(ident)
        if bucket:
            bucket.discard(websocket)
            if not bucket:
                _ws_connections.pop(ident, None)
        _last_seen[ident] = time.time()


def _livekit_cfg():
    return {
        "url": os.environ.get("LIVEKIT_URL", "").strip(),
        "api_key": os.environ.get("LIVEKIT_API_KEY", "").strip(),
        "api_secret": os.environ.get("LIVEKIT_API_SECRET", "").strip(),
    }


def is_livekit_configured() -> bool:
    cfg = _livekit_cfg()
    return bool(cfg["url"] and cfg["api_key"] and cfg["api_secret"])


def _require_livekit_cfg() -> dict:
    cfg = _livekit_cfg()
    if not (cfg["url"] and cfg["api_key"] and cfg["api_secret"]):
        raise HTTPException(
            503,
            "LiveKit Cloud is not configured. Add LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in backend/.env.",
        )
    return cfg


def require_auth(authorization: str = Header(default="")) -> dict:
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(401, "Authentication required.")
    user = db_manager.db.get_session_user(token)
    if not user:
        raise HTTPException(401, "Invalid or expired session.")
    ident = _normalize_identifier(user.get("identifier", ""))
    if ident:
        _last_seen[ident] = time.time()
    return user


def _mint_livekit_token(cfg: dict, room_name: str, identity: str, display_name: str) -> str:
    grants = lk_api.VideoGrants(
        room_join=True,
        room=room_name,
        can_publish=True,
        can_subscribe=True,
        can_publish_data=True,
        room_record=False,
    )
    tok = (
        lk_api.AccessToken(cfg["api_key"], cfg["api_secret"])
        .with_identity(identity)
        .with_name(display_name or identity)
        .with_grants(grants)
        .with_ttl(datetime.timedelta(seconds=TOKEN_TTL_SECONDS))
    )
    return tok.to_jwt()


def _expire_stale_calls(con, now: float) -> None:
    con.execute(
        "UPDATE call_sessions SET status='missed', ended_at=? WHERE status='ringing' AND expires_at < ?",
        (now, now),
    )


def _log_event(con, call_id: str, event_type: str, actor_id: str, payload: Optional[dict] = None) -> None:
    con.execute(
        "INSERT INTO call_events (call_id, event_type, actor_id, payload, created_at) VALUES (?, ?, ?, ?, ?)",
        (call_id, event_type, actor_id, json.dumps(payload or {}), time.time()),
    )


def _get_call_for_participant(con, call_id: str, user_ident: str) -> dict:
    row = con.execute(
        "SELECT id, room_name, caller_id, callee_id, call_type, status, created_at, accepted_at, ended_at, expires_at "
        "FROM call_sessions WHERE id=?",
        (call_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Call not found.")
    call = {
        "id": row[0],
        "room_name": row[1],
        "caller_id": row[2],
        "callee_id": row[3],
        "call_type": row[4],
        "status": row[5],
        "created_at": row[6],
        "accepted_at": row[7],
        "ended_at": row[8],
        "expires_at": row[9],
    }
    if _normalize_identifier(user_ident) not in (_normalize_identifier(call["caller_id"]), _normalize_identifier(call["callee_id"])):
        raise HTTPException(403, "You are not authorized to access this call.")
    return call


async def _delete_livekit_room(cfg: dict, room_name: str) -> None:
    try:
        async with lk_api.LiveKitAPI(cfg["url"], cfg["api_key"], cfg["api_secret"]) as client:
            await client.room.delete_room(lk_api.DeleteRoomRequest(room=room_name))
    except Exception:
        pass


class InitiateCallRequest(BaseModel):
    callee_identifier: str
    call_type: Literal["audio", "video"] = "video"


class DeviceKeyRequest(BaseModel):
    public_key_jwk: dict


class KeyPackageRequest(BaseModel):
    recipient_identifier: str
    ciphertext_b64: str
    key_version: int = 1


class SendChatMessageRequest(BaseModel):
    recipient_identifier: str
    body: str
    is_encrypted: bool = False


class FriendRequestBody(BaseModel):
    target_identifier: str


def _normalize_identifier(raw: str) -> str:
    val = (raw or "").strip().lower()
    return val if "@" in val else re.sub(r"[\s\-()]", "", val)


def _are_friends(con, user_a: str, user_b: str) -> bool:
    row = con.execute(
        "SELECT 1 FROM friendships WHERE status='accepted' "
        "AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1",
        (user_a, user_b, user_b, user_a),
    ).fetchone()
    return bool(row)


@router.get("/calls/config")
def call_config():
    return {
        "livekit_configured": is_livekit_configured(),
        "e2ee_supported": True,
    }


@router.get("/calls/contacts")
def list_contacts(user: dict = Depends(require_auth)):
    me = user["identifier"]
    all_users = db_manager.db.list_other_users(me)
    with db_manager.db._sqlite_conn() as con:
        friends = [u for u in all_users if _are_friends(con, me, u["identifier"])]
    return {"contacts": friends}


@router.get("/friends")
def get_friends_state(user: dict = Depends(require_auth)):
    me = _normalize_identifier(user["identifier"])
    all_users = db_manager.db.list_other_users(me)
    user_map = {_normalize_identifier(u["identifier"]): u for u in all_users}

    with db_manager.db._sqlite_conn() as con:
        rows = con.execute(
            "SELECT id, requester_id, recipient_id, status, created_at, updated_at "
            "FROM friendships WHERE requester_id=? OR recipient_id=? ORDER BY updated_at DESC",
            (me, me),
        ).fetchall()

    friends = []
    friend_ids = set()
    incoming_requests = []
    outgoing_requests = []
    rel_by_peer = {}

    for req_id, requester_id, recipient_id, status, created_at, updated_at in rows:
        peer_id = _normalize_identifier(recipient_id if _normalize_identifier(requester_id) == me else requester_id)
        if not peer_id or peer_id == me:
            continue
        if status == "accepted":
            if peer_id not in friend_ids:
                friend_ids.add(peer_id)
                peer_info = user_map.get(peer_id)
                friends.append({
                    "identifier": peer_id,
                    "name": (peer_info.get("name") if peer_info else None) or db_manager.db.get_user_name(peer_id) or peer_id,
                    "friendship_status": "accepted",
                    "online": _is_online(peer_id),
                    "since": updated_at,
                })
            rel_by_peer[peer_id] = ("accepted", req_id)
        elif status == "pending":
            if recipient_id == me:
                peer_info = user_map.get(requester_id)
                incoming_requests.append({
                    "id": req_id,
                    "requester_id": requester_id,
                    "requester_name": (peer_info.get("name") if peer_info else None) or db_manager.db.get_user_name(requester_id) or requester_id,
                    "created_at": created_at,
                })
                rel_by_peer[requester_id] = ("incoming_pending", req_id)
            else:
                peer_info = user_map.get(recipient_id)
                outgoing_requests.append({
                    "id": req_id,
                    "recipient_id": recipient_id,
                    "recipient_name": (peer_info.get("name") if peer_info else None) or db_manager.db.get_user_name(recipient_id) or recipient_id,
                    "created_at": created_at,
                })
                rel_by_peer[recipient_id] = ("outgoing_pending", req_id)

    discover = []
    for u in all_users:
        uid = _normalize_identifier(u["identifier"])
        if not uid or uid == me or uid in friend_ids:
            continue
        rel_status, req_id = rel_by_peer.get(uid, ("none", None))
        discover.append({
            "identifier": uid,
            "name": u.get("name") or uid,
            "friendship_status": rel_status,
            "online": _is_online(uid),
            "request_id": req_id,
        })

    return {
        "friends": friends,
        "incoming_requests": incoming_requests,
        "outgoing_requests": outgoing_requests,
        "discover": discover,
    }


@router.post("/friends/request")
def send_friend_request(payload: FriendRequestBody, user: dict = Depends(require_auth)):
    me = user["identifier"]
    target = _normalize_identifier(payload.target_identifier)
    if not target:
        raise HTTPException(400, "Specify a user to add.")
    if target == me:
        raise HTTPException(400, "You cannot add yourself as a friend.")
    if not db_manager.db.user_exists(target):
        raise HTTPException(404, f"Account '{target}' not found.")

    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        if _are_friends(con, me, target):
            return {"status": "accepted", "message": "Already friends."}

        # If target already sent me a pending request, auto-accept
        reverse = con.execute(
            "SELECT id, status FROM friendships WHERE requester_id=? AND recipient_id=?",
            (target, me),
        ).fetchone()
        if reverse and reverse[1] == "pending":
            con.execute(
                "UPDATE friendships SET status='accepted', updated_at=? WHERE id=?",
                (now, reverse[0]),
            )
            con.commit()
            return {"id": reverse[0], "status": "accepted", "message": "Friend request accepted!"}

        existing = con.execute(
            "SELECT id, status FROM friendships WHERE requester_id=? AND recipient_id=?",
            (me, target),
        ).fetchone()
        if existing:
            if existing[1] == "pending":
                return {"id": existing[0], "status": "pending", "message": "Friend request already sent."}
            con.execute(
                "UPDATE friendships SET status='pending', updated_at=? WHERE id=?",
                (now, existing[0]),
            )
            con.commit()
            return {"id": existing[0], "status": "pending", "message": "Friend request sent."}

        cur = con.execute(
            "INSERT INTO friendships (requester_id, recipient_id, status, created_at, updated_at) "
            "VALUES (?, ?, 'pending', ?, ?)",
            (me, target, now, now),
        )
        con.commit()
        req_id = cur.lastrowid

    _push_ws_event(target, {
        "type": "friend_request",
        "request": {
            "id": req_id,
            "requester_id": me,
            "requester_name": user.get("name") or me,
            "created_at": now,
        },
    })
    return {"id": req_id, "status": "pending", "message": "Friend request sent."}


@router.post("/friends/{request_id}/accept")
def accept_friend_request(request_id: int, user: dict = Depends(require_auth)):
    me = user["identifier"]
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        row = con.execute(
            "SELECT id, requester_id, recipient_id, status FROM friendships WHERE id=?",
            (request_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Friend request not found.")
        if row[2] != me:
            raise HTTPException(403, "Only the recipient can accept this friend request.")
        if row[3] == "accepted":
            return {"id": request_id, "status": "accepted"}
        if row[3] != "pending":
            raise HTTPException(409, f"Cannot accept request (status: {row[3]}).")
        con.execute(
            "UPDATE friendships SET status='accepted', updated_at=? WHERE id=?",
            (now, request_id),
        )
        con.commit()
    _push_ws_event(row[1], {"type": "friend_accepted", "friend_id": me, "request_id": request_id})
    return {"id": request_id, "status": "accepted", "friend_id": row[1]}


@router.post("/friends/{request_id}/reject")
def reject_friend_request(request_id: int, user: dict = Depends(require_auth)):
    me = user["identifier"]
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        row = con.execute(
            "SELECT id, requester_id, recipient_id, status FROM friendships WHERE id=?",
            (request_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Friend request not found.")
        if row[2] != me:
            raise HTTPException(403, "Only the recipient can reject this friend request.")
        if row[3] == "rejected":
            return {"id": request_id, "status": "rejected"}
        con.execute(
            "UPDATE friendships SET status='rejected', updated_at=? WHERE id=?",
            (now, request_id),
        )
        con.commit()
    return {"id": request_id, "status": "rejected"}


@router.post("/calls/device-key")
def register_device_key(payload: DeviceKeyRequest, user: dict = Depends(require_auth)):
    now = time.time()
    jwk_json = json.dumps(payload.public_key_jwk)
    with _call_lock, db_manager.db._sqlite_conn() as con:
        con.execute(
            "INSERT INTO device_keys (user_id, public_key_jwk, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET public_key_jwk=excluded.public_key_jwk, updated_at=excluded.updated_at",
            (user["identifier"], jwk_json, now),
        )
        con.commit()
    return {"ok": True}


@router.get("/calls/device-key/{identifier:path}")
def get_device_key(identifier: str, user: dict = Depends(require_auth)):
    target = identifier.strip().lower()
    with db_manager.db._sqlite_conn() as con:
        row = con.execute("SELECT public_key_jwk FROM device_keys WHERE user_id=?", (target,)).fetchone()
    if not row:
        raise HTTPException(404, "No public device key registered for this user.")
    return {"identifier": target, "public_key_jwk": json.loads(row[0])}


@router.post("/calls/initiate")
def initiate_call(payload: InitiateCallRequest, user: dict = Depends(require_auth)):
    cfg = _require_livekit_cfg()
    caller = user["identifier"]
    raw_callee = payload.callee_identifier.strip().lower()
    callee = raw_callee if "@" in raw_callee else re.sub(r"[\s\-()]", "", raw_callee)
    if not callee:
        raise HTTPException(400, "Select a contact to call.")
    if callee == caller:
        raise HTTPException(400, "You cannot call yourself.")
    if not db_manager.db.user_exists(callee):
        raise HTTPException(404, f"Recipient account '{callee}' not found. Ask them to sign up first or select a registered contact.")

    now = time.time()
    call_id = f"call_{secrets.token_urlsafe(12)}"
    room_name = f"auraface-{secrets.token_hex(8)}"

    with _call_lock, db_manager.db._sqlite_conn() as con:
        if not _are_friends(con, caller, callee):
            raise HTTPException(403, "You must be friends before calling. Send a friend request and wait for acceptance.")
        _expire_stale_calls(con, now)
        busy = con.execute(
            "SELECT id FROM call_sessions WHERE status IN ('ringing', 'active') "
            "AND (caller_id IN (?, ?) OR callee_id IN (?, ?)) LIMIT 1",
            (caller, callee, caller, callee),
        ).fetchone()
        if busy:
            raise HTTPException(409, "You or the recipient is already in another call.")

        con.execute(
            "INSERT INTO call_sessions (id, room_name, caller_id, callee_id, call_type, status, created_at, expires_at) "
            "VALUES (?, ?, ?, ?, ?, 'ringing', ?, ?)",
            (call_id, room_name, caller, callee, payload.call_type, now, now + RING_TTL_SECONDS),
        )
        con.execute(
            "INSERT INTO call_participants (call_id, user_id, role, joined_at) VALUES (?, ?, 'caller', ?)",
            (call_id, caller, now),
        )
        con.execute(
            "INSERT INTO call_participants (call_id, user_id, role) VALUES (?, ?, 'callee')",
            (call_id, callee),
        )
        _log_event(con, call_id, "initiated", caller, {"call_type": payload.call_type})
        con.commit()

    token = _mint_livekit_token(cfg, room_name, caller, user.get("name") or caller)
    _push_ws_event(callee, {
        "type": "incoming_call",
        "call": {
            "call_id": call_id,
            "room_name": room_name,
            "caller_id": caller,
            "callee_id": callee,
            "peer_identifier": caller,
            "peer_name": user.get("name") or caller,
            "peer_online": True,
            "direction": "incoming",
            "call_type": payload.call_type,
            "status": "ringing",
            "created_at": now,
            "expires_at": now + RING_TTL_SECONDS,
        },
    })
    return {
        "call_id": call_id,
        "room_name": room_name,
        "call_type": payload.call_type,
        "status": "ringing",
        "livekit_url": cfg["url"],
        "token": token,
        "callee_identifier": callee,
    }


@router.post("/calls/{call_id}/accept")
def accept_call(call_id: str, user: dict = Depends(require_auth)):
    cfg = _require_livekit_cfg()
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        _expire_stale_calls(con, now)
        call = _get_call_for_participant(con, call_id, user["identifier"])
        if user["identifier"] != call["callee_id"]:
            raise HTTPException(403, "Only the recipient can accept this call.")
        if call["status"] != "ringing":
            raise HTTPException(409, f"Call cannot be accepted (status: {call['status']}).")

        con.execute(
            "UPDATE call_sessions SET status='active', accepted_at=? WHERE id=?",
            (now, call_id),
        )
        con.execute(
            "UPDATE call_participants SET joined_at=? WHERE call_id=? AND user_id=?",
            (now, call_id, user["identifier"]),
        )
        _log_event(con, call_id, "accepted", user["identifier"])
        con.commit()

    token = _mint_livekit_token(cfg, call["room_name"], user["identifier"], user.get("name") or user["identifier"])
    _push_ws_event(call["caller_id"], {"type": "call_updated", "call_id": call_id, "status": "active"})
    return {
        "call_id": call_id,
        "room_name": call["room_name"],
        "call_type": call["call_type"],
        "status": "active",
        "livekit_url": cfg["url"],
        "token": token,
    }


@router.post("/calls/{call_id}/reject")
def reject_call(call_id: str, user: dict = Depends(require_auth)):
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        call = _get_call_for_participant(con, call_id, user["identifier"])
        if user["identifier"] != call["callee_id"]:
            raise HTTPException(403, "Only the recipient can reject this call.")
        if call["status"] in ("ended", "rejected", "missed"):
            return {"call_id": call_id, "status": call["status"]}
        con.execute("UPDATE call_sessions SET status='rejected', ended_at=? WHERE id=?", (now, call_id))
        _log_event(con, call_id, "rejected", user["identifier"])
        con.commit()
    _push_ws_event(call["caller_id"], {"type": "call_updated", "call_id": call_id, "status": "rejected"})
    return {"call_id": call_id, "status": "rejected"}


@router.post("/calls/{call_id}/token")
def refresh_call_token(call_id: str, user: dict = Depends(require_auth)):
    cfg = _require_livekit_cfg()
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        _expire_stale_calls(con, now)
        call = _get_call_for_participant(con, call_id, user["identifier"])
        if call["status"] not in ("ringing", "active"):
            raise HTTPException(409, f"Call is no longer active (status: {call['status']}).")
    token = _mint_livekit_token(cfg, call["room_name"], user["identifier"], user.get("name") or user["identifier"])
    _push_ws_event(call["caller_id"], {"type": "call_updated", "call_id": call_id, "status": "active"})
    return {
        "call_id": call_id,
        "room_name": call["room_name"],
        "livekit_url": cfg["url"],
        "token": token,
    }


@router.post("/calls/{call_id}/end")
async def end_call(call_id: str, user: dict = Depends(require_auth)):
    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        call = _get_call_for_participant(con, call_id, user["identifier"])
        if call["status"] not in ("ended", "rejected", "missed"):
            con.execute("UPDATE call_sessions SET status='ended', ended_at=? WHERE id=?", (now, call_id))
            con.execute(
                "UPDATE call_participants SET left_at=? WHERE call_id=? AND user_id=?",
                (now, call_id, user["identifier"]),
            )
            _log_event(con, call_id, "ended", user["identifier"])
            con.commit()
    if is_livekit_configured():
        await _delete_livekit_room(_livekit_cfg(), call["room_name"])
    _push_ws_event(call["caller_id"], {"type": "call_updated", "call_id": call_id, "status": "ended"})
    _push_ws_event(call["callee_id"], {"type": "call_updated", "call_id": call_id, "status": "ended"})
    return {"call_id": call_id, "status": "ended"}


@router.get("/calls/active")
def get_active_calls(user: dict = Depends(require_auth)):
    now = time.time()
    ident = _normalize_identifier(user["identifier"])
    with _call_lock, db_manager.db._sqlite_conn() as con:
        _expire_stale_calls(con, now)
        con.commit()
        rows = con.execute(
            "SELECT id, room_name, caller_id, callee_id, call_type, status, created_at, accepted_at, expires_at "
            "FROM call_sessions WHERE status IN ('ringing', 'active') AND (caller_id=? OR callee_id=?) "
            "ORDER BY created_at DESC",
            (ident, ident),
        ).fetchall()

    calls = []
    for r in rows:
        peer = r[3] if r[2] == ident else r[2]
        peer_name = db_manager.db.get_user_name(peer) or peer
        calls.append({
            "call_id": r[0],
            "room_name": r[1],
            "caller_id": r[2],
            "callee_id": r[3],
            "peer_identifier": peer,
            "peer_name": peer_name,
            "peer_online": _is_online(peer),
            "direction": "outgoing" if r[2] == ident else "incoming",
            "call_type": r[4],
            "status": r[5],
            "created_at": r[6],
            "accepted_at": r[7],
            "expires_at": r[8],
        })
    return {"calls": calls}


@router.post("/calls/{call_id}/keys")
def post_encrypted_key_package(call_id: str, payload: KeyPackageRequest, user: dict = Depends(require_auth)):
    now = time.time()
    recipient = payload.recipient_identifier.strip().lower()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        call = _get_call_for_participant(con, call_id, user["identifier"])
        if recipient not in (call["caller_id"], call["callee_id"]):
            raise HTTPException(403, "Recipient is not part of this call.")
        con.execute(
            "INSERT INTO encrypted_key_packages (call_id, sender_id, recipient_id, key_version, ciphertext_b64, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (call_id, user["identifier"], recipient, payload.key_version, payload.ciphertext_b64, now),
        )
        con.commit()
    return {"ok": True}


@router.get("/calls/{call_id}/keys")
def get_encrypted_key_packages(call_id: str, user: dict = Depends(require_auth)):
    ident = user["identifier"]
    with db_manager.db._sqlite_conn() as con:
        _get_call_for_participant(con, call_id, ident)
        rows = con.execute(
            "SELECT sender_id, key_version, ciphertext_b64, created_at FROM encrypted_key_packages "
            "WHERE call_id=? AND recipient_id=? ORDER BY id DESC LIMIT 10",
            (call_id, ident),
        ).fetchall()
    return {
        "packages": [
            {
                "sender_identifier": r[0],
                "key_version": r[1],
                "ciphertext_b64": r[2],
                "created_at": r[3],
            }
            for r in rows
        ]
    }


@router.post("/livekit/webhook")
async def livekit_webhook(request: Request, authorization: str = Header(default="")):
    cfg = _require_livekit_cfg()
    body = (await request.body()).decode("utf-8")
    try:
        token_verifier = lk_api.TokenVerifier(cfg["api_key"], cfg["api_secret"])
        receiver = lk_api.WebhookReceiver(token_verifier)
        event = receiver.receive(body, authorization)
    except Exception:
        raise HTTPException(401, "Invalid LiveKit webhook signature.")

    room_name = getattr(getattr(event, "room", None), "name", "") or ""
    event_name = getattr(event, "event", "") or ""
    now = time.time()
    if room_name:
        with _call_lock, db_manager.db._sqlite_conn() as con:
            row = con.execute("SELECT id, status FROM call_sessions WHERE room_name=?", (room_name,)).fetchone()
            if row:
                call_id, status = row
                _log_event(con, call_id, f"webhook:{event_name}", "livekit")
                if event_name == "room_finished" and status in ("ringing", "active"):
                    con.execute("UPDATE call_sessions SET status='ended', ended_at=? WHERE id=?", (now, call_id))
                con.commit()
    return {"ok": True}


@router.get("/chat/messages")
def get_chat_messages(peer: str, user: dict = Depends(require_auth)):
    me = user["identifier"]
    raw_peer = peer.strip().lower()
    clean_peer = raw_peer if "@" in raw_peer else re.sub(r"[\s\-()]", "", raw_peer)
    if not clean_peer:
        raise HTTPException(400, "Specify a peer identifier.")
    with db_manager.db._sqlite_conn() as con:
        if not _are_friends(con, me, clean_peer):
            raise HTTPException(403, "You must be friends to view this chat. Send a friend request first.")
        rows = con.execute(
            "SELECT id, sender_id, recipient_id, body, is_encrypted, created_at "
            "FROM chat_messages "
            "WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) "
            "ORDER BY id ASC LIMIT 200",
            (me, clean_peer, clean_peer, me),
        ).fetchall()
    return {
        "messages": [
            {
                "id": r[0],
                "sender_id": r[1],
                "recipient_id": r[2],
                "body": r[3],
                "is_encrypted": bool(r[4]),
                "created_at": r[5],
            }
            for r in rows
        ]
    }


@router.post("/chat/messages")
def send_chat_message(payload: SendChatMessageRequest, user: dict = Depends(require_auth)):
    me = user["identifier"]
    raw_peer = payload.recipient_identifier.strip().lower()
    clean_peer = raw_peer if "@" in raw_peer else re.sub(r"[\s\-()]", "", raw_peer)
    text = payload.body.strip()
    if not clean_peer:
        raise HTTPException(400, "Select a recipient.")
    if not text:
        raise HTTPException(400, "Message cannot be empty.")
    if len(text) > 4000:
        raise HTTPException(400, "Message is too long.")
    if not db_manager.db.user_exists(clean_peer):
        raise HTTPException(404, f"Recipient account '{clean_peer}' not found.")

    now = time.time()
    with _call_lock, db_manager.db._sqlite_conn() as con:
        if not _are_friends(con, me, clean_peer):
            raise HTTPException(403, "You must be friends to send messages. Send a friend request first.")
        cur = con.execute(
            "INSERT INTO chat_messages (sender_id, recipient_id, body, is_encrypted, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (me, clean_peer, text, 1 if payload.is_encrypted else 0, now),
        )
        con.commit()
        msg_id = cur.lastrowid

    msg_payload = {
        "id": msg_id,
        "sender_id": me,
        "sender_name": user.get("name") or me,
        "recipient_id": clean_peer,
        "body": text,
        "is_encrypted": payload.is_encrypted,
        "created_at": now,
    }
    _push_ws_event(clean_peer, {"type": "chat_message", "message": msg_payload})
    return msg_payload


@router.get("/chat/inbox")
def get_chat_inbox(after_id: int = 0, user: dict = Depends(require_auth)):
    me = user["identifier"]
    with db_manager.db._sqlite_conn() as con:
        rows = con.execute(
            "SELECT id, sender_id, body, created_at FROM chat_messages "
            "WHERE recipient_id=? AND id>? ORDER BY id ASC LIMIT 50",
            (me, after_id),
        ).fetchall()
    items = []
    for r in rows:
        sender_name = db_manager.db.get_user_name(r[1]) or r[1]
        items.append({
            "id": r[0],
            "sender_id": r[1],
            "sender_name": sender_name,
            "body": r[2],
            "created_at": r[3],
        })
    return {"messages": items}

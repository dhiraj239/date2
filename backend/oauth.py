"""
Real OAuth 2.0 / OpenID Connect helpers for Google, Apple, and Facebook.
"""
import json
import os
import time
from typing import Any, Dict, Optional
from urllib.parse import urlencode

import jwt
import requests


class OAuthConfigError(RuntimeError):
    """Raised when an OAuth provider's client credentials are missing."""


class OAuthExchangeError(RuntimeError):
    """Raised when exchanging an OAuth authorization code fails."""


def get_configured_providers() -> Dict[str, bool]:
    return {
        "google": bool(
            os.environ.get("GOOGLE_CLIENT_ID", "").strip()
            and os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
        ),
        "apple": bool(
            os.environ.get("APPLE_CLIENT_ID", "").strip()
            and (
                os.environ.get("APPLE_CLIENT_SECRET", "").strip()
                or (
                    os.environ.get("APPLE_TEAM_ID", "").strip()
                    and os.environ.get("APPLE_KEY_ID", "").strip()
                    and os.environ.get("APPLE_PRIVATE_KEY", "").strip()
                )
            )
        ),
        "facebook": bool(
            os.environ.get("FACEBOOK_CLIENT_ID", "").strip()
            and os.environ.get("FACEBOOK_CLIENT_SECRET", "").strip()
        ),
    }


def _apple_client_secret(client_id: str) -> str:
    static_secret = os.environ.get("APPLE_CLIENT_SECRET", "").strip()
    if static_secret:
        return static_secret
    team_id = os.environ.get("APPLE_TEAM_ID", "").strip()
    key_id = os.environ.get("APPLE_KEY_ID", "").strip()
    private_key = os.environ.get("APPLE_PRIVATE_KEY", "").replace("\\n", "\n").strip()
    if not (team_id and key_id and private_key):
        raise OAuthConfigError(
            "Apple sign-in is not configured. Set APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY in backend/.env."
        )
    now = int(time.time())
    headers = {"kid": key_id, "alg": "ES256"}
    payload = {
        "iss": team_id,
        "iat": now,
        "exp": now + 300,
        "aud": "https://appleid.apple.com",
        "sub": client_id,
    }
    return jwt.encode(payload, private_key, algorithm="ES256", headers=headers)


def build_authorize_url(provider: str, redirect_uri: str, state: str) -> str:
    if provider == "google":
        client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
        if not (client_id and client_secret):
            raise OAuthConfigError(
                "Google sign-in is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env."
            )
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
        return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"

    if provider == "facebook":
        client_id = os.environ.get("FACEBOOK_CLIENT_ID", "").strip()
        client_secret = os.environ.get("FACEBOOK_CLIENT_SECRET", "").strip()
        if not (client_id and client_secret):
            raise OAuthConfigError(
                "Facebook sign-in is not configured. Add FACEBOOK_CLIENT_ID and FACEBOOK_CLIENT_SECRET in backend/.env."
            )
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "state": state,
            "scope": "email,public_profile",
            "response_type": "code",
        }
        return f"https://www.facebook.com/v19.0/dialog/oauth?{urlencode(params)}"

    if provider == "apple":
        client_id = os.environ.get("APPLE_CLIENT_ID", "").strip()
        if not client_id or not get_configured_providers()["apple"]:
            raise OAuthConfigError(
                "Apple sign-in is not configured. Add APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY in backend/.env."
            )
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "response_mode": "form_post",
            "scope": "name email",
            "state": state,
        }
        return f"https://appleid.apple.com/auth/authorize?{urlencode(params)}"

    raise OAuthConfigError(f"Unsupported OAuth provider: {provider}")


def exchange_code_for_profile(
    provider: str,
    code: str,
    redirect_uri: str,
    apple_user_json: Optional[str] = None,
) -> Dict[str, Any]:
    """Exchange an authorization code for a verified user profile."""
    if provider == "google":
        client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
        try:
            tok = requests.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
                timeout=12,
            )
            tok_data = tok.json()
            if tok.status_code >= 400 or "access_token" not in tok_data:
                raise OAuthExchangeError(tok_data.get("error_description", "Google token exchange failed."))
            info_resp = requests.get(
                "https://openidconnect.googleapis.com/v1/userinfo",
                headers={"Authorization": f"Bearer {tok_data['access_token']}"},
                timeout=12,
            )
            info = info_resp.json()
            if info_resp.status_code >= 400 or not info.get("email"):
                raise OAuthExchangeError("Could not retrieve email from Google.")
            return {
                "provider": "google",
                "provider_user_id": str(info["sub"]),
                "email": str(info["email"]).strip().lower(),
                "name": str(info.get("name") or "").strip(),
            }
        except requests.RequestException as exc:
            raise OAuthExchangeError(f"Network error contacting Google: {exc}") from exc

    if provider == "facebook":
        client_id = os.environ.get("FACEBOOK_CLIENT_ID", "").strip()
        client_secret = os.environ.get("FACEBOOK_CLIENT_SECRET", "").strip()
        try:
            tok = requests.get(
                "https://graph.facebook.com/v19.0/oauth/access_token",
                params={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "code": code,
                },
                timeout=12,
            )
            tok_data = tok.json()
            if tok.status_code >= 400 or "access_token" not in tok_data:
                err = tok_data.get("error", {}).get("message", "Facebook token exchange failed.")
                raise OAuthExchangeError(err)
            info_resp = requests.get(
                "https://graph.facebook.com/v19.0/me",
                params={"fields": "id,name,email", "access_token": tok_data["access_token"]},
                timeout=12,
            )
            info = info_resp.json()
            if info_resp.status_code >= 400 or not info.get("email"):
                raise OAuthExchangeError("Could not retrieve email from Facebook. Ensure email permission is granted.")
            return {
                "provider": "facebook",
                "provider_user_id": str(info["id"]),
                "email": str(info["email"]).strip().lower(),
                "name": str(info.get("name") or "").strip(),
            }
        except requests.RequestException as exc:
            raise OAuthExchangeError(f"Network error contacting Facebook: {exc}") from exc

    if provider == "apple":
        client_id = os.environ.get("APPLE_CLIENT_ID", "").strip()
        client_secret = _apple_client_secret(client_id)
        try:
            tok = requests.post(
                "https://appleid.apple.com/auth/token",
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": redirect_uri,
                },
                timeout=12,
            )
            tok_data = tok.json()
            if tok.status_code >= 400 or "id_token" not in tok_data:
                raise OAuthExchangeError(tok_data.get("error", "Apple token exchange failed."))
            claims = jwt.decode(tok_data["id_token"], options={"verify_signature": False})
            email = str(claims.get("email") or "").strip().lower()
            sub = str(claims.get("sub") or "")
            full_name = ""
            if apple_user_json:
                try:
                    uobj = json.loads(apple_user_json)
                    nobj = uobj.get("name") or {}
                    full_name = f"{nobj.get('firstName', '')} {nobj.get('lastName', '')}".strip()
                except Exception:
                    pass
            if not email or not sub:
                raise OAuthExchangeError("Could not retrieve Apple account email.")
            return {
                "provider": "apple",
                "provider_user_id": sub,
                "email": email,
                "name": full_name,
            }
        except requests.RequestException as exc:
            raise OAuthExchangeError(f"Network error contacting Apple: {exc}") from exc

    raise OAuthConfigError(f"Unsupported OAuth provider: {provider}")

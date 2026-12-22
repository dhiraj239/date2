"""
SMS Delivery Service for AuraFace Mobile Verification.
Supports Twilio, Fast2SMS, and generic SMS webhooks.
"""
import logging
import os
import re
import requests

logger = logging.getLogger("faceauth.sms")


class SmsConfigError(RuntimeError):
    """Raised when required SMS provider credentials are missing."""


class SmsDeliveryError(RuntimeError):
    """Raised when the SMS service fails to deliver the message."""


def is_sms_configured() -> bool:
    """Check if any supported SMS provider is configured in environment."""
    # Twilio
    if (
        os.environ.get("TWILIO_ACCOUNT_SID", "").strip()
        and os.environ.get("TWILIO_AUTH_TOKEN", "").strip()
        and os.environ.get("TWILIO_FROM_NUMBER", "").strip()
    ):
        return True
    # Fast2SMS (India)
    if os.environ.get("FAST2SMS_API_KEY", "").strip():
        return True
    # Generic HTTP SMS API
    if (
        os.environ.get("SMS_API_URL", "").strip()
        and os.environ.get("SMS_API_KEY", "").strip()
    ):
        return True
    return False


def send_sms_otp(
    phone_number: str,
    code: str,
    purpose: str = "signup",
    ttl_minutes: int = 10,
) -> None:
    """
    Sends a 6-digit verification code via real SMS text message to the specified phone number.
    """
    clean_target = phone_number.strip()
    if purpose == "login":
        action = "sign-in"
    elif purpose == "reset":
        action = "password recovery"
    else:
        action = "sign-up"
    message_text = f"Your AuraFace {action} code is: {code}. It expires in {ttl_minutes} minutes."

    # 1. Twilio Provider
    account_sid = os.environ.get("TWILIO_ACCOUNT_SID", "").strip()
    auth_token = os.environ.get("TWILIO_AUTH_TOKEN", "").strip()
    from_number = os.environ.get("TWILIO_FROM_NUMBER", "").strip()

    if account_sid and auth_token and from_number:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"
        # Twilio requires E.164 format (starts with +)
        to_e164 = clean_target if clean_target.startswith("+") else f"+{clean_target}"
        try:
            resp = requests.post(
                url,
                data={
                    "From": from_number,
                    "To": to_e164,
                    "Body": message_text,
                },
                auth=(account_sid, auth_token),
                timeout=12,
            )
            if resp.status_code >= 400:
                try:
                    err_json = resp.json()
                    err_msg = err_json.get("message", resp.text)
                except Exception:
                    err_msg = resp.text
                raise SmsDeliveryError(f"Twilio error ({resp.status_code}): {err_msg}")
            logger.info(f"Twilio SMS successfully sent to {to_e164}")
            print(f"[SMS] Successfully sent SMS via Twilio to: {to_e164}")
            return
        except requests.RequestException as e:
            raise SmsDeliveryError(f"Network error calling Twilio: {e}") from e

    # 2. Fast2SMS Provider (Instant Indian mobile SMS)
    fast2sms_key = os.environ.get("FAST2SMS_API_KEY", "").strip()
    if fast2sms_key:
        digits_only = re.sub(r"\D", "", clean_target)
        # Strip leading 91 or 0 for 10-digit Indian numbers
        if len(digits_only) == 12 and digits_only.startswith("91"):
            digits_only = digits_only[2:]
        elif len(digits_only) == 11 and digits_only.startswith("0"):
            digits_only = digits_only[1:]

        try:
            resp = requests.post(
                "https://www.fast2sms.com/dev/bulkV2",
                headers={
                    "authorization": fast2sms_key,
                    "Content-Type": "application/json",
                },
                json={
                    "route": "otp",
                    "variables_values": code,
                    "numbers": digits_only,
                },
                timeout=12,
            )
            data = resp.json()
            if not data.get("return"):
                raise SmsDeliveryError(f"Fast2SMS error: {data.get('message', 'Failed to send')}")
            logger.info(f"Fast2SMS successfully sent to {digits_only}")
            print(f"[SMS] Successfully sent SMS via Fast2SMS to: {digits_only}")
            return
        except requests.RequestException as e:
            raise SmsDeliveryError(f"Network error calling Fast2SMS: {e}") from e

    # 3. Generic Custom SMS API
    sms_url = os.environ.get("SMS_API_URL", "").strip()
    sms_key = os.environ.get("SMS_API_KEY", "").strip()
    if sms_url and sms_key:
        try:
            resp = requests.post(
                sms_url,
                headers={"Authorization": f"Bearer {sms_key}"},
                json={"to": clean_target, "message": message_text, "code": code},
                timeout=12,
            )
            if resp.status_code >= 400:
                raise SmsDeliveryError(f"Custom SMS API error ({resp.status_code}): {resp.text}")
            logger.info(f"Custom SMS sent to {clean_target}")
            print(f"[SMS] Successfully sent SMS via Custom API to: {clean_target}")
            return
        except requests.RequestException as e:
            raise SmsDeliveryError(f"Network error calling Custom SMS API: {e}") from e

    raise SmsConfigError(
        "No SMS provider configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER (or FAST2SMS_API_KEY) in backend/.env."
    )


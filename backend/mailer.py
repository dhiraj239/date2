"""
SMTP email helper for sign-up verification codes and sign-in notifications.

Reads settings from backend/.env (with process environment variables taking
precedence) on each send so edits to backend/.env take effect immediately.
"""
from email.message import EmailMessage
from email.utils import formataddr
import html
import os
import smtplib
import ssl

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")


class SmtpConfigError(RuntimeError):
    """Raised when required SMTP settings are missing."""


class SmtpDeliveryError(RuntimeError):
    """Raised when the SMTP server rejects or fails to deliver an email."""


def _read_dotenv(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(path):
        return values
    with open(path, "r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key:
                values[key] = val
    return values


def get_smtp_config() -> dict[str, object]:
    file_env = _read_dotenv(ENV_PATH)

    def get(key: str, default: str = "") -> str:
        val = os.environ.get(key)
        if val is None or val == "":
            val = file_env.get(key, default)
        return val.strip()

    host = get("SMTP_HOST")
    port_raw = get("SMTP_PORT", "587")
    try:
        port = int(port_raw)
    except ValueError:
        port = 587
    user = get("SMTP_USER")
    password = get("SMTP_PASS")
    from_addr = get("SMTP_FROM") or user
    from_name = get("SMTP_FROM_NAME", "AuraFace")
    use_ssl_raw = get("SMTP_USE_SSL").lower()
    use_tls_raw = get("SMTP_USE_TLS").lower()

    use_ssl = use_ssl_raw in ("1", "true", "yes") if use_ssl_raw else (port == 465)
    use_tls = use_tls_raw in ("1", "true", "yes") if use_tls_raw else (not use_ssl)

    return {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "from_addr": from_addr,
        "from_name": from_name,
        "use_ssl": use_ssl,
        "use_tls": use_tls,
    }


def is_smtp_configured() -> bool:
    cfg = get_smtp_config()
    return bool(cfg["host"] and cfg["user"] and cfg["password"] and cfg["from_addr"])


def is_smtp_required() -> bool:
    file_env = _read_dotenv(ENV_PATH)
    raw = os.environ.get("SMTP_REQUIRED") or file_env.get("SMTP_REQUIRED", "")
    return raw.strip().lower() in ("1", "true", "yes")


def send_email(to_email: str, subject: str, text_body: str, html_body: str) -> None:
    cfg = get_smtp_config()
    if not (cfg["host"] and cfg["user"] and cfg["password"] and cfg["from_addr"]):
        raise SmtpConfigError(
            "SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in backend/.env."
        )

    target_email = to_email.strip()
    if "@" not in target_email:
        # Phone number: route OTP notification to the configured SMTP mailbox
        phone_num = target_email
        target_email = str(cfg["from_addr"])
        subject = f"[Phone {phone_num}] {subject}"
        text_body = f"A verification code was requested for mobile phone: {phone_num}\n\n{text_body}"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((str(cfg["from_name"]), str(cfg["from_addr"])))
    msg["To"] = target_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    try:
        if cfg["use_ssl"]:
            with smtplib.SMTP_SSL(
                str(cfg["host"]), int(cfg["port"]), timeout=15, context=context
            ) as smtp:
                smtp.login(str(cfg["user"]), str(cfg["password"]))
                smtp.send_message(msg)
                print(f"[SMTP] Successfully sent verification email to: {to_email}")
        else:
            with smtplib.SMTP(str(cfg["host"]), int(cfg["port"]), timeout=15) as smtp:
                smtp.ehlo()
                if cfg["use_tls"]:
                    smtp.starttls(context=context)
                    smtp.ehlo()
                smtp.login(str(cfg["user"]), str(cfg["password"]))
                smtp.send_message(msg)
                print(f"[SMTP] Successfully sent verification email to: {to_email}")
    except smtplib.SMTPAuthenticationError as exc:
        raise SmtpDeliveryError(
            "SMTP authentication failed. Verify SMTP_USER and SMTP_PASS (use an App Password for Gmail)."
        ) from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise SmtpDeliveryError(f"Could not send email via SMTP: {exc}") from exc


def send_otp_email(
    to_email: str,
    name: str,
    code: str,
    purpose: str = "signup",
    ttl_minutes: int = 10,
) -> None:
    display_name = name.strip() or "there"
    safe_name = html.escape(display_name)
    safe_code = html.escape(code)
    is_login = purpose == "login"
    is_reset = purpose == "reset"
    if is_reset:
        subject = f"{code} is your AuraFace password recovery code"
        heading = "Recover your password"
        action_text = "enter the 6-digit code below to reset your AuraFace password:"
        plain_action = "Enter this code to reset your password."
    elif is_login:
        subject = f"{code} is your AuraFace sign-in code"
        heading = "Confirm your sign-in"
        action_text = "enter the 6-digit code below to continue logging in with live face verification:"
        plain_action = "Enter this code to continue signing in."
    else:
        subject = f"{code} is your AuraFace verification code"
        heading = "Verify your email address"
        action_text = "enter the 6-digit code below to continue your sign-up and live face check:"
        plain_action = "Enter this code to continue creating your account."
    text_body = (
        f"Hi {display_name},\n\n"
        f"Your AuraFace verification code is: {code}\n\n"
        f"{plain_action} "
        f"It expires in {ttl_minutes} minutes.\n\n"
        "If you did not request this code, you can ignore this email.\n"
    )
    html_body = f"""\
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
      <div style="font-size:15px;font-weight:700;color:#4f46e5;margin-bottom:14px;">AuraFace</div>
      <h1 style="margin:0 0 10px;font-size:20px;font-weight:700;">{heading}</h1>
      <p style="margin:0 0 20px;font-size:14.5px;line-height:1.55;color:#475569;">
        Hi {safe_name}, {action_text}
      </p>
      <div style="margin:0 0 20px;padding:16px;border-radius:12px;background:#eef2ff;border:1px solid #c7d2fe;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#312e81;">
        {safe_code}
      </div>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
        This code expires in {ttl_minutes} minutes. If you didn't request this, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>
"""
    send_email(to_email, subject, text_body, html_body)


def send_signup_otp(to_email: str, name: str, code: str, ttl_minutes: int = 10) -> None:
    send_otp_email(to_email, name, code, purpose="signup", ttl_minutes=ttl_minutes)


def send_login_otp(to_email: str, name: str, code: str, ttl_minutes: int = 10) -> None:
    send_otp_email(to_email, name, code, purpose="login", ttl_minutes=ttl_minutes)


def send_login_alert(to_email: str, name: str, signed_in_at: str) -> None:
    display_name = name.strip() or to_email
    safe_name = html.escape(display_name)
    safe_email = html.escape(to_email)
    safe_time = html.escape(signed_in_at)
    subject = "New sign-in to your AuraFace account"
    text_body = (
        f"Hi {display_name},\n\n"
        f"Your AuraFace account ({to_email}) was just signed in using live face verification.\n"
        f"Time: {signed_in_at}\n\n"
        "If this wasn't you, review your account security immediately.\n"
    )
    html_body = f"""\
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
      <div style="font-size:15px;font-weight:700;color:#4f46e5;margin-bottom:14px;">AuraFace</div>
      <h1 style="margin:0 0 10px;font-size:20px;font-weight:700;">New sign-in detected</h1>
      <p style="margin:0 0 18px;font-size:14.5px;line-height:1.55;color:#475569;">
        Hi {safe_name}, your account was just signed in after passing live face verification.
      </p>
      <div style="margin:0 0 18px;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13.5px;line-height:1.6;color:#334155;">
        <div><strong>Account:</strong> {safe_email}</div>
        <div><strong>Time:</strong> {safe_time}</div>
        <div><strong>Method:</strong> Live face check</div>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
        If this was you, no further action is needed.
      </p>
    </div>
  </body>
</html>
"""
    send_email(to_email, subject, text_body, html_body)

"""
Quick verification script to check tables and rows stored in Supabase.
Run with:
    backend/.venv/bin/python backend/check_supabase.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from db_manager import db

print("=" * 60)
print(" FACE AUTH SUPABASE CONNECTION & DATA CHECK")
print("=" * 60)

print(f"Engine Type:        {db.get_engine_name()}")
print(f"Supabase Connected: {db.is_supabase_active()}")

if not db.is_supabase_active():
    print("\n[!] Supabase is NOT active.")
    print("    Ensure SUPABASE_URL and SUPABASE_KEY are populated in backend/.env")
    sys.exit(0)

client = db._supabase_client

print("\n--- 1. Users Table (public.users) ---")
try:
    res = client.table("users").select("id, identifier, name, created").execute()
    users = res.data or []
    print(f"Total Registered Users: {len(users)}")
    for u in users:
        print(f"  - ID: {u.get('id')} | Identifier: {u.get('identifier')} | Name: {u.get('name')}")
except Exception as e:
    print(f"  Error reading users: {e}")

print("\n--- 2. Active Sessions (public.sessions) ---")
try:
    res = client.table("sessions").select("token, user_id, expires").execute()
    sessions = res.data or []
    print(f"Total Active Sessions: {len(sessions)}")
    for s in sessions:
        print(f"  - User ID: {s.get('user_id')} | Token: {s.get('token')[:16]}... | Expires: {s.get('expires')}")
except Exception as e:
    print(f"  Error reading sessions: {e}")

print("\n--- 3. Face Verification Logs (public.face_verifications) ---")
try:
    res = client.table("face_verifications").select("id, identifier, action, similarity_score, liveness_passed, verified_at").limit(5).execute()
    verifs = res.data or []
    print(f"Recent Face Verifications: {len(verifs)}")
    for v in verifs:
        print(f"  - Action: {v.get('action')} | Identifier: {v.get('identifier')} | Score: {v.get('similarity_score')} | Passed: {v.get('liveness_passed')}")
except Exception as e:
    print(f"  (Table empty or not yet created: {e})")

print("\n--- 4. OTP Verifications (public.otp_verifications) ---")
try:
    res = client.table("otp_verifications").select("id, identifier, purpose, verified_at, created_at").limit(5).execute()
    otps = res.data or []
    print(f"Recent OTP Logs: {len(otps)}")
    for o in otps:
        print(f"  - Purpose: {o.get('purpose')} | Identifier: {o.get('identifier')} | Verified: {o.get('verified_at') is not None}")
except Exception as e:
    print(f"  (Table empty or not yet created: {e})")

print("\n" + "=" * 60)
print(" CHECK COMPLETE")
print("=" * 60)

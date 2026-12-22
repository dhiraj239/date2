# Face sign-in (AuraFace-v1 + React)

## Run

First-time setup:

Backend (Python 3.10+):

    cd backend
    python3.12 -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
    pip install -r requirements.txt

Frontend (Node 18+):

    cd frontend
    npm install

Start both backend and frontend together with a single command (from root or `frontend/`):

    npm start          # or: npm run dev

This launches FastAPI (`http://127.0.0.1:8000`) and Vite (`http://localhost:5173`).
The first backend start downloads the AuraFace-v1 weights (about 250 MB) into `backend/models/auraface`.
On Windows, `pip install insightface` needs Microsoft C++ Build Tools.

Open http://localhost:5173. Camera access works on localhost; on any other host it needs HTTPS.

## Settings

- `backend/.env`: copy or edit [backend/.env.example](backend/.env.example):
  - **Supabase Cloud Database**: Set `SUPABASE_URL` and `SUPABASE_KEY` (service role or anon key). Run `backend/supabase_schema.sql` in your Supabase SQL Editor. When left blank, the server automatically uses local SQLite (`backend/faces.db`).
  - **SMTP**: Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` to enable email OTP codes and login notification emails (for Gmail, create an App Password and use `smtp.gmail.com` on port `587`).
  - **SMS (Mobile Phone OTPs)**: To send real 6-digit SMS text verification codes to mobile devices:
    - **Twilio**: Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` in [backend/.env](file:///Users/dhirajsingh/Downloads/face-auth/backend/.env).
    - **Fast2SMS** (India): Set `FAST2SMS_API_KEY` in [backend/.env](file:///Users/dhirajsingh/Downloads/face-auth/backend/.env).
    - **Custom Gateway**: Set `SMS_API_URL` and `SMS_API_KEY`.
- MATCH_THRESHOLD (default 0.45): cosine similarity that counts as the same person.
  Raise it if different people are being matched, lower it if you are being rejected.
- ALLOW_ORIGINS: comma-separated origins allowed to call the API.
- FACE_DB: path of the sqlite file (used when Supabase is not configured).

## Supabase Setup (3 Steps)

1. Create a project at [supabase.com](https://supabase.com).
2. Open your Supabase Dashboard -> **SQL Editor** -> **New Query**, paste and run the contents of [backend/supabase_schema.sql](backend/supabase_schema.sql).
3. In Supabase Dashboard:
   - Go to **Project Settings** -> **API**, and copy:
     - **Project URL** -> `SUPABASE_URL` in `backend/.env`
     - **service_role secret** (or `anon public`) -> `SUPABASE_KEY` in `backend/.env`
   - In **Project Settings** -> **API** -> **Data API Settings (Exposed schemas)**, add: `app_auth`, `biometric`, `profiles`, `preferences`.

When restarted, the backend logs `[DB] Successfully connected to Supabase` and synchronizes all user accounts, profiles, passwords, and 512-d biometric face templates to your cloud database!

## What it checks

- A random, single-use challenge per attempt: blink 1 to 3 times, turn left, turn right, in random order.
- The server measures eye openness and head turn on every frame and confirms each step happened.
- The face must stay the same person through the whole recording.
- A new face is compared against every stored face, so one face can register once.

## Document Verification (Stage 3 of Sign-Up)

Sign-up follows a 4-stage flow: **1. Details** -> **2. Verify code** (Email/SMS OTP or OAuth) -> **3. Document** -> **4. Face check**.

### Supported Countries & Documents

Defined in `COUNTRY_DOCUMENTS` ([backend/doc_validator.py](backend/doc_validator.py)):

- **India (`IN`)**: Aadhaar Card, PAN Card, Passport, Driving Licence, Voter ID
- **United States (`US`)**: Passport, Driver's License, State ID Card
- **United Kingdom (`GB`)**: Passport, Driving Licence, Biometric Residence Permit
- **Canada (`CA`)**: Passport, Driver's Licence, Provincial ID Card
- **Australia (`AU`)**: Passport, Driver's Licence, Photo ID Card
- **European Union (`EU`)**: National ID Card, Passport, Residence Permit
- **Other (`OTHER`)**: Passport, National ID Card, Driver's License

### Validation Pipeline

Implemented in [backend/doc_validator.py](backend/doc_validator.py) and enforced by `POST /api/signup/verify-document` and `POST /api/register` ([backend/app.py](backend/app.py)):

1. **Image Quality & Orientation**: Decodes JPG/PNG/WebP bytes (up to 8 MB) with EXIF auto-orientation, checks minimum resolution (`350x220`), aspect ratio (`0.50`–`2.35`), sharpness (Laplacian variance `>= 20.0`), and structured edge density (Canny `>= 0.012`). Automatically checks `0° / 90° / 180° / 270°` rotations.
2. **OCR & Document Classification**: Extracts text in-process with `rapidocr-onnxruntime` (`RapidOCR`) and scores document-specific labels, layouts, and format rules:
   - **PAN Card**: Validates `INCOME TAX DEPARTMENT`, `Permanent Account Number`, and `AAAAA9999A` PAN format.
   - **Aadhaar Card**: Validates `AADHAAR` / `UIDAI` indicators and 12-digit **Verhoeff checksum** (or masked `XXXX XXXX 1234` format).
   - **Passport**: Validates `PASSPORT`, issuer country indicators, and MRZ (`P<...`) / **ICAO 7-3-1 check digits**.
   - **Driving Licence / Voter ID / National ID / Residence Permit**: Validates document-specific labels and fields.
3. **Strict Type & Country Matching**: Rejects uploads when the detected document type or country does not match the user's selection (e.g., uploading a PAN Card when Aadhaar Card is selected returns `DOCUMENT_TYPE_MISMATCH`).
4. **ID Portrait vs. Selfie Check**: Uses InsightFace to confirm 1–2 faces on the card/page and rejects selfies/close-ups (`face_area_ratio > 0.38`) or random non-ID photos.
5. **Security & Replay Protection**: Issues a single-use `doc_token` required by `/api/register`. Raw document images are processed in memory/temporary PNGs (immediately deleted) and are not permanently stored. *(Note: OCR and CV checks verify document structure and format, not cryptographic government-issued authenticity.)*

## What it does not do

- It does not detect glasses. The screen only asks users to remove them.
- It cannot match Face ID. Face ID uses an infrared depth sensor; a normal webcam cannot.
  A determined attacker with prepared videos or a live deepfake can still get through.
  For high-stakes use, add a dedicated liveness service on top.
- Google and Apple buttons are placeholders until you add OAuth credentials.

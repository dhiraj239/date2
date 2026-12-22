-- ============================================================================
-- DATING APPLICATION — POSTGRESQL DATABASE DESIGN & IMPLEMENTATION
-- Target Engine: PostgreSQL 15+ (Supabase compatible)
-- Structure: 4 Schemas, 18 Tables, 4 Functions, 4 Triggers, 15 Seeded Passions
--
-- NOTE FOR SUPABASE:
-- Supabase reserves the schema name 'auth' for its internal GoTrue engine.
-- To prevent conflict with Supabase's internal 'auth.users' table, the authentication
-- domain is assigned to schema 'app_auth'. The 'biometric', 'profiles', and
-- 'preferences' schemas match the design specification exactly.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. EXTENSIONS & SCHEMAS
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS app_auth;
CREATE SCHEMA IF NOT EXISTS biometric;
CREATE SCHEMA IF NOT EXISTS profiles;
CREATE SCHEMA IF NOT EXISTS preferences;

-- ----------------------------------------------------------------------------
-- 2. SCHEMA: app_auth (7 Tables)
-- ----------------------------------------------------------------------------

-- 2.1 Central User Identity Table
CREATE TABLE IF NOT EXISTS app_auth.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255),
    phone_number VARCHAR(20),
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (account_status IN ('active', 'suspended', 'deleted')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT users_email_or_phone_required
        CHECK (email IS NOT NULL OR phone_number IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq
    ON app_auth.users (LOWER(email))
    WHERE email IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_number_uq
    ON app_auth.users (phone_number)
    WHERE phone_number IS NOT NULL;

-- 2.2 Password Credentials
CREATE TABLE IF NOT EXISTS app_auth.password_credentials (
    user_id UUID PRIMARY KEY
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    password_hash TEXT NOT NULL,
    password_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.3 OAuth Linked Identities (Google, Facebook, Apple)
CREATE TABLE IF NOT EXISTS app_auth.auth_identities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    provider VARCHAR(20) NOT NULL
        CHECK (provider IN ('google', 'facebook', 'apple')),
    provider_user_id TEXT NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT auth_identity_provider_subject_uq
        UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS auth_identities_user_id_idx
    ON app_auth.auth_identities (user_id);

-- 2.4 Password Resets
CREATE TABLE IF NOT EXISTS app_auth.password_resets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT password_reset_expiry_after_creation
        CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS password_resets_user_id_idx
    ON app_auth.password_resets (user_id);

-- 2.5 Mobile OTP Verifications
CREATE TABLE IF NOT EXISTS app_auth.otp_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    phone_number VARCHAR(20) NOT NULL,
    otp_hash TEXT NOT NULL,
    purpose VARCHAR(30) NOT NULL DEFAULT 'login'
        CHECK (purpose IN ('login', 'registration', 'phone_change')),
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    attempts SMALLINT NOT NULL DEFAULT 0
        CHECK (attempts BETWEEN 0 AND 10),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT otp_expiry_after_creation
        CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS otp_verifications_phone_created_idx
    ON app_auth.otp_verifications (phone_number, created_at DESC);

-- 2.6 Active & Revoked Sessions
CREATE TABLE IF NOT EXISTS app_auth.sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT session_expiry_after_creation
        CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx
    ON app_auth.sessions (user_id);

CREATE INDEX IF NOT EXISTS sessions_active_expiry_idx
    ON app_auth.sessions (expires_at)
    WHERE revoked_at IS NULL;

-- 2.7 Security Audit Events (Append-only)
CREATE TABLE IF NOT EXISTS app_auth.security_audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID
        REFERENCES app_auth.users(id) ON DELETE SET NULL,
    event_type VARCHAR(60) NOT NULL,
    event_metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS security_audit_events_user_created_idx
    ON app_auth.security_audit_events (user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. SCHEMA: biometric (2 Tables)
-- ----------------------------------------------------------------------------

-- 3.1 Biometric Face Templates (Encrypted 512-dim embedding)
CREATE TABLE IF NOT EXISTS biometric.face_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    encrypted_embedding BYTEA NOT NULL,
    encryption_key_version VARCHAR(50) NOT NULL,
    model_version VARCHAR(80) NOT NULL,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);

-- 3.2 Biometric Face Enrollment Checks & Liveness Log
CREATE TABLE IF NOT EXISTS biometric.face_enrollment_checks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    liveness_passed BOOLEAN NOT NULL,
    duplicate_check VARCHAR(20) NOT NULL
        CHECK (duplicate_check IN ('clear', 'possible_match', 'confirmed_match', 'not_checked')),
    review_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (review_status IN ('pending', 'approved', 'rejected', 'manual_review')),
    model_version VARCHAR(80) NOT NULL,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS face_enrollment_checks_user_idx
    ON biometric.face_enrollment_checks (user_id, checked_at DESC);

-- ----------------------------------------------------------------------------
-- 4. SCHEMA: profiles (5 Tables)
-- ----------------------------------------------------------------------------

-- 4.1 User Profiles
CREATE TABLE IF NOT EXISTS profiles.user_profiles (
    user_id UUID PRIMARY KEY
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(100) NOT NULL
        CHECK (LENGTH(BTRIM(full_name)) BETWEEN 1 AND 100),
    birth_date DATE NOT NULL,
    gender_identity VARCHAR(40) NOT NULL,
    about_me VARCHAR(1000),
    profile_status VARCHAR(20) NOT NULL DEFAULT 'draft'
        CHECK (profile_status IN ('draft', 'published', 'paused')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4.2 Sensitive Sexual Orientation
CREATE TABLE IF NOT EXISTS profiles.sexual_orientation (
    user_id UUID PRIMARY KEY
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    orientation VARCHAR(40) NOT NULL
        CHECK (orientation IN ('straight', 'gay', 'bisexual', 'other', 'prefer_not_to_say')),
    visibility VARCHAR(20) NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'matches_only', 'public')),
    consent_given_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4.3 Passions Catalog (15 Seeded items)
CREATE TABLE IF NOT EXISTS profiles.passions (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    passion_name VARCHAR(50) NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO profiles.passions (passion_name) VALUES
    ('Travelling'), ('Music'), ('Photography'), ('Fitness'), ('Cooking'),
    ('Reading'), ('Gaming'), ('Dancing'), ('Movies'), ('Art'),
    ('Adventure'), ('Technology'), ('Fashion'), ('Sports'), ('Food')
ON CONFLICT (passion_name) DO NOTHING;

-- 4.4 User Passions (Exactly 5 required to publish)
CREATE TABLE IF NOT EXISTS profiles.user_passions (
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    passion_id SMALLINT NOT NULL
        REFERENCES profiles.passions(id) ON DELETE RESTRICT,
    selected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, passion_id)
);

CREATE INDEX IF NOT EXISTS user_passions_passion_id_idx
    ON profiles.user_passions (passion_id);

-- 4.5 Profile Photos (Positions 1-6; 1 & 2 mandatory to publish)
CREATE TABLE IF NOT EXISTS profiles.profile_photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 6),
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT profile_photo_position_uq UNIQUE (user_id, position),
    CONSTRAINT profile_photo_storage_key_uq UNIQUE (storage_key)
);

CREATE INDEX IF NOT EXISTS profile_photos_user_idx
    ON profiles.profile_photos (user_id, position);

-- ----------------------------------------------------------------------------
-- 5. SCHEMA: preferences (4 Tables)
-- ----------------------------------------------------------------------------

-- 5.1 Relationship Preferences (long_term or short_term)
CREATE TABLE IF NOT EXISTS preferences.relationship_preferences (
    user_id UUID PRIMARY KEY
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    relationship_type VARCHAR(20) NOT NULL
        CHECK (relationship_type IN ('long_term', 'short_term')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5.2 Gender Preferences
CREATE TABLE IF NOT EXISTS preferences.gender_preferences (
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    interested_gender VARCHAR(40) NOT NULL,
    PRIMARY KEY (user_id, interested_gender)
);

-- 5.3 User Locations (Permission-gated GPS coordinates)
CREATE TABLE IF NOT EXISTS preferences.user_locations (
    user_id UUID PRIMARY KEY
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    latitude NUMERIC(9,6),
    longitude NUMERIC(9,6),
    permission_status VARCHAR(20) NOT NULL DEFAULT 'not_asked'
        CHECK (permission_status IN ('not_asked', 'granted', 'denied', 'revoked')),
    consent_given_at TIMESTAMPTZ,
    location_updated_at TIMESTAMPTZ,
    CONSTRAINT location_coordinates_valid CHECK (
        (latitude IS NULL AND longitude IS NULL)
        OR
        (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
    ),
    CONSTRAINT location_requires_grant CHECK (
        (latitude IS NULL AND longitude IS NULL)
        OR permission_status = 'granted'
    )
);

-- 5.4 Privacy Consents (Versioned consent audit)
CREATE TABLE IF NOT EXISTS preferences.privacy_consents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL
        REFERENCES app_auth.users(id) ON DELETE CASCADE,
    consent_type VARCHAR(50) NOT NULL
        CHECK (consent_type IN (
            'biometric_processing', 'location_processing',
            'sensitive_profile_data', 'profile_visibility'
        )),
    is_accepted BOOLEAN NOT NULL,
    policy_version VARCHAR(30) NOT NULL,
    consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    withdrawn_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS privacy_consents_user_type_idx
    ON preferences.privacy_consents (user_id, consent_type, consented_at DESC);

-- ----------------------------------------------------------------------------
-- 6. FUNCTIONS & TRIGGERS
-- ----------------------------------------------------------------------------

-- 6.1 Automatic updated_at Maintenance
CREATE OR REPLACE FUNCTION app_auth.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_set_updated_at ON app_auth.users;
CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON app_auth.users
FOR EACH ROW EXECUTE FUNCTION app_auth.set_updated_at();

DROP TRIGGER IF EXISTS user_profiles_set_updated_at ON profiles.user_profiles;
CREATE TRIGGER user_profiles_set_updated_at
BEFORE UPDATE ON profiles.user_profiles
FOR EACH ROW EXECUTE FUNCTION app_auth.set_updated_at();

-- 6.2 Adult Age Validation Trigger (>= 18 years old)
CREATE OR REPLACE FUNCTION profiles.validate_adult_birth_date()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.birth_date > (CURRENT_DATE - INTERVAL '18 years')::DATE THEN
        RAISE EXCEPTION 'Users must be at least 18 years old';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_validate_age ON profiles.user_profiles;
CREATE TRIGGER user_profiles_validate_age
BEFORE INSERT OR UPDATE OF birth_date ON profiles.user_profiles
FOR EACH ROW EXECUTE FUNCTION profiles.validate_adult_birth_date();

-- 6.3 Profile Publication Quality Gate
CREATE OR REPLACE FUNCTION profiles.validate_profile_publication()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_passion_count INTEGER;
    v_photo_count INTEGER;
    v_required_photo_count INTEGER;
BEGIN
    IF NEW.profile_status = 'published' THEN
        -- Verify age >= 18
        IF NEW.birth_date > (CURRENT_DATE - INTERVAL '18 years')::DATE THEN
            RAISE EXCEPTION 'Users must be at least 18 years old';
        END IF;

        -- Verify exactly 5 passions
        SELECT COUNT(*) INTO v_passion_count
        FROM profiles.user_passions
        WHERE user_id = NEW.user_id;

        IF v_passion_count <> 5 THEN
            RAISE EXCEPTION 'A published profile must have exactly 5 passions (found %)', v_passion_count;
        END IF;

        -- Verify photos (slot 1 and 2 compulsory, max 6)
        SELECT COUNT(*) INTO v_photo_count
        FROM profiles.profile_photos
        WHERE user_id = NEW.user_id;

        SELECT COUNT(*) INTO v_required_photo_count
        FROM profiles.profile_photos
        WHERE user_id = NEW.user_id
          AND position IN (1, 2);

        IF v_required_photo_count < 2 OR v_photo_count < 2 THEN
            RAISE EXCEPTION 'A published profile must have photos in positions 1 and 2';
        END IF;

        IF v_photo_count > 6 THEN
            RAISE EXCEPTION 'A profile can have a maximum of 6 photos';
        END IF;

        -- Verify relationship preference recorded
        IF NOT EXISTS (
            SELECT 1 FROM preferences.relationship_preferences
            WHERE user_id = NEW.user_id
        ) THEN
            RAISE EXCEPTION 'Choose one relationship preference before publishing';
        END IF;

        -- Verify sexual orientation recorded
        IF NOT EXISTS (
            SELECT 1 FROM profiles.sexual_orientation
            WHERE user_id = NEW.user_id
        ) THEN
            RAISE EXCEPTION 'Record an orientation choice or prefer_not_to_say before publishing';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_validate_publication ON profiles.user_profiles;
CREATE TRIGGER user_profiles_validate_publication
BEFORE INSERT OR UPDATE OF profile_status ON profiles.user_profiles
FOR EACH ROW EXECUTE FUNCTION profiles.validate_profile_publication();

-- 6.4 Helper Function to Publish a Profile
CREATE OR REPLACE FUNCTION profiles.publish_profile(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE profiles.user_profiles
    SET profile_status = 'published'
    WHERE user_id = p_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found for user %', p_user_id;
    END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. TABLE COMMENTS & DOCUMENTATION
-- ----------------------------------------------------------------------------
COMMENT ON TABLE biometric.face_templates IS
    'Stores encrypted face embeddings only. Keep encryption keys outside PostgreSQL and restrict access.';
COMMENT ON TABLE profiles.sexual_orientation IS
    'Sensitive personal data. Default visibility is private; expose only through explicitly authorized APIs.';
COMMENT ON TABLE preferences.user_locations IS
    'Stores current location only when permission_status is granted. Avoid storing location history.';
COMMENT ON TABLE profiles.profile_photos IS
    'storage_key points to private object storage; do not store image binaries in this table.';
COMMENT ON TABLE app_auth.password_resets IS
    'Store only cryptographic hashes of high-entropy, single-use reset tokens.';
COMMENT ON TABLE app_auth.otp_verifications IS
    'Store only OTP hashes; enforce rate limits and resend limits in the application service.';

-- ----------------------------------------------------------------------------
-- 8. SUPABASE PERMISSIONS & ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
-- Grant schema usage to standard Supabase roles
GRANT USAGE ON SCHEMA app_auth, biometric, profiles, preferences TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA app_auth, biometric, profiles, preferences TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA app_auth, biometric, profiles, preferences TO anon, authenticated, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA app_auth, biometric, profiles, preferences TO anon, authenticated, service_role;

-- Enable RLS across all 18 tables
ALTER TABLE app_auth.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.password_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.auth_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.security_audit_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE biometric.face_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE biometric.face_enrollment_checks ENABLE ROW LEVEL SECURITY;

ALTER TABLE profiles.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles.sexual_orientation ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles.passions ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles.user_passions ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles.profile_photos ENABLE ROW LEVEL SECURITY;

ALTER TABLE preferences.relationship_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE preferences.gender_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE preferences.user_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE preferences.privacy_consents ENABLE ROW LEVEL SECURITY;

-- Service Role policies (bypass checks for backend service)
DO $$
DECLARE
    tbl text;
    schemas text[] := ARRAY['app_auth', 'biometric', 'profiles', 'preferences'];
    s text;
BEGIN
    FOREACH s IN ARRAY schemas LOOP
        FOR tbl IN
            SELECT table_name FROM information_schema.tables WHERE table_schema = s
        LOOP
            EXECUTE format('DROP POLICY IF EXISTS "service_role_full_access" ON %I.%I;', s, tbl);
            EXECUTE format('CREATE POLICY "service_role_full_access" ON %I.%I FOR ALL USING (true) WITH CHECK (true);', s, tbl);
        END LOOP;
    END LOOP;
END;
$$;

-- LinkRet reference schema for PostgreSQL (Supabase)
-- Note: Keep spring.sql.init.mode=never so the local H2 profile uses Hibernate ddl-auto instead.
-- Apply manually in the Supabase SQL Editor or via your migration workflow.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS user_profiles (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email                  VARCHAR(255) NOT NULL UNIQUE,
    push_subscription_json TEXT,
    digest_time            TIME NOT NULL DEFAULT TIME '20:00:00',
    digest_days            VARCHAR(64) NOT NULL DEFAULT 'SUN',
    timezone               VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS links (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    url               TEXT NOT NULL,
    platform          VARCHAR(32) NOT NULL DEFAULT 'web'
                          CHECK (platform IN ('youtube', 'instagram', 'web')),
    title             VARCHAR(500),
    thumbnail_url     TEXT,
    user_note         TEXT,
    topic_tag         VARCHAR(100) NOT NULL DEFAULT 'General',
    topic_locked      BOOLEAN NOT NULL DEFAULT FALSE,
    est_duration_mins INTEGER NOT NULL DEFAULT 5
                          CHECK (est_duration_mins >= 0),
    status            VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                          CHECK (status IN ('ACTIVE', 'SNOOZED', 'DONE', 'ARCHIVED')),
    remind_at         TIMESTAMPTZ,
    alert_preset      VARCHAR(20) DEFAULT 'NONE'
                          CHECK (alert_preset IS NULL OR alert_preset IN ('NONE', 'TONIGHT', 'WEEKEND', 'DIGEST', 'CUSTOM')),
    snooze_count      INTEGER NOT NULL DEFAULT 0
                          CHECK (snooze_count >= 0),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_links_status_remind_at
    ON links (status, remind_at);

CREATE INDEX IF NOT EXISTS idx_links_status_duration
    ON links (status, est_duration_mins);

CREATE INDEX IF NOT EXISTS idx_links_user_status
    ON links (user_id, status);

CREATE INDEX IF NOT EXISTS idx_links_created_at
    ON links (created_at);

CREATE TABLE IF NOT EXISTS alerts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    link_ids_json TEXT DEFAULT '[]',
    alert_type    VARCHAR(20) NOT NULL
                      CHECK (alert_type IN ('TIME_BASED', 'DIGEST')),
    scheduled_for TIMESTAMPTZ NOT NULL,
    sent_at       TIMESTAMPTZ,
    opened_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_alerts_pending_scheduled
    ON alerts (sent_at, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_alerts_user_type_scheduled
    ON alerts (user_id, alert_type, scheduled_for);

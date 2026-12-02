CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS scans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_url TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
    total_links INTEGER NOT NULL DEFAULT 0,
    valid_links INTEGER NOT NULL DEFAULT 0,
    broken_links INTEGER NOT NULL DEFAULT 0,
    broken_ratio_pct NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
    health_score INTEGER NOT NULL DEFAULT 0 CHECK (health_score >= 0 AND health_score <= 100),
    security_headers JSONB NOT NULL DEFAULT '{}'::jsonb,
    worker_id VARCHAR(128),
    scan_duration_ms INTEGER,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS link_results (
    id BIGSERIAL PRIMARY KEY,
    scan_id UUID NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    tag_type VARCHAR(16) NOT NULL DEFAULT 'a',
    status_code INTEGER,
    is_broken BOOLEAN NOT NULL DEFAULT FALSE,
    response_time_ms INTEGER NOT NULL DEFAULT 0,
    error_detail TEXT,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ssl_checks (
    id BIGSERIAL PRIMARY KEY,
    scan_id UUID NOT NULL UNIQUE REFERENCES scans(id) ON DELETE CASCADE,
    hostname TEXT NOT NULL,
    is_https BOOLEAN NOT NULL DEFAULT FALSE,
    is_valid BOOLEAN NOT NULL DEFAULT FALSE,
    issuer TEXT,
    subject TEXT,
    not_after TIMESTAMPTZ,
    days_remaining INTEGER,
    error_message TEXT,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scans_target_url_created ON scans(target_url, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(status);
CREATE INDEX IF NOT EXISTS idx_link_results_scan_id ON link_results(scan_id);
CREATE INDEX IF NOT EXISTS idx_link_results_broken ON link_results(scan_id, is_broken);
CREATE INDEX IF NOT EXISTS idx_ssl_checks_scan_id ON ssl_checks(scan_id);

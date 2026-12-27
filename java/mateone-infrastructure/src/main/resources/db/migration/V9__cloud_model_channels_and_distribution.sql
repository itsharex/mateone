-- MateOne V9 Cloud Model Upstream Channels, Distribution Policies & Atomic Wallet Reservations
-- Compatible with H2 (MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE) and PostgreSQL 15+

CREATE TABLE model_upstream_channels (
    id VARCHAR(64) PRIMARY KEY,
    model_id VARCHAR(128) NOT NULL,
    channel_name VARCHAR(128) NOT NULL,
    vendor VARCHAR(64) NOT NULL,
    protocol_type VARCHAR(32) NOT NULL DEFAULT 'openai-chat',
    upstream_base_url VARCHAR(512) NOT NULL,
    upstream_model_id VARCHAR(128),
    api_key_encrypted TEXT,
    weight INT NOT NULL DEFAULT 100,
    priority INT NOT NULL DEFAULT 10,
    region VARCHAR(32) NOT NULL DEFAULT 'global',
    rpm_limit INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    health_status VARCHAR(32) NOT NULL DEFAULT 'healthy',
    consecutive_failures INT NOT NULL DEFAULT 0,
    cooldown_until BIGINT NOT NULL DEFAULT 0,
    last_error VARCHAR(512),
    last_used_at BIGINT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);
CREATE INDEX idx_model_channels_model_enabled ON model_upstream_channels(model_id, enabled, priority);

CREATE TABLE model_distribution_policies (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL DEFAULT '*',
    plan_tier VARCHAR(32) NOT NULL DEFAULT '*',
    model_id VARCHAR(128) NOT NULL,
    allowed BOOLEAN NOT NULL DEFAULT TRUE,
    rpm_limit INT NOT NULL DEFAULT 60,
    daily_token_limit BIGINT NOT NULL DEFAULT 0,
    price_multiplier_bps INT NOT NULL DEFAULT 10000,
    fallback_model_id VARCHAR(128),
    routing_strategy VARCHAR(32) NOT NULL DEFAULT 'priority_weighted',
    version INT NOT NULL DEFAULT 1,
    updated_at BIGINT NOT NULL,
    CONSTRAINT uq_dist_policy_scope UNIQUE (tenant_id, plan_tier, model_id)
);
CREATE INDEX idx_dist_policy_tenant ON model_distribution_policies(tenant_id, plan_tier);

ALTER TABLE account_wallets ADD COLUMN reserved_usd_micros BIGINT NOT NULL DEFAULT 0;

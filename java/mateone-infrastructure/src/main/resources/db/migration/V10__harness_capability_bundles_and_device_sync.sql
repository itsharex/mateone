-- MateOne V10 Harness Capability Bundles, Device Sync States & Control Commands
-- Compatible with H2 (MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE) and PostgreSQL 15+

CREATE TABLE harness_capability_bundles (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL DEFAULT 'org-default',
    target_role VARCHAR(32) NOT NULL DEFAULT '*',
    target_harness VARCHAR(64) NOT NULL DEFAULT '*',
    name VARCHAR(128) NOT NULL,
    description VARCHAR(512),
    allowed_harnesses_json TEXT NOT NULL,
    blocked_harnesses_json TEXT NOT NULL,
    default_harness VARCHAR(64),
    default_model_by_harness_json TEXT NOT NULL,
    tool_policy_json TEXT NOT NULL,
    system_rules_json TEXT NOT NULL,
    mandatory_skill_slugs_json TEXT NOT NULL,
    recommended_skill_slugs_json TEXT NOT NULL,
    managed_mcp_servers_json TEXT NOT NULL,
    max_steps_per_turn INT NOT NULL DEFAULT 30,
    turn_timeout_seconds INT NOT NULL DEFAULT 180,
    approval_mode VARCHAR(32) NOT NULL DEFAULT 'balanced',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    bundle_version INT NOT NULL DEFAULT 1,
    updated_by VARCHAR(64),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    CONSTRAINT uq_harness_bundle_scope UNIQUE (tenant_id, target_role, target_harness)
);
CREATE INDEX idx_harness_bundle_tenant ON harness_capability_bundles(tenant_id, enabled);

CREATE TABLE device_harness_sync_states (
    device_id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL,
    tenant_id VARCHAR(64) NOT NULL DEFAULT 'org-default',
    applied_bundle_version VARCHAR(64),
    applied_bundle_etag VARCHAR(64),
    sync_status VARCHAR(32) NOT NULL DEFAULT 'pending',
    installed_harnesses_json TEXT NOT NULL,
    installed_skills_json TEXT NOT NULL,
    installed_mcp_servers_json TEXT NOT NULL,
    runtime_version VARCHAR(64),
    last_error VARCHAR(512),
    last_synced_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    CONSTRAINT fk_device_sync_device FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX idx_device_sync_tenant ON device_harness_sync_states(tenant_id, sync_status);
CREATE INDEX idx_device_sync_account ON device_harness_sync_states(account_id);

CREATE TABLE device_control_commands (
    id VARCHAR(64) PRIMARY KEY,
    device_id VARCHAR(64) NOT NULL,
    account_id VARCHAR(64) NOT NULL,
    tenant_id VARCHAR(64) NOT NULL DEFAULT 'org-default',
    command_type VARCHAR(64) NOT NULL,
    payload_json TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    result_json TEXT,
    issued_by VARCHAR(64),
    created_at BIGINT NOT NULL,
    acked_at BIGINT,
    expires_at BIGINT NOT NULL,
    CONSTRAINT fk_device_cmd_device FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX idx_device_cmd_device_status ON device_control_commands(device_id, status, created_at);

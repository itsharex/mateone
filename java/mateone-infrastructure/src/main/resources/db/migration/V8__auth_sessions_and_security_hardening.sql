-- MateOne V8 Auth Sessions, Password Reset, Token Versioning & Ownership Hardening
-- Compatible with H2 (MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE) and PostgreSQL 15+

CREATE TABLE auth_refresh_tokens (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    family_id VARCHAR(64) NOT NULL,
    replaced_by_id VARCHAR(64),
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL,
    last_used_at BIGINT,
    CONSTRAINT fk_refresh_tokens_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX idx_refresh_tokens_account ON auth_refresh_tokens(account_id, revoked);
CREATE INDEX idx_refresh_tokens_family ON auth_refresh_tokens(family_id);

CREATE TABLE password_reset_tokens (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    used BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_pwd_reset_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX idx_pwd_reset_account ON password_reset_tokens(account_id, used);

ALTER TABLE accounts ADD COLUMN token_version INT NOT NULL DEFAULT 1;
ALTER TABLE skills ADD COLUMN owner_account_id VARCHAR(64);
CREATE INDEX idx_scoped_api_keys_hash ON scoped_api_keys(key_hash);

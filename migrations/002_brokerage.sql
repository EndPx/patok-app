-- Patok brokerage stage 1 (quote proof, fail-closed).
--
-- Run this migration ONLY against the separate brokerage database configured
-- by PATOK_BROKERAGE_DATABASE_URL. Never point it at the live Patok OAuth /
-- application database (DATABASE_URL or PATOK_OAUTH_DATABASE_URL).
--
-- No live migration is applied by the repository or by any test. Stage 1 has
-- no signing, submission, or receipt route; the submissions table records the
-- future execution ledger contract and stays unreachable from HTTP.

CREATE TABLE IF NOT EXISTS patok_brokerage_quote_proofs (
    id uuid PRIMARY KEY,
    owner_sub text NOT NULL,
    session_id text NOT NULL,
    wallet_address text NOT NULL,
    cluster text NOT NULL,
    direction text NOT NULL,
    status text NOT NULL,
    input_mint text NOT NULL,
    output_mint text NOT NULL,
    amount_atomic numeric(20, 0) NOT NULL,
    user_min_out_atomic numeric(20, 0) NOT NULL,
    max_reference_gap_bps integer NOT NULL,
    provider_request_id text NULL,
    checksum text NOT NULL,
    policy_version text NOT NULL,
    proof jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    CONSTRAINT patok_brokerage_quote_proofs_cluster_chk
        CHECK (cluster = 'mainnet-beta'),
    CONSTRAINT patok_brokerage_quote_proofs_direction_chk
        CHECK (direction IN ('SOL_TO_USDC', 'USDC_TO_SOL')),
    CONSTRAINT patok_brokerage_quote_proofs_status_chk
        CHECK (status IN ('ready', 'blocked')),
    CONSTRAINT patok_brokerage_quote_proofs_pair_chk
        CHECK (
            (direction = 'SOL_TO_USDC'
                AND input_mint = 'So11111111111111111111111111111111111111112'
                AND output_mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
            OR
            (direction = 'USDC_TO_SOL'
                AND input_mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
                AND output_mint = 'So11111111111111111111111111111111111111112')
        ),
    CONSTRAINT patok_brokerage_quote_proofs_amount_chk
        CHECK (amount_atomic > 0 AND user_min_out_atomic > 0),
    CONSTRAINT patok_brokerage_quote_proofs_gap_chk
        CHECK (max_reference_gap_bps BETWEEN 0 AND 1000),
    CONSTRAINT patok_brokerage_quote_proofs_owner_chk
        CHECK (owner_sub LIKE 'did:privy:%'),
    CONSTRAINT patok_brokerage_quote_proofs_expiry_chk
        CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS patok_brokerage_quote_proofs_owner_idx
    ON patok_brokerage_quote_proofs (owner_sub, created_at DESC);

CREATE INDEX IF NOT EXISTS patok_brokerage_quote_proofs_expiry_idx
    ON patok_brokerage_quote_proofs (expires_at);

CREATE TABLE IF NOT EXISTS patok_brokerage_idempotency_keys (
    owner_sub text NOT NULL,
    action text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    quote_id uuid NULL REFERENCES patok_brokerage_quote_proofs (id) ON DELETE SET NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_sub, action, idempotency_key),
    CONSTRAINT patok_brokerage_idempotency_action_chk
        CHECK (action IN ('quote-proof')),
    CONSTRAINT patok_brokerage_idempotency_key_chk
        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128)
);

CREATE INDEX IF NOT EXISTS patok_brokerage_idempotency_expiry_idx
    ON patok_brokerage_idempotency_keys (expires_at);

-- Future stage-2 ledger contract. It is deliberately unreachable from every
-- HTTP route until a reviewed instruction-level decoder and signing policy
-- exist. Unique constraints mirror lib/server/brokerage/ledger.ts.
CREATE TABLE IF NOT EXISTS patok_brokerage_submissions (
    id uuid PRIMARY KEY,
    owner_sub text NOT NULL,
    wallet_address text NOT NULL,
    quote_id text NOT NULL,
    provider_request_id text NOT NULL UNIQUE,
    signature text NOT NULL UNIQUE,
    message_fingerprint text NOT NULL,
    input_mint text NOT NULL,
    output_mint text NOT NULL,
    input_decimals integer NOT NULL,
    output_decimals integer NOT NULL,
    input_amount_raw numeric(20, 0) NOT NULL,
    required_minimum_output_raw numeric(20, 0) NOT NULL,
    maximum_network_fee_lamports numeric(20, 0) NOT NULL,
    maximum_wallet_native_debit_lamports_raw numeric(20, 0) NOT NULL,
    order_expires_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    status text NOT NULL,
    attempts integer NOT NULL DEFAULT 1,
    actual_input_amount_raw numeric(20, 0) NULL,
    actual_output_amount_raw numeric(20, 0) NULL,
    actual_network_fee_lamports numeric(20, 0) NULL,
    slot bigint NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT patok_brokerage_submissions_status_chk
        CHECK (status IN ('CLAIMED', 'SUBMITTED', 'UNKNOWN', 'CONFIRMED', 'FAILED', 'REJECTED', 'REVIEW_REQUIRED')),
    CONSTRAINT patok_brokerage_submissions_amount_chk
        CHECK (input_amount_raw > 0 AND required_minimum_output_raw > 0
            AND maximum_network_fee_lamports > 0
            AND maximum_wallet_native_debit_lamports_raw >= maximum_network_fee_lamports),
    CONSTRAINT patok_brokerage_submissions_decimals_chk
        CHECK (input_decimals BETWEEN 0 AND 255 AND output_decimals BETWEEN 0 AND 255),
    CONSTRAINT patok_brokerage_submissions_attempts_chk
        CHECK (attempts >= 1)
);

CREATE TABLE IF NOT EXISTS patok_oauth_grants (
    id uuid PRIMARY KEY,
    owner_sub text NOT NULL,
    external_auth_hash text UNIQUE NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    approved_at timestamptz NULL,
    revoked_at timestamptz NULL,
    UNIQUE (id, owner_sub)
);

CREATE TABLE IF NOT EXISTS patok_oauth_connections (
    id uuid PRIMARY KEY,
    grant_id uuid NOT NULL REFERENCES patok_oauth_grants (id),
    owner_sub text NOT NULL,
    client_id text NOT NULL,
    session_id text NOT NULL,
    name text NOT NULL,
    last_used_at timestamptz NOT NULL DEFAULT now(),
    token_expires_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    UNIQUE (owner_sub, client_id, session_id),
    FOREIGN KEY (grant_id, owner_sub)
        REFERENCES patok_oauth_grants (id, owner_sub)
);

CREATE INDEX IF NOT EXISTS patok_oauth_connections_active_idx
    ON patok_oauth_connections (owner_sub, last_used_at DESC)
    WHERE revoked_at IS NULL;

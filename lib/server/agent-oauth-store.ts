import { randomUUID, createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import type { OAuthConfig } from "./agent-oauth-claims";

export interface AuthorizeUseInput {
  grantId: string;
  ownerSub: string;
  clientId: string;
  sessionId: string;
  name: string;
  expiresAt: number;
  issuedAt: number;
  toolCall: boolean;
}

export interface OAuthConnectionSummary {
  id: string;
  name: string;
  lastUsedAt: string;
}

export async function reserveGrant(
  config: OAuthConfig,
  ownerSub: string,
  externalAuthId: string,
): Promise<string | null> {
  const sql = neon(config.databaseUrl);
  const id = randomUUID();
  const externalAuthHash = createHash("sha256")
    .update(externalAuthId)
    .digest("hex");

  const rows = await sql`
    INSERT INTO patok_oauth_grants (id, owner_sub, external_auth_hash)
    VALUES (${id}::uuid, ${ownerSub}, ${externalAuthHash})
    ON CONFLICT (external_auth_hash) DO NOTHING
    RETURNING id
  `;

  return (rows[0]?.id as string | undefined) ?? null;
}

export async function approveGrant(
  config: OAuthConfig,
  grantId: string,
  ownerSub: string,
): Promise<void> {
  const sql = neon(config.databaseUrl);

  const rows = await sql`
    UPDATE patok_oauth_grants
    SET approved_at = COALESCE(approved_at, now())
    WHERE id = ${grantId}::uuid
      AND owner_sub = ${ownerSub}
      AND revoked_at IS NULL
    RETURNING id
  `;

  if (rows.length === 0) {
    throw new Error("OAuth grant is not available for approval");
  }
}

export async function listConnections(
  config: OAuthConfig,
  ownerSub: string,
): Promise<OAuthConnectionSummary[]> {
  const sql = neon(config.databaseUrl);

  const rows = await sql`
    SELECT c.id, c.name, c.last_used_at
    FROM patok_oauth_connections c
    JOIN patok_oauth_grants g ON g.id = c.grant_id
    WHERE c.owner_sub = ${ownerSub}
      AND c.revoked_at IS NULL
      AND c.token_expires_at > now()
      AND g.owner_sub = ${ownerSub}
      AND g.approved_at IS NOT NULL
      AND g.revoked_at IS NULL
    ORDER BY c.last_used_at DESC NULLS LAST
  `;

  return rows.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    lastUsedAt: new Date(row.last_used_at as string | Date).toISOString(),
  }));
}

export async function revokeConnection(
  config: OAuthConfig,
  ownerSub: string,
  id: string,
): Promise<boolean> {
  const sql = neon(config.databaseUrl);

  const rows = await sql`
    WITH revoked_connection AS (
      UPDATE patok_oauth_connections
      SET revoked_at = now()
      WHERE id = ${id}::uuid
        AND owner_sub = ${ownerSub}
        AND revoked_at IS NULL
      RETURNING grant_id
    ),
    revoked_grant AS (
      UPDATE patok_oauth_grants g
      SET revoked_at = now()
      FROM revoked_connection rc
      WHERE g.id = rc.grant_id
        AND g.owner_sub = ${ownerSub}
        AND g.revoked_at IS NULL
      RETURNING g.id
    )
    SELECT EXISTS (SELECT 1 FROM revoked_connection) AS revoked
  `;

  return Boolean(rows[0]?.revoked);
}

export async function authorizeUse(
  config: OAuthConfig,
  input: AuthorizeUseInput,
): Promise<boolean> {
  const sql = neon(config.databaseUrl);
  const {
    grantId,
    ownerSub,
    clientId,
    sessionId,
    name,
    expiresAt,
    issuedAt,
    toolCall,
  } = input;

  if (!toolCall) {
    const rows = await sql`
      SELECT EXISTS (
        SELECT 1
        FROM patok_oauth_grants g
        WHERE g.id = ${grantId}::uuid
          AND g.owner_sub = ${ownerSub}
          AND g.approved_at IS NOT NULL
          AND g.revoked_at IS NULL
          AND ${issuedAt}::double precision >= EXTRACT(EPOCH FROM g.approved_at) - 5
          AND ${expiresAt}::double precision > EXTRACT(EPOCH FROM now())
          AND NOT EXISTS (
            SELECT 1
            FROM patok_oauth_connections c
            WHERE c.owner_sub = ${ownerSub}
              AND c.client_id = ${clientId}
              AND c.session_id = ${sessionId}
              AND (c.revoked_at IS NOT NULL OR c.grant_id <> g.id)
          )
      ) AS authorized
    `;

    return Boolean(rows[0]?.authorized);
  }

  const rows = await sql`
    WITH valid_grant AS (
      SELECT g.id, g.owner_sub
      FROM patok_oauth_grants g
      WHERE g.id = ${grantId}::uuid
        AND g.owner_sub = ${ownerSub}
        AND g.approved_at IS NOT NULL
        AND g.revoked_at IS NULL
        AND ${issuedAt}::double precision >= EXTRACT(EPOCH FROM g.approved_at) - 5
        AND ${expiresAt}::double precision > EXTRACT(EPOCH FROM now())
    ),
    existing AS (
      SELECT c.id, c.grant_id, c.revoked_at
      FROM patok_oauth_connections c
      WHERE c.owner_sub = ${ownerSub}
        AND c.client_id = ${clientId}
        AND c.session_id = ${sessionId}
    ),
    upserted AS (
      INSERT INTO patok_oauth_connections (
        id,
        grant_id,
        owner_sub,
        client_id,
        session_id,
        name,
        last_used_at,
        token_expires_at,
        revoked_at
      )
      SELECT
        ${randomUUID()}::uuid,
        vg.id,
        ${ownerSub},
        ${clientId},
        ${sessionId},
        ${name},
        now(),
        to_timestamp(${expiresAt}::double precision),
        NULL
      FROM valid_grant vg
      WHERE NOT EXISTS (
        SELECT 1
        FROM existing e
        WHERE e.revoked_at IS NOT NULL OR e.grant_id <> vg.id
      )
      ON CONFLICT (owner_sub, client_id, session_id) DO UPDATE
      SET name = EXCLUDED.name,
          last_used_at = EXCLUDED.last_used_at,
          token_expires_at = EXCLUDED.token_expires_at
      WHERE patok_oauth_connections.revoked_at IS NULL
        AND patok_oauth_connections.grant_id = EXCLUDED.grant_id
        AND (
          patok_oauth_connections.token_expires_at IS DISTINCT FROM EXCLUDED.token_expires_at
          OR patok_oauth_connections.last_used_at IS NULL
          OR patok_oauth_connections.last_used_at <= now() - interval '1 minute'
        )
      RETURNING id
    ),
    valid_existing AS (
      SELECT 1
      FROM existing e
      JOIN valid_grant vg ON vg.id = e.grant_id
      WHERE e.revoked_at IS NULL
    )
    SELECT (
      EXISTS (SELECT 1 FROM upserted)
      OR EXISTS (SELECT 1 FROM valid_existing)
    ) AS authorized
  `;

  return Boolean(rows[0]?.authorized);
}

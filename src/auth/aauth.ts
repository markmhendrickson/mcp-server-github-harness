/**
 * AAuth verification — confirms the caller is a signed Ateles-swarm agent.
 *
 * Each MCP tool call carries an `aauth_token` (JWT signed with the agent's
 * private key, e.g. gryllus.json's ES256 key in ateles-private/keys/).
 * We verify the signature against the published JWKS at
 * https://markmhendrickson.com/.well-known/jwks.json, check `iss` and `sub`,
 * and return the verified sub so the rest of the pipeline can route by it.
 */

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

const JWKS_URI = process.env.AATELES_JWKS_URI ?? "https://markmhendrickson.com/.well-known/jwks.json";
const EXPECTED_ISS = process.env.AATELES_EXPECTED_ISS ?? "https://markmhendrickson.com";
const ALLOWED_SUBS = (process.env.AATELES_ALLOWED_SUBS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const jwks = createRemoteJWKSet(new URL(JWKS_URI));

export interface VerifiedAgent {
  sub: string;
  iss: string;
  kid: string;
  exp: number;
  payload: JWTPayload;
}

export class AAuthError extends Error {
  constructor(
    public readonly code:
      | "missing_token"
      | "invalid_token"
      | "wrong_issuer"
      | "subject_not_allowed"
      | "expired",
    message: string
  ) {
    super(message);
    this.name = "AAuthError";
  }
}

export async function verifyAAuthToken(token: string | undefined): Promise<VerifiedAgent> {
  if (!token) {
    throw new AAuthError("missing_token", "No aauth_token provided.");
  }

  let payload: JWTPayload;
  let header: { kid?: string };
  try {
    const result = await jwtVerify(token, jwks, {
      issuer: EXPECTED_ISS,
    });
    payload = result.payload;
    header = result.protectedHeader;
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("expired")) {
      throw new AAuthError("expired", `Token expired: ${msg}`);
    }
    throw new AAuthError("invalid_token", `Token verification failed: ${msg}`);
  }

  const sub = payload.sub;
  if (!sub) {
    throw new AAuthError("invalid_token", "Token missing sub claim.");
  }

  if (ALLOWED_SUBS.length > 0 && !ALLOWED_SUBS.includes(sub)) {
    throw new AAuthError(
      "subject_not_allowed",
      `Subject ${sub} not in AATELES_ALLOWED_SUBS. Add it to env or deny.`
    );
  }

  return {
    sub,
    iss: String(payload.iss),
    kid: String(header.kid ?? ""),
    exp: Number(payload.exp ?? 0),
    payload,
  };
}

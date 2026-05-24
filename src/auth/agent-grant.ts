/**
 * AgentGrant check — verifies the AAuth'd agent has rights to perform this
 * MCP tool call on the target repo.
 *
 * Looks up Neotoma agent_grant entities matching the sub+iss. A grant must:
 *   - have status == "active"
 *   - have a capability whose `op` matches the requested action
 *   - have a `repos` array that includes the target "owner/repo" (or "*" wildcard)
 *
 * The capabilities array uses two shapes:
 *
 *   Repo-scoped (used by github_harness):
 *     { op: "github_harness:write", repos: ["markmhendrickson/ateles"] }
 *     { op: "github_harness:read",  repos: ["*"] }
 *
 *   Entity-typed (used by Neotoma store/correct): not relevant here.
 *
 * Cached for 60s to avoid hammering Neotoma on every call.
 */

const CACHE_TTL_MS = 60_000;

function neotomaApiUrl(): string {
  return process.env.NEOTOMA_API_URL ?? "https://neotoma.markmhendrickson.com";
}

function neotomaBearer(): string | undefined {
  return process.env.NEOTOMA_BEARER_TOKEN;
}

interface Capability {
  op: string;
  repos?: string[];
  entity_types?: string[];
}

interface AgentGrant {
  entity_id: string;
  match_sub: string;
  match_iss: string;
  status: string;
  capabilities: Capability[];
}

interface CacheEntry {
  grants: AgentGrant[];
  fetched_at: number;
}

const cache = new Map<string, CacheEntry>();

export class AgentGrantError extends Error {
  constructor(
    public readonly code: "no_grant" | "wrong_capability" | "wrong_repo" | "lookup_failed",
    message: string
  ) {
    super(message);
    this.name = "AgentGrantError";
  }
}

/**
 * Classify a tool name as read or write. Used to pick the right capability op.
 */
export function toolAction(tool: string): "read" | "write" {
  const readOnly = new Set(["list_issues", "get_issue", "get_pr", "list_branches"]);
  return readOnly.has(tool) ? "read" : "write";
}

/**
 * Env-var fallback: HARNESS_GRANTS_JSON.
 *
 * Used until neotoma#932 lands and the agent_grant schema can store
 * github_harness ops with repo scopes. Format:
 *
 *   HARNESS_GRANTS_JSON='[
 *     {
 *       "match_sub": "gryllus@ateles-swarm",
 *       "match_iss": "https://markmhendrickson.com",
 *       "status": "active",
 *       "capabilities": [
 *         {"op": "github_harness:write", "repos": ["markmhendrickson/neotoma"]}
 *       ]
 *     }
 *   ]'
 *
 * When set, this list is the source of truth and Neotoma is not consulted.
 */
function envFallbackGrants(): AgentGrant[] | null {
  const raw = process.env.HARNESS_GRANTS_JSON;
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as Array<{
      match_sub: string;
      match_iss: string;
      status?: string;
      capabilities?: Capability[];
    }>;
    return parsed
      .filter((g) => (g.status ?? "active") === "active")
      .map((g, i) => ({
        entity_id: `env:harness-grant-${i}`,
        match_sub: g.match_sub,
        match_iss: g.match_iss,
        status: g.status ?? "active",
        capabilities: g.capabilities ?? [],
      }));
  } catch (err) {
    process.stderr.write(
      `[agent-grant] HARNESS_GRANTS_JSON parse failed: ${(err as Error).message}\n`
    );
    return null;
  }
}

async function fetchGrants(sub: string, iss: string): Promise<AgentGrant[]> {
  const cacheKey = `${sub}|${iss}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetched_at < CACHE_TTL_MS) {
    return cached.grants;
  }

  // Env-var allowlist takes precedence when set. Unblocks swarm before
  // neotoma#932 lands. When unset, fall through to Neotoma lookup.
  const envGrants = envFallbackGrants();
  if (envGrants !== null) {
    const matched = envGrants.filter(
      (g) => g.match_sub === sub && g.match_iss === iss
    );
    cache.set(cacheKey, { grants: matched, fetched_at: Date.now() });
    return matched;
  }

  const bearer = neotomaBearer();
  if (!bearer) {
    throw new AgentGrantError(
      "lookup_failed",
      "NEOTOMA_BEARER_TOKEN not set; cannot verify AgentGrant."
    );
  }

  const url = new URL("/retrieve_entities", neotomaApiUrl());
  const body = {
    entity_type: "agent_grant",
    limit: 50,
    include_snapshots: true,
  };

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new AgentGrantError(
      "lookup_failed",
      `Failed to reach Neotoma: ${(err as Error).message}`
    );
  }

  if (!response.ok) {
    throw new AgentGrantError(
      "lookup_failed",
      `Neotoma returned ${response.status}: ${await response.text().catch(() => "")}`
    );
  }

  const data = (await response.json()) as {
    entities?: Array<{
      entity_id: string;
      snapshot?: {
        match_sub?: string;
        match_iss?: string;
        status?: string;
        capabilities?: Capability[];
      };
    }>;
  };

  const grants = (data.entities ?? [])
    .filter(
      (e) =>
        e.snapshot?.match_sub === sub &&
        e.snapshot?.match_iss === iss &&
        e.snapshot?.status === "active"
    )
    .map((e) => ({
      entity_id: e.entity_id,
      match_sub: e.snapshot!.match_sub!,
      match_iss: e.snapshot!.match_iss!,
      status: e.snapshot!.status!,
      capabilities: e.snapshot!.capabilities ?? [],
    }));

  cache.set(cacheKey, { grants, fetched_at: Date.now() });
  return grants;
}

/**
 * Check that the agent (identified by sub+iss) is allowed to call `tool`
 * against `owner/repo`. Throws AgentGrantError on denial.
 */
export async function checkAgentGrant(opts: {
  sub: string;
  iss: string;
  tool: string;
  owner: string;
  repo: string;
}): Promise<{ grant_id: string; capability_op: string }> {
  const grants = await fetchGrants(opts.sub, opts.iss);

  if (grants.length === 0) {
    throw new AgentGrantError(
      "no_grant",
      `No active agent_grant found for sub=${opts.sub} iss=${opts.iss}.`
    );
  }

  const action = toolAction(opts.tool);
  const requiredOp = `github_harness:${action}`;
  const targetRepo = `${opts.owner}/${opts.repo}`;

  for (const grant of grants) {
    for (const cap of grant.capabilities) {
      // Accept exact op match OR write grant covers read calls too.
      const opMatches =
        cap.op === requiredOp ||
        (action === "read" && cap.op === "github_harness:write") ||
        cap.op === "github_harness:*";
      if (!opMatches) continue;

      const repos = cap.repos ?? [];
      const repoMatches = repos.includes("*") || repos.includes(targetRepo);
      if (!repoMatches) continue;

      return { grant_id: grant.entity_id, capability_op: cap.op };
    }
  }

  throw new AgentGrantError(
    "wrong_capability",
    `No capability in active grants allows ${requiredOp} on ${targetRepo} for ${opts.sub}.`
  );
}

/** Test helper — wipes the cache so tests can mock grants. */
export function _resetGrantCache(): void {
  cache.clear();
}

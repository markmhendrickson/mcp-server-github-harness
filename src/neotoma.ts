/**
 * Neotoma observation recorder.
 *
 * Every tool call is recorded as an observation in Neotoma so we can answer
 * "which agent did what, under which GitHub identity, when, and with what result?"
 *
 * Fire-and-forget — the MCP tool call should not fail if Neotoma is briefly
 * unreachable. Errors are surfaced to stderr and swallowed at the caller.
 */

const NEOTOMA_API_URL = process.env.NEOTOMA_API_URL ?? "https://neotoma.markmhendrickson.com";
const NEOTOMA_BEARER = process.env.NEOTOMA_BEARER_TOKEN;

export interface ObservationInput {
  tool: string;
  agent_sub: string;
  grant_id: string;
  capability_op: string;
  pat_attribution: string;
  owner: string;
  repo: string;
  started_at: string;
  finished_at: string;
  success: boolean;
  result_summary?: string;
  error?: string;
}

export async function recordObservation(o: ObservationInput): Promise<void> {
  if (!NEOTOMA_BEARER) {
    // Dev mode without Neotoma — silent no-op.
    return;
  }
  const body = {
    entities: [
      {
        entity_type: "github_harness_call",
        tool: o.tool,
        agent_sub: o.agent_sub,
        grant_id: o.grant_id,
        capability_op: o.capability_op,
        pat_attribution: o.pat_attribution,
        owner: o.owner,
        repo: o.repo,
        started_at: o.started_at,
        finished_at: o.finished_at,
        success: o.success,
        result_summary: o.result_summary,
        error: o.error,
      },
    ],
    idempotency_key: `harness-${o.tool}-${o.agent_sub}-${o.started_at}`,
  };
  try {
    await fetch(`${NEOTOMA_API_URL}/store`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${NEOTOMA_BEARER}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    process.stderr.write(
      `[neotoma] observation failed: ${(err as Error).message}\n`
    );
  }
}

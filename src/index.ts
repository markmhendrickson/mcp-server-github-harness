#!/usr/bin/env node
/**
 * github_harness MCP server entry point.
 *
 * Each tool call:
 *   1. Verifies the inbound AAuth token (which agent is asking)
 *   2. Looks up the right GitHub PAT for the target repo (which identity acts)
 *   3. Runs the tool
 *   4. Records a Neotoma observation linking (agent_sub → pat_attribution → result)
 *
 * Transport: stdio by default (standard MCP). Set MCP_TRANSPORT=http for hosted.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { zodToJsonSchema } from "zod-to-json-schema";

import { verifyAAuthToken, AAuthError } from "./auth/aauth.js";
import { patAttribution, PATNotConfiguredError } from "./auth/pat-loader.js";
import { checkAgentGrant, AgentGrantError } from "./auth/agent-grant.js";
import {
  listIssues,
  listIssuesInput,
  getIssue,
  getIssueInput,
  createIssue,
  createIssueInput,
  addComment,
  addCommentInput,
  updateLabels,
  updateLabelsInput,
} from "./tools/issues.js";
import {
  createPR,
  createPRInput,
  getPR,
  getPRInput,
  reviewPR,
  reviewPRInput,
  mergePR,
  mergePRInput,
} from "./tools/pulls.js";
import {
  createBranch,
  createBranchInput,
  applyPatch,
  applyPatchInput,
  commitTree,
  commitTreeInput,
  listBranches,
  listBranchesInput,
} from "./tools/branches.js";
import { recordObservation } from "./neotoma.js";

// ─── Tool registry ───────────────────────────────────────────────────────────

const tools = {
  list_issues: { schema: listIssuesInput, fn: listIssues },
  get_issue: { schema: getIssueInput, fn: getIssue },
  create_issue: { schema: createIssueInput, fn: createIssue },
  add_comment: { schema: addCommentInput, fn: addComment },
  update_labels: { schema: updateLabelsInput, fn: updateLabels },
  create_pr: { schema: createPRInput, fn: createPR },
  get_pr: { schema: getPRInput, fn: getPR },
  review_pr: { schema: reviewPRInput, fn: reviewPR },
  merge_pr: { schema: mergePRInput, fn: mergePR },
  create_branch: { schema: createBranchInput, fn: createBranch },
  apply_patch: { schema: applyPatchInput, fn: applyPatch },
  commit_tree: { schema: commitTreeInput, fn: commitTree },
  list_branches: { schema: listBranchesInput, fn: listBranches },
} as const;

type ToolName = keyof typeof tools;

// ─── MCP server ──────────────────────────────────────────────────────────────

const server = new Server(
  {
    name: "github_harness",
    version: "0.1.0",
  },
  {
    capabilities: { tools: {} },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: Object.entries(tools).map(([name, t]) => ({
      name,
      description: `github_harness.${name}`,
      inputSchema: {
        ...zodToJsonSchema(t.schema),
        // Every tool requires an aauth_token in addition to its declared args.
        properties: {
          ...(zodToJsonSchema(t.schema) as { properties?: object }).properties,
          aauth_token: {
            type: "string",
            description: "AAuth JWT signed by the calling agent.",
          },
        },
        required: [
          ...((zodToJsonSchema(t.schema) as { required?: string[] }).required ?? []),
          "aauth_token",
        ],
      },
    })),
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name as ToolName;
  const tool = tools[name];
  if (!tool) {
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
    };
  }

  const { aauth_token, ...rawArgs } = (req.params.arguments ?? {}) as Record<
    string,
    unknown
  >;

  // 1. Verify caller.
  let agent;
  try {
    agent = await verifyAAuthToken(aauth_token as string | undefined);
  } catch (err) {
    const e = err as AAuthError;
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `AAuth verification failed [${e.code}]: ${e.message}`,
        },
      ],
    };
  }

  // 2. Validate args.
  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      isError: true,
      content: [
        { type: "text", text: `Invalid args: ${parsed.error.message}` },
      ],
    };
  }

  const { owner, repo } = parsed.data as { owner: string; repo: string };

  // 3. Check AgentGrant — does this agent have rights to act on this repo?
  let grant;
  try {
    grant = await checkAgentGrant({
      sub: agent.sub,
      iss: agent.iss,
      tool: name,
      owner,
      repo,
    });
  } catch (err) {
    const e = err as AgentGrantError;
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `AgentGrant denied [${e.code}]: ${e.message}`,
        },
      ],
    };
  }

  // 4. Run tool, recording attribution + result.
  const startedAt = new Date().toISOString();
  try {
    const result = await (tool.fn as (a: unknown) => Promise<unknown>)(parsed.data);
    await recordObservation({
      tool: name,
      agent_sub: agent.sub,
      grant_id: grant.grant_id,
      capability_op: grant.capability_op,
      pat_attribution: patAttribution(owner, repo),
      owner,
      repo,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      success: true,
      result_summary: JSON.stringify(result).slice(0, 500),
    }).catch(() => {
      // Don't fail tool calls if observation recording fails.
    });
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    const msg = (err as Error).message;
    await recordObservation({
      tool: name,
      agent_sub: agent.sub,
      grant_id: grant.grant_id,
      capability_op: grant.capability_op,
      pat_attribution: patAttribution(owner, repo),
      owner,
      repo,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      success: false,
      error: msg,
    }).catch(() => {});
    if (err instanceof PATNotConfiguredError) {
      return {
        isError: true,
        content: [{ type: "text", text: msg }],
      };
    }
    return {
      isError: true,
      content: [{ type: "text", text: `Tool failed: ${msg}` }],
    };
  }
});

// ─── Transport ───────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // No console.log here — stdio transport uses stdout for protocol.
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${(err as Error).message}\n`);
  process.exit(1);
});

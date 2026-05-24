import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  checkAgentGrant,
  AgentGrantError,
  toolAction,
  _resetGrantCache,
} from "./agent-grant.js";

describe("toolAction", () => {
  it("classifies read tools", () => {
    expect(toolAction("list_issues")).toBe("read");
    expect(toolAction("get_issue")).toBe("read");
    expect(toolAction("get_pr")).toBe("read");
    expect(toolAction("list_branches")).toBe("read");
  });

  it("classifies everything else as write", () => {
    expect(toolAction("create_issue")).toBe("write");
    expect(toolAction("add_comment")).toBe("write");
    expect(toolAction("merge_pr")).toBe("write");
    expect(toolAction("apply_patch")).toBe("write");
  });
});

describe("checkAgentGrant", () => {
  const originalFetch = global.fetch;
  const originalBearer = process.env.NEOTOMA_BEARER_TOKEN;

  beforeEach(() => {
    _resetGrantCache();
    process.env.NEOTOMA_BEARER_TOKEN = "test-bearer";
    delete process.env.HARNESS_GRANTS_JSON;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalBearer) {
      process.env.NEOTOMA_BEARER_TOKEN = originalBearer;
    } else {
      delete process.env.NEOTOMA_BEARER_TOKEN;
    }
    delete process.env.HARNESS_GRANTS_JSON;
  });

  function mockGrants(entities: unknown[]): void {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entities }),
      text: async () => "",
    }) as unknown as typeof fetch;
  }

  it("allows write tool when grant covers it", async () => {
    mockGrants([
      {
        entity_id: "ent_grant_1",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [
            { op: "github_harness:write", repos: ["markmhendrickson/neotoma"] },
          ],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "markmhendrickson",
      repo: "neotoma",
    });

    expect(result.grant_id).toBe("ent_grant_1");
    expect(result.capability_op).toBe("github_harness:write");
  });

  it("allows read tool when grant has write capability", async () => {
    mockGrants([
      {
        entity_id: "ent_grant_2",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [
            { op: "github_harness:write", repos: ["markmhendrickson/neotoma"] },
          ],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "list_issues",
      owner: "markmhendrickson",
      repo: "neotoma",
    });

    expect(result.grant_id).toBe("ent_grant_2");
  });

  it("rejects when no grant matches sub", async () => {
    mockGrants([
      {
        entity_id: "ent_other",
        snapshot: {
          match_sub: "other@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:write", repos: ["*"] }],
        },
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toThrow(AgentGrantError);
  });

  it("rejects when grant is inactive", async () => {
    mockGrants([
      {
        entity_id: "ent_inactive",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "revoked",
          capabilities: [{ op: "github_harness:write", repos: ["*"] }],
        },
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "no_grant" });
  });

  it("rejects write tool when only read capability granted", async () => {
    mockGrants([
      {
        entity_id: "ent_readonly",
        snapshot: {
          match_sub: "menura@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:read", repos: ["*"] }],
        },
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "menura@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "wrong_capability" });
  });

  it("rejects when repo not in capability repos list", async () => {
    mockGrants([
      {
        entity_id: "ent_scoped",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [
            { op: "github_harness:write", repos: ["markmhendrickson/ateles"] },
          ],
        },
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "wrong_capability" });
  });

  it("accepts wildcard repos: ['*']", async () => {
    mockGrants([
      {
        entity_id: "ent_wildcard",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:write", repos: ["*"] }],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "anything",
      repo: "anywhere",
    });

    expect(result.grant_id).toBe("ent_wildcard");
  });

  it("accepts github_harness:* superop", async () => {
    mockGrants([
      {
        entity_id: "ent_super",
        snapshot: {
          match_sub: "onychomys@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:*", repos: ["*"] }],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "onychomys@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "merge_pr",
      owner: "markmhendrickson",
      repo: "neotoma",
    });

    expect(result.capability_op).toBe("github_harness:*");
  });

  it("throws lookup_failed when Neotoma is unreachable", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) as unknown as typeof fetch;

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "lookup_failed" });
  });

  it("throws lookup_failed when NEOTOMA_BEARER_TOKEN is missing", async () => {
    delete process.env.NEOTOMA_BEARER_TOKEN;

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toThrow(/NEOTOMA_BEARER_TOKEN/);
  });

  it("uses HARNESS_GRANTS_JSON when set, skipping Neotoma", async () => {
    process.env.HARNESS_GRANTS_JSON = JSON.stringify([
      {
        match_sub: "gryllus@ateles-swarm",
        match_iss: "https://markmhendrickson.com",
        status: "active",
        capabilities: [
          {
            op: "github_harness:write",
            repos: ["markmhendrickson/neotoma"],
          },
        ],
      },
    ]);
    const fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "markmhendrickson",
      repo: "neotoma",
    });

    expect(result.grant_id).toMatch(/^env:/);
    expect(result.capability_op).toBe("github_harness:write");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("env fallback rejects unknown subs", async () => {
    process.env.HARNESS_GRANTS_JSON = JSON.stringify([
      {
        match_sub: "gryllus@ateles-swarm",
        match_iss: "https://markmhendrickson.com",
        status: "active",
        capabilities: [{ op: "github_harness:write", repos: ["*"] }],
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "intruder@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "no_grant" });
  });

  it("env fallback respects status: revoked", async () => {
    process.env.HARNESS_GRANTS_JSON = JSON.stringify([
      {
        match_sub: "gryllus@ateles-swarm",
        match_iss: "https://markmhendrickson.com",
        status: "revoked",
        capabilities: [{ op: "github_harness:write", repos: ["*"] }],
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "no_grant" });
  });

  it("env fallback enforces repo scope", async () => {
    process.env.HARNESS_GRANTS_JSON = JSON.stringify([
      {
        match_sub: "gryllus@ateles-swarm",
        match_iss: "https://markmhendrickson.com",
        status: "active",
        capabilities: [
          { op: "github_harness:write", repos: ["markmhendrickson/ateles"] },
        ],
      },
    ]);

    await expect(
      checkAgentGrant({
        sub: "gryllus@ateles-swarm",
        iss: "https://markmhendrickson.com",
        tool: "create_pr",
        owner: "markmhendrickson",
        repo: "neotoma",
      })
    ).rejects.toMatchObject({ code: "wrong_capability" });
  });

  it("falls through to Neotoma when HARNESS_GRANTS_JSON is empty string", async () => {
    process.env.HARNESS_GRANTS_JSON = "";
    mockGrants([
      {
        entity_id: "ent_neo",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:write", repos: ["*"] }],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "x",
      repo: "y",
    });

    expect(result.grant_id).toBe("ent_neo");
  });

  it("malformed HARNESS_GRANTS_JSON falls through to Neotoma", async () => {
    process.env.HARNESS_GRANTS_JSON = "not-valid-json";
    mockGrants([
      {
        entity_id: "ent_neo",
        snapshot: {
          match_sub: "gryllus@ateles-swarm",
          match_iss: "https://markmhendrickson.com",
          status: "active",
          capabilities: [{ op: "github_harness:write", repos: ["*"] }],
        },
      },
    ]);

    const result = await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "x",
      repo: "y",
    });

    expect(result.grant_id).toBe("ent_neo");
  });

  it("caches grants within TTL window", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        entities: [
          {
            entity_id: "ent_cached",
            snapshot: {
              match_sub: "gryllus@ateles-swarm",
              match_iss: "https://markmhendrickson.com",
              status: "active",
              capabilities: [{ op: "github_harness:write", repos: ["*"] }],
            },
          },
        ],
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "create_pr",
      owner: "x",
      repo: "y",
    });
    await checkAgentGrant({
      sub: "gryllus@ateles-swarm",
      iss: "https://markmhendrickson.com",
      tool: "list_issues",
      owner: "x",
      repo: "y",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

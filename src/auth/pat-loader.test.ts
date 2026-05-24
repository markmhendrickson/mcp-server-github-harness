import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadPAT, patAttribution, PATNotConfiguredError } from "./pat-loader.js";

describe("pat-loader", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Clear any PAT vars that might leak between tests.
    for (const k of Object.keys(process.env)) {
      if (k.startsWith("GITHUB_PAT_")) delete process.env[k];
    }
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("loads the per-repo PAT when set", () => {
    process.env.GITHUB_PAT_MARKMHENDRICKSON_NEOTOMA = "gho_neotoma_token";
    expect(loadPAT("markmhendrickson", "neotoma")).toBe("gho_neotoma_token");
  });

  it("normalizes hyphens to underscores in repo names", () => {
    process.env.GITHUB_PAT_MARKMHENDRICKSON_MCP_SERVER_BITCOIN = "gho_btc_token";
    expect(loadPAT("markmhendrickson", "mcp-server-bitcoin")).toBe("gho_btc_token");
  });

  it("falls back to GITHUB_PAT_FALLBACK when no per-repo match", () => {
    process.env.GITHUB_PAT_FALLBACK = "gho_fallback";
    expect(loadPAT("acme", "widgets")).toBe("gho_fallback");
  });

  it("prefers per-repo over fallback", () => {
    process.env.GITHUB_PAT_FALLBACK = "gho_fallback";
    process.env.GITHUB_PAT_ACME_WIDGETS = "gho_specific";
    expect(loadPAT("acme", "widgets")).toBe("gho_specific");
  });

  it("throws PATNotConfiguredError when nothing matches", () => {
    expect(() => loadPAT("acme", "widgets")).toThrow(PATNotConfiguredError);
  });

  it("patAttribution reports which env var supplied the token", () => {
    process.env.GITHUB_PAT_ACME_WIDGETS = "gho_specific";
    expect(patAttribution("acme", "widgets")).toBe("GITHUB_PAT_ACME_WIDGETS");
  });

  it("patAttribution reports fallback when used", () => {
    process.env.GITHUB_PAT_FALLBACK = "gho_fallback";
    expect(patAttribution("acme", "widgets")).toBe("GITHUB_PAT_FALLBACK");
  });
});

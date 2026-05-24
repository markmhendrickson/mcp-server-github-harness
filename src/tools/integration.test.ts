/**
 * Integration tests — runs against a real GitHub sandbox repo.
 *
 * Skipped unless the following env vars are set:
 *   - HARNESS_INTEGRATION_OWNER (default: markmhendrickson)
 *   - HARNESS_INTEGRATION_REPO  (e.g. "harness-sandbox")
 *   - HARNESS_INTEGRATION_PAT   (PAT with repo scope on the sandbox)
 *
 * Lifecycle exercised: create issue → comment → label → branch →
 * commit_tree (multi-file) → create PR → close issue → delete branch.
 *
 * Each test cleans up after itself; if a test fails mid-run, the next
 * run's setup will skip past stale artifacts (issues by title prefix).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { _resetClientCache } from "../github-client.js";
import {
  createIssue,
  addComment,
  updateLabels,
  getIssue,
} from "./issues.js";
import { createPR, getPR } from "./pulls.js";
import {
  createBranch,
  commitTree,
  listBranches,
} from "./branches.js";

const OWNER = process.env.HARNESS_INTEGRATION_OWNER ?? "markmhendrickson";
const REPO = process.env.HARNESS_INTEGRATION_REPO;
const PAT = process.env.HARNESS_INTEGRATION_PAT;

const skip = !REPO || !PAT;
const describeIntegration = skip ? describe.skip : describe;

if (skip) {
  // eslint-disable-next-line no-console
  console.log(
    "[integration] Skipped — set HARNESS_INTEGRATION_REPO + HARNESS_INTEGRATION_PAT to run."
  );
}

// Tag tests can use to identify their artifacts.
const RUN_TAG = `harness-it-${Date.now().toString(36)}`;
const ISSUE_TITLE = `[${RUN_TAG}] integration test issue`;
const BRANCH = `harness-it/${RUN_TAG}`;
const PR_TITLE = `[${RUN_TAG}] integration test PR`;

describeIntegration("github_harness integration", () => {
  let issueNumber: number | undefined;
  let prNumber: number | undefined;

  beforeAll(() => {
    // Inject the PAT into the env var the loader expects for this repo,
    // and clear any cached Octokit so it picks up the new PAT.
    const envKey = `GITHUB_PAT_${OWNER.toUpperCase().replace(/-/g, "_")}_${REPO!
      .toUpperCase()
      .replace(/-/g, "_")}`;
    process.env[envKey] = PAT;
    _resetClientCache();
  });

  afterAll(async () => {
    // Best-effort cleanup. Failures here are logged but don't fail the suite.
    try {
      if (prNumber) {
        // Close PR via review_pr→COMMENT then close issue endpoint.
        const gh = (await import("../github-client.js")).getClient(OWNER, REPO!);
        await gh.rest.pulls
          .update({ owner: OWNER, repo: REPO!, pull_number: prNumber, state: "closed" })
          .catch(() => {});
      }
      if (issueNumber) {
        const gh = (await import("../github-client.js")).getClient(OWNER, REPO!);
        await gh.rest.issues
          .update({ owner: OWNER, repo: REPO!, issue_number: issueNumber, state: "closed" })
          .catch(() => {});
      }
      // Delete branch.
      const gh = (await import("../github-client.js")).getClient(OWNER, REPO!);
      await gh.rest.git
        .deleteRef({ owner: OWNER, repo: REPO!, ref: `heads/${BRANCH}` })
        .catch(() => {});
    } catch {
      // ignore
    }
  });

  it("creates an issue", async () => {
    const result = await createIssue({
      owner: OWNER,
      repo: REPO!,
      title: ISSUE_TITLE,
      body: "Created by github_harness integration test. Safe to close.",
      labels: ["test"],
    });
    expect(result.number).toBeGreaterThan(0);
    expect(result.url).toContain(`${OWNER}/${REPO}/issues/${result.number}`);
    issueNumber = result.number;
  });

  it("adds a comment to the issue", async () => {
    expect(issueNumber).toBeDefined();
    const result = await addComment({
      owner: OWNER,
      repo: REPO!,
      number: issueNumber!,
      body: "Integration test comment.",
    });
    expect(result.id).toBeGreaterThan(0);
  });

  it("updates labels", async () => {
    expect(issueNumber).toBeDefined();
    const result = await updateLabels({
      owner: OWNER,
      repo: REPO!,
      number: issueNumber!,
      add: ["integration-test"],
      remove: [],
    });
    expect(result.labels).toContain("integration-test");
  });

  it("reads issue back with comments", async () => {
    expect(issueNumber).toBeDefined();
    const issue = await getIssue({
      owner: OWNER,
      repo: REPO!,
      number: issueNumber!,
      include_comments: true,
    });
    expect(issue["title"]).toBe(ISSUE_TITLE);
    const comments = issue["comments"] as Array<{ body: string }>;
    expect(comments.length).toBeGreaterThan(0);
  });

  it("creates a branch from main", async () => {
    const result = await createBranch({
      owner: OWNER,
      repo: REPO!,
      name: BRANCH,
      from: "main",
    });
    expect(result.name).toBe(BRANCH);
    expect(result.sha).toMatch(/^[a-f0-9]+$/);
  });

  it("commits a multi-file tree to the branch", async () => {
    const result = await commitTree({
      owner: OWNER,
      repo: REPO!,
      branch: BRANCH,
      message: `${RUN_TAG}: integration test commit`,
      files: [
        {
          path: `.harness-it/${RUN_TAG}/a.txt`,
          content: "file A\n",
        },
        {
          path: `.harness-it/${RUN_TAG}/b.txt`,
          content: "file B\n",
        },
      ],
    });
    expect(result.sha).toMatch(/^[a-f0-9]+$/);
  });

  it("opens a PR from the branch", async () => {
    expect(issueNumber).toBeDefined();
    const result = await createPR({
      owner: OWNER,
      repo: REPO!,
      head: BRANCH,
      base: "main",
      title: PR_TITLE,
      body: `Closes #${issueNumber}\n\nIntegration test PR.`,
      draft: true,
    });
    expect(result.number).toBeGreaterThan(0);
    prNumber = result.number;
  });

  it("reads PR back with reviews + checks", async () => {
    expect(prNumber).toBeDefined();
    const pr = await getPR({
      owner: OWNER,
      repo: REPO!,
      number: prNumber!,
    });
    expect(pr.title).toBe(PR_TITLE);
    expect(pr.head).toBe(BRANCH);
    expect(pr.base).toBe("main");
    expect(Array.isArray(pr.reviews)).toBe(true);
    expect(Array.isArray(pr.checks)).toBe(true);
  });

  it("lists branches and sees the test branch", async () => {
    const branches = await listBranches({
      owner: OWNER,
      repo: REPO!,
      per_page: 100,
    });
    const names = branches.map((b) => b.name);
    expect(names).toContain(BRANCH);
  });
});

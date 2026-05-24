/**
 * Branch + commit tools — create branches, apply patches, list refs.
 *
 * apply_patch operates on the GitHub git tree directly via the contents API
 * (one file = one API call). For multi-file commits, use commit_tree which
 * builds a single commit from a batch of files via the lower-level git data API.
 *
 * No local checkout, no worktree. The harness is the only place git state
 * exists outside GitHub itself.
 */

import { z } from "zod";
import { getClient } from "../github-client.js";

// ─── create_branch ───────────────────────────────────────────────────────────

export const createBranchInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  name: z.string().min(1),
  from: z.string().min(1).default("main"),
});

export async function createBranch(args: z.infer<typeof createBranchInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data: src } = await gh.rest.git.getRef({
    owner: args.owner,
    repo: args.repo,
    ref: `heads/${args.from}`,
  });
  const { data } = await gh.rest.git.createRef({
    owner: args.owner,
    repo: args.repo,
    ref: `refs/heads/${args.name}`,
    sha: src.object.sha,
  });
  return { name: args.name, sha: data.object.sha };
}

// ─── apply_patch ─────────────────────────────────────────────────────────────
// One file per call. Use commit_tree (below) for multi-file commits.

export const applyPatchInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
  content: z.string(),
  message: z.string().min(1),
});

export async function applyPatch(args: z.infer<typeof applyPatchInput>) {
  const gh = getClient(args.owner, args.repo);
  // Look up existing file SHA (required for updates; absent for creates).
  let existingSha: string | undefined;
  try {
    const { data } = await gh.rest.repos.getContent({
      owner: args.owner,
      repo: args.repo,
      path: args.path,
      ref: args.branch,
    });
    if (!Array.isArray(data) && "sha" in data) existingSha = data.sha;
  } catch {
    // 404 → new file.
  }
  const { data } = await gh.rest.repos.createOrUpdateFileContents({
    owner: args.owner,
    repo: args.repo,
    path: args.path,
    branch: args.branch,
    message: args.message,
    content: Buffer.from(args.content, "utf-8").toString("base64"),
    sha: existingSha,
  });
  return {
    sha: data.commit.sha,
    url: data.commit.html_url,
  };
}

// ─── commit_tree ─────────────────────────────────────────────────────────────
// Multi-file atomic commit via the git data API.

export const commitTreeInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  branch: z.string().min(1),
  message: z.string().min(1),
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        content: z.string(),
      })
    )
    .min(1),
});

export async function commitTree(args: z.infer<typeof commitTreeInput>) {
  const gh = getClient(args.owner, args.repo);

  const { data: ref } = await gh.rest.git.getRef({
    owner: args.owner,
    repo: args.repo,
    ref: `heads/${args.branch}`,
  });
  const parentSha = ref.object.sha;
  const { data: parentCommit } = await gh.rest.git.getCommit({
    owner: args.owner,
    repo: args.repo,
    commit_sha: parentSha,
  });

  // Create blobs.
  const blobs = await Promise.all(
    args.files.map(async (f) => {
      const { data } = await gh.rest.git.createBlob({
        owner: args.owner,
        repo: args.repo,
        content: f.content,
        encoding: "utf-8",
      });
      return { path: f.path, sha: data.sha };
    })
  );

  const { data: tree } = await gh.rest.git.createTree({
    owner: args.owner,
    repo: args.repo,
    base_tree: parentCommit.tree.sha,
    tree: blobs.map((b) => ({
      path: b.path,
      mode: "100644",
      type: "blob",
      sha: b.sha,
    })),
  });

  const { data: commit } = await gh.rest.git.createCommit({
    owner: args.owner,
    repo: args.repo,
    message: args.message,
    tree: tree.sha,
    parents: [parentSha],
  });

  await gh.rest.git.updateRef({
    owner: args.owner,
    repo: args.repo,
    ref: `heads/${args.branch}`,
    sha: commit.sha,
  });

  return { sha: commit.sha, url: commit.html_url };
}

// ─── list_branches ───────────────────────────────────────────────────────────

export const listBranchesInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  per_page: z.number().int().min(1).max(100).default(30),
});

export async function listBranches(args: z.infer<typeof listBranchesInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.repos.listBranches({
    owner: args.owner,
    repo: args.repo,
    per_page: args.per_page,
  });
  return data.map((b) => ({ name: b.name, sha: b.commit.sha }));
}

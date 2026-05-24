/**
 * Pull request tools — create, get, review, merge.
 */

import { z } from "zod";
import { getClient } from "../github-client.js";

// ─── create_pr ───────────────────────────────────────────────────────────────

export const createPRInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  head: z.string().min(1),
  base: z.string().min(1),
  title: z.string().min(1),
  body: z.string().optional(),
  draft: z.boolean().default(false),
});

export async function createPR(args: z.infer<typeof createPRInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.pulls.create({
    owner: args.owner,
    repo: args.repo,
    head: args.head,
    base: args.base,
    title: args.title,
    body: args.body,
    draft: args.draft,
  });
  return { number: data.number, url: data.html_url, state: data.state };
}

// ─── get_pr ──────────────────────────────────────────────────────────────────

export const getPRInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
});

export async function getPR(args: z.infer<typeof getPRInput>) {
  const gh = getClient(args.owner, args.repo);
  const [{ data: pr }, { data: reviews }, { data: checks }] = await Promise.all([
    gh.rest.pulls.get({
      owner: args.owner,
      repo: args.repo,
      pull_number: args.number,
    }),
    gh.rest.pulls.listReviews({
      owner: args.owner,
      repo: args.repo,
      pull_number: args.number,
      per_page: 100,
    }),
    gh.rest.checks.listForRef({
      owner: args.owner,
      repo: args.repo,
      ref: `pull/${args.number}/head`,
      per_page: 100,
    }),
  ]);
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    state: pr.state,
    merged: pr.merged,
    mergeable: pr.mergeable,
    head: pr.head.ref,
    base: pr.base.ref,
    author: pr.user?.login,
    url: pr.html_url,
    reviews: reviews.map((r) => ({
      reviewer: r.user?.login,
      state: r.state,
      submitted_at: r.submitted_at,
    })),
    checks: checks.check_runs.map((c) => ({
      name: c.name,
      status: c.status,
      conclusion: c.conclusion,
    })),
  };
}

// ─── review_pr ───────────────────────────────────────────────────────────────

export const reviewPRInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  event: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]),
  body: z.string().optional(),
});

export async function reviewPR(args: z.infer<typeof reviewPRInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.pulls.createReview({
    owner: args.owner,
    repo: args.repo,
    pull_number: args.number,
    event: args.event,
    body: args.body,
  });
  return { id: data.id, state: data.state };
}

// ─── merge_pr ────────────────────────────────────────────────────────────────

export const mergePRInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  method: z.enum(["merge", "squash", "rebase"]).default("squash"),
  delete_branch: z.boolean().default(true),
});

export async function mergePR(args: z.infer<typeof mergePRInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.pulls.merge({
    owner: args.owner,
    repo: args.repo,
    pull_number: args.number,
    merge_method: args.method,
  });
  if (args.delete_branch) {
    const { data: pr } = await gh.rest.pulls.get({
      owner: args.owner,
      repo: args.repo,
      pull_number: args.number,
    });
    await gh.rest.git
      .deleteRef({
        owner: args.owner,
        repo: args.repo,
        ref: `heads/${pr.head.ref}`,
      })
      .catch(() => {
        // Branch may have been deleted by GitHub auto-delete; not an error.
      });
  }
  return { merged: data.merged, sha: data.sha };
}

/**
 * Issue tools — list, get, create, comment, label.
 * All tools take {owner, repo} explicitly; the PAT for that repo is loaded
 * by github-client.ts. No implicit "current repo" — agents must be explicit.
 */

import { z } from "zod";
import { getClient } from "../github-client.js";

// ─── list_issues ─────────────────────────────────────────────────────────────

export const listIssuesInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  state: z.enum(["open", "closed", "all"]).default("open"),
  labels: z.array(z.string()).optional(),
  since: z.string().datetime().optional(),
  per_page: z.number().int().min(1).max(100).default(30),
});

export async function listIssues(args: z.infer<typeof listIssuesInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.issues.listForRepo({
    owner: args.owner,
    repo: args.repo,
    state: args.state,
    labels: args.labels?.join(","),
    since: args.since,
    per_page: args.per_page,
  });
  return data.map((i) => ({
    number: i.number,
    title: i.title,
    state: i.state,
    labels: i.labels.map((l) => (typeof l === "string" ? l : l.name)),
    author: i.user?.login,
    created_at: i.created_at,
    updated_at: i.updated_at,
    url: i.html_url,
  }));
}

// ─── get_issue ───────────────────────────────────────────────────────────────

export const getIssueInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  include_comments: z.boolean().default(true),
});

export async function getIssue(args: z.infer<typeof getIssueInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data: issue } = await gh.rest.issues.get({
    owner: args.owner,
    repo: args.repo,
    issue_number: args.number,
  });
  const result: Record<string, unknown> = {
    number: issue.number,
    title: issue.title,
    body: issue.body,
    state: issue.state,
    labels: issue.labels.map((l) => (typeof l === "string" ? l : l.name)),
    author: issue.user?.login,
    created_at: issue.created_at,
    updated_at: issue.updated_at,
    url: issue.html_url,
  };
  if (args.include_comments) {
    const { data: comments } = await gh.rest.issues.listComments({
      owner: args.owner,
      repo: args.repo,
      issue_number: args.number,
      per_page: 100,
    });
    result["comments"] = comments.map((c) => ({
      id: c.id,
      author: c.user?.login,
      body: c.body,
      created_at: c.created_at,
    }));
  }
  return result;
}

// ─── create_issue ────────────────────────────────────────────────────────────

export const createIssueInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  title: z.string().min(1),
  body: z.string().optional(),
  labels: z.array(z.string()).optional(),
});

export async function createIssue(args: z.infer<typeof createIssueInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.issues.create({
    owner: args.owner,
    repo: args.repo,
    title: args.title,
    body: args.body,
    labels: args.labels,
  });
  return { number: data.number, url: data.html_url };
}

// ─── add_comment ─────────────────────────────────────────────────────────────

export const addCommentInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  body: z.string().min(1),
});

export async function addComment(args: z.infer<typeof addCommentInput>) {
  const gh = getClient(args.owner, args.repo);
  const { data } = await gh.rest.issues.createComment({
    owner: args.owner,
    repo: args.repo,
    issue_number: args.number,
    body: args.body,
  });
  return { id: data.id, url: data.html_url };
}

// ─── update_labels ───────────────────────────────────────────────────────────

export const updateLabelsInput = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  add: z.array(z.string()).default([]),
  remove: z.array(z.string()).default([]),
});

export async function updateLabels(args: z.infer<typeof updateLabelsInput>) {
  const gh = getClient(args.owner, args.repo);
  if (args.add.length > 0) {
    await gh.rest.issues.addLabels({
      owner: args.owner,
      repo: args.repo,
      issue_number: args.number,
      labels: args.add,
    });
  }
  for (const label of args.remove) {
    await gh.rest.issues
      .removeLabel({
        owner: args.owner,
        repo: args.repo,
        issue_number: args.number,
        name: label,
      })
      .catch(() => {
        // 404 = label wasn't applied; not an error.
      });
  }
  const { data } = await gh.rest.issues.get({
    owner: args.owner,
    repo: args.repo,
    issue_number: args.number,
  });
  return {
    labels: data.labels.map((l) => (typeof l === "string" ? l : l.name)),
  };
}

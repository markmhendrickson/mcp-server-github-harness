/**
 * GitHub client factory — returns an Octokit instance scoped to the
 * caller's repo + PAT. Cached per repo to avoid re-instantiating per call.
 */

import { Octokit } from "@octokit/rest";
import { loadPAT } from "./auth/pat-loader.js";

const clientCache = new Map<string, Octokit>();

export function getClient(owner: string, repo: string): Octokit {
  const cacheKey = `${owner}/${repo}`;
  let client = clientCache.get(cacheKey);
  if (!client) {
    const pat = loadPAT(owner, repo);
    client = new Octokit({ auth: pat });
    clientCache.set(cacheKey, client);
  }
  return client;
}

/** Test helper — wipes the cache so tests can swap PATs. */
export function _resetClientCache(): void {
  clientCache.clear();
}

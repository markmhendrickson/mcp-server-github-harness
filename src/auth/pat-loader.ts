/**
 * PAT loader — picks the right GitHub PAT for a given (owner, repo) pair.
 *
 * Strategy: look up env var `GITHUB_PAT_<OWNER>_<REPO>` (uppercased,
 * hyphens → underscores). Fall back to `GITHUB_PAT_FALLBACK` for dev.
 *
 * The env values themselves are 1Password references when run under
 * `op run --env-file=.env` — the resolved token reaches process.env at
 * startup. The server never reads from 1Password directly.
 *
 * Per-repo selection is the trust boundary: the harness, not the calling
 * agent, decides which identity acts on each repo. Agents authenticate via
 * AAuth (which agent is asking); PATs answer which GitHub identity acts.
 */

function fallback(): string | undefined {
  return process.env.GITHUB_PAT_FALLBACK;
}

function envKey(owner: string, repo: string): string {
  const norm = (s: string) => s.toUpperCase().replace(/-/g, "_");
  return `GITHUB_PAT_${norm(owner)}_${norm(repo)}`;
}

export class PATNotConfiguredError extends Error {
  constructor(owner: string, repo: string) {
    super(
      `No PAT configured for ${owner}/${repo}. Set ${envKey(owner, repo)} ` +
        `or GITHUB_PAT_FALLBACK in env.`
    );
    this.name = "PATNotConfiguredError";
  }
}

export function loadPAT(owner: string, repo: string): string {
  const key = envKey(owner, repo);
  const specific = process.env[key];
  if (specific && specific.length > 0) return specific;
  const fb = fallback();
  if (fb && fb.length > 0) return fb;
  throw new PATNotConfiguredError(owner, repo);
}

/**
 * For attribution: returns which env var supplied the PAT.
 * Recorded on every Neotoma observation so we can trace which GitHub
 * identity actually wrote to the repo.
 */
export function patAttribution(owner: string, repo: string): string {
  const key = envKey(owner, repo);
  if (process.env[key]) return key;
  if (fallback()) return "GITHUB_PAT_FALLBACK";
  return "<none>";
}

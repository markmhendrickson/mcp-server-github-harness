# github_harness MCP server

GitHub capability layer for the Ateles agent swarm. T4 invocable agents (Gryllus, Vanellus, etc.) call this server's MCP tools instead of shelling out to `gh` or operating on local worktrees.

## What it does

| Layer | Question it answers |
|---|---|
| **AAuth verification** | Which agent is calling? (gryllus@ateles-swarm, vanellus@ateles-swarm, …) |
| **PAT loader** | Which GitHub identity acts on the target repo? (ateles-agent for ateles, neotoma-agent for neotoma) |
| **Tools** | What's the structured operation? (list_issues, create_pr, apply_patch, …) |
| **Observations** | Recorded to Neotoma per call — full audit trail of agent → identity → result |

The agent never sees the PAT. The harness is the trust boundary that maps AAuth identity → GitHub identity.

## Tools

### Issues

- `list_issues(owner, repo, state, labels, since, per_page)`
- `get_issue(owner, repo, number, include_comments)`
- `create_issue(owner, repo, title, body, labels)`
- `add_comment(owner, repo, number, body)`
- `update_labels(owner, repo, number, add, remove)`

### Pull requests

- `create_pr(owner, repo, head, base, title, body, draft)`
- `get_pr(owner, repo, number)` — returns PR + reviews + check runs
- `review_pr(owner, repo, number, event, body)` — APPROVE / REQUEST_CHANGES / COMMENT
- `merge_pr(owner, repo, number, method, delete_branch)`

### Branches + commits

- `create_branch(owner, repo, name, from)`
- `apply_patch(owner, repo, branch, path, content, message)` — single-file commit
- `commit_tree(owner, repo, branch, message, files)` — multi-file atomic commit via git data API
- `list_branches(owner, repo, per_page)`

Every tool requires an `aauth_token` argument in addition to its declared args.

## Configuration

Copy `.env.example` → `.env`. Key vars:

| Var | Purpose |
|---|---|
| `GITHUB_PAT_<OWNER>_<REPO>` | PAT for that owner/repo (e.g. `GITHUB_PAT_MARKMHENDRICKSON_NEOTOMA`) |
| `GITHUB_PAT_FALLBACK` | Dev-only fallback |
| `AATELES_JWKS_URI` | Where to fetch agent public keys |
| `AATELES_EXPECTED_ISS` | Expected `iss` claim on agent tokens |
| `AATELES_ALLOWED_SUBS` | Comma-separated allowlist of subs |
| `NEOTOMA_API_URL` | For observation recording + AgentGrant lookups |
| `NEOTOMA_BEARER_TOKEN` | Auth for Neotoma |
| `HARNESS_GRANTS_JSON` | Optional env-var allowlist (used until [neotoma#932](https://github.com/markmhendrickson/neotoma/issues/932) lands; bypasses Neotoma when set) |

Run under 1Password for production:

```bash
op run --env-file=.env -- npm start
```

## Identity model

```
agent (gryllus@ateles-swarm)
  │ signs JWT with private key from ateles-private/keys/gryllus.json
  ▼
github_harness MCP
  │ 1. verifies JWT against published JWKS
  │ 2. checks AgentGrant (does gryllus have rights to touch this repo?)
  │ 3. picks PAT: GITHUB_PAT_MARKMHENDRICKSON_NEOTOMA → neotoma-agent's token
  │ 4. calls GitHub API with that PAT
  │ 5. records Neotoma observation:
  │      agent_sub=gryllus@ateles-swarm
  │      pat_attribution=GITHUB_PAT_MARKMHENDRICKSON_NEOTOMA
  │      tool=create_pr
  │      owner/repo, started_at, finished_at, success, result_summary
  ▼
GitHub (PR created by neotoma-agent user)
```

## Development

```bash
npm install
npm run dev    # tsx hot-reload
npm test       # unit tests
npm run build
```

### Integration tests

Integration tests exercise the real GitHub API against a sandbox repo. They're skipped unless three env vars are set:

```bash
HARNESS_INTEGRATION_OWNER=markmhendrickson \
HARNESS_INTEGRATION_REPO=harness-sandbox \
HARNESS_INTEGRATION_PAT=<pat-with-repo-scope> \
  npm test
```

The sandbox repo needs:
- At least a `main` branch with one commit (so branches can fork from it)
- A `test` label (created on demand)
- No branch protection on `main` (the PR is opened draft and closed in cleanup, never merged)

Each run uses a unique `harness-it-<timestamp>` tag for its artifacts and cleans up on completion. Failed runs leave a closed-issue + branch behind; run cleanup with `gh` if needed.

## Deployment

Currently designed for stdio transport (standard MCP). Register in your MCP client config:

```json
{
  "mcpServers": {
    "github_harness": {
      "command": "node",
      "args": ["/path/to/mcp-server-github-harness/dist/index.js"],
      "env": {
        "GITHUB_PAT_MARKMHENDRICKSON_ATELES": "...",
        "GITHUB_PAT_MARKMHENDRICKSON_NEOTOMA": "..."
      }
    }
  }
}
```

## Status

Phase 5 scaffold. Tracked in:
- ateles issue [#2](https://github.com/markmhendrickson/ateles/issues/2)
- Neotoma plan `ent_9239cb577bdb4594c9c7a724`

### What's done

- Tool surface (13 tools across issues, PRs, branches)
- AAuth verification via JWKS
- Per-repo PAT loader
- Neotoma observation recorder

### What's left

- Add `zod-to-json-schema` to dependencies and verify MCP schema rendering
- AgentGrant check (currently any verified sub passes — needs Neotoma lookup)
- Integration tests against a sandbox repo
- HTTP transport for remote / hosted deployment
- Rate limiting (currently relies on Octokit's built-in)
- Code review tools (suggested changes, line comments) — out of v0.1 scope

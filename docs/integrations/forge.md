---
description: Multi-forge support — forge.type picks the nova-github or nova-gitlab agent, which opens PRs/MRs through MCP.
---

# Forge (GitHub & GitLab)

`/nova-wrap` opens a PR on GitHub or an MR on GitLab, and `/nova-rework` reads its review feedback. Neither command talks to the forge directly: `forge.type` picks a **forge agent**, and the agent does the work through that forge's MCP server. No command runs `gh` or `glab`.

## What's supported

| Forge | Agent | MCP server | Auth |
|---|---|---|---|
| GitHub | [`nova-github`](github.md) | `https://api.githubcopilot.com/mcp/` | `GITHUB_PERSONAL_ACCESS_TOKEN` in your env |
| GitLab (cloud or self-hosted) | [`nova-gitlab`](gitlab.md) | `<host>/api/v4/mcp` | OAuth via `/mcp` |
| Bitbucket | — | — | Detected but not implemented; falls back to manual |
| Anything else | — | — | `forge.type: none` → manual PR/MR |

See [MCP agents](mcp.md) for how `.mcp.json` is generated and authenticated.

## Auto-detection

By default, nova-spec detects the forge from `git remote get-url origin` (falling back to scanning every remote):

| Remote URL contains | Detected forge |
|---|---|
| `github.com` | `github` |
| `gitlab.com` or `gitlab.<custom>` | `gitlab` |
| `bitbucket.org` | `bitbucket` |
| anything else | `null` |

Detection runs at install time, in `npx nova-spec mcp`, and at every `nova-spec forge detect` call.

## Config

```yaml
# novaspec/config.yml
forge:
  type: auto         # auto | github | gitlab | none  → picks nova-github / nova-gitlab

agents:
  nova-github:
    mcp_server: "github"
  nova-gitlab:
    mcp_server: "gitlab"
    host: "https://gitlab.com"    # your self-hosted URL, if any
```

* `type: auto` — re-detect from the git remote each time
* `type: github` / `type: gitlab` — force, ignore the remote
* `type: none` — no forge agent; `/nova-wrap` commits, then prints the title and body so you open the PR/MR by hand

## How `/nova-wrap` uses it

1. Resolve the agent from `forge.type` (`auto` → `npx nova-spec forge detect`).
2. **find-pr** / **find-mr** — if a PR/MR already exists for the branch, go to the rework round.
3. Otherwise push the branch if needed, show title, base and body, confirm, then **create-pr** / **create-mr**. Title is `<TICKET-ID>: <title>`; body follows `novaspec/templates/pr-body.md`; base is `branch.base`.

If the MCP server isn't available, `/nova-wrap` stops and tells you to run `npx nova-spec mcp` and `/mcp`.

## CLI subcommand

```bash
# What does forge auto-detect for this repo?
npx nova-spec forge detect

# What does the forge call PRs vs MRs?
npx nova-spec forge term     # → "PR" or "MR"
```

Both are local-only (git inspection + config). Creating PRs/MRs is not a CLI job anymore — it's the agents'.

## Errors and fixes

### "nova-github / nova-gitlab needs the `<server>` MCP server"

The forge's MCP server isn't declared or isn't authenticated.

**Fix**: `npx nova-spec mcp`, then `/mcp` in Claude Code. For GitHub, also export `GITHUB_PERSONAL_ACCESS_TOKEN` in the shell that launches Claude Code.

### Bitbucket remote

Bitbucket detection works but no agent is implemented, and no MCP server is configured for it.

**Fix**: set `forge.type: none` and open PRs manually, or write your own agent skill and override `nova-wrap.md` to call it.

### Wrong base branch

If `/nova-wrap` opens a PR against the wrong base, check `branch.base` in `config.yml`. The default is `main`; if you use `develop`, set it explicitly.

## Self-hosted GitLab

Set `agents.nova-gitlab.host` to your instance URL (the installer asks for it) and run `npx nova-spec mcp`. The MCP server URL becomes `<host>/api/v4/mcp`. Your instance must ship GitLab's built-in MCP server — see [GitLab](gitlab.md#requirements).

## What lives where

* `lib/forge.js` — remote detection + PR/MR vocabulary (local git only)
* `lib/cli.js` → `runForge` — `forge detect` / `forge term`
* `novaspec/skills/nova-github/`, `novaspec/skills/nova-gitlab/` — the forge agents
* `novaspec/commands/nova-wrap.md`, `nova-rework.md` — call the agents
* `novaspec/config.yml` → `forge:`, `agents:` — your config

---
description: GitHub through the nova-github agent and the GitHub MCP server — PR detection, creation, review feedback and ad-hoc PR operations.
---

# GitHub integration

**`nova-github`** is a thin agent (`novaspec/skills/nova-github/SKILL.md`) over the **GitHub MCP server** (`https://api.githubcopilot.com/mcp/`). Every pull-request operation goes through it — no `gh` CLI, no REST, no `curl`.

It's selected when `forge.type: github`, or `forge.type: auto` and the git remote points to `github.com`. See [Forge](forge.md) and [MCP agents](mcp.md).

## Setup

### 1. Declare the MCP server

`npx nova-spec init` (or `npx nova-spec mcp` later) merges this into `.mcp.json`:

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" }
    }
  }
}
```

Global install: run the printed command instead:

```bash
claude mcp add --scope user --transport http github https://api.githubcopilot.com/mcp/ --header "Authorization: Bearer $GITHUB_PERSONAL_ACCESS_TOKEN"
```

### 2. Export a personal access token

Claude Code has no OAuth flow for the GitHub MCP server, so the server reads a PAT from the environment Claude Code runs in:

```bash
# ~/.zshrc or ~/.bashrc (or direnv, 1Password CLI, …)
export GITHUB_PERSONAL_ACCESS_TOKEN="<your-token>"
```

The token is personal — each developer sets their own. It's referenced as `${GITHUB_PERSONAL_ACCESS_TOKEN}` in `.mcp.json`, so the file stays secret-free and can be committed.

Then check the server shows as connected with `/mcp` in Claude Code.

### 3. Config

```yaml
# novaspec/config.yml
forge:
  type: github          # or auto (detected from the git remote)
agents:
  nova-github:
    mcp_server: "github"   # must match the server name in .mcp.json
```

## Operations

### Framework mode (automatic)

| Command | `nova-github` operation |
|---|---|
| `/nova-wrap` | **find-pr** (is there already a PR for this branch?) → **create-pr** `<title>` `<body>` `<base>` |
| `/nova-rework` | **feedback** — reviews, review comments (file + line) and issue comments, grouped by reviewer |

If the branch isn't on the remote yet, the agent runs `git push -u origin <branch>` (with confirmation) before creating the PR.

### User mode

```text
/nova-github                       # interactive menu
/nova-github list                  # open PRs in the repo
/nova-github my                    # PRs you authored
/nova-github review-requested      # PRs requesting your review
/nova-github review <NUMBER>       # review against context/conventions.md, decisions, review template
/nova-github checks                # CI checks on the current branch's PR
/nova-github merge <NUMBER>        # show state + checks, confirm, merge (squash by default)
```

Writes (create, comment, approve, merge) are always shown and confirmed first. Owner/repo come from `git remote get-url origin`; the base branch from `branch.base` in `config.yml`.

## Errors and fixes

### "nova-github needs the `github` MCP server"

The server isn't in `.mcp.json`, or it can't authenticate.

**Fix**: `npx nova-spec mcp`, export `GITHUB_PERSONAL_ACCESS_TOKEN` in the shell that launches Claude Code (restart it after exporting), then check `/mcp`.

`/nova-wrap` stops at PR creation and tells you; `/nova-rework` falls back to asking you to paste the review feedback.

### Wrong base branch

Check `branch.base` in `novaspec/config.yml`.

## What lives where

* `novaspec/skills/nova-github/SKILL.md` — the agent
* `.mcp.json` → `mcpServers.github` — server declaration (committed, no secrets)
* `novaspec/config.yml` → `agents.nova-github` — your config

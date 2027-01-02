---
description: How nova-spec talks to Jira, GitHub and GitLab — three thin agents over MCP servers, no API tokens in config.
---

# MCP agents

nova-spec doesn't call any external API itself. Every integration runs through an **MCP server**, driven by a thin **agent** — a skill in `novaspec/skills/<name>/SKILL.md` whose only job is to call that server's tools with the right arguments and summarize the result.

| Agent | Activated by | MCP server (default name) | Endpoint | Auth |
|---|---|---|---|---|
| [`nova-jira`](jira.md) | `ticket_system: jira` | `atlassian` | `https://mcp.atlassian.com/v2/mcp` | OAuth via `/mcp` |
| [`nova-tracker`](trackers.md) | `ticket_system:` any other tracker | the tracker's name | [see the list](trackers.md) | the tracker's own, via `/mcp` |
| [`nova-github`](github.md) | `forge.type: github` (or `auto` + GitHub remote) | `github` | `https://api.githubcopilot.com/mcp/` | `GITHUB_PERSONAL_ACCESS_TOKEN` from your env |
| [`nova-gitlab`](gitlab.md) | `forge.type: gitlab` (or `auto` + GitLab remote) | `gitlab` | `<host>/api/v4/mcp` | OAuth via `/mcp` |

All of them are HTTP servers. None of them stores a secret on disk: no tokens in `novaspec/config.yml`, none in `.mcp.json`, no `.env` loading.

## Hard rules every agent follows

* Only use the tools of its own MCP server (`mcp__<mcp_server>__*`). Never `gh`, `glab`, `curl` or REST.
* If the server's tools aren't available, **stop** and tell you to run `npx nova-spec mcp` and `/mcp`. The calling command then falls back to a manual path (paste the ticket, paste review feedback, open the PR/MR by hand).
* Writes made in user mode (comment, approve, merge, edit, transition) are confirmed first.
* Local git is fine: owner/repo or project path come from `git remote get-url origin`, the current branch from `git branch --show-current`. Pushing a branch is plain `git push` (with confirmation).

## Setup

### 1. `.mcp.json`

`npx nova-spec init` (project scope) writes the servers for the agents you enabled into the project's `.mcp.json`. Example for Jira + GitLab self-hosted:

```json
{
  "mcpServers": {
    "atlassian": { "type": "http", "url": "https://mcp.atlassian.com/v2/mcp" },
    "gitlab": { "type": "http", "url": "https://gitlab.your-company.com/api/v4/mcp" }
  }
}
```

and for GitHub:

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

`${GITHUB_PERSONAL_ACCESS_TOKEN}` is a reference, expanded by Claude Code at runtime — the token itself never lands in the file.

The file is **merged**, never overwritten: if a server with the same name already exists (your team may have customized it), it's left untouched. Commit `.mcp.json` so everyone shares the same server list.

To (re)generate it later — after changing `ticket_system`, `forge.type` or the GitLab host:

```bash
npx nova-spec mcp
```

**Global install** (`~/.claude`): `.mcp.json` doesn't apply, so the installer prints `claude mcp add --scope user --transport http …` commands for you to run instead.

**OpenCode**: the installer only writes `.mcp.json` when the runtime includes Claude Code. With OpenCode only, declare the same servers in your OpenCode MCP config.

### 2. Authenticate

Open Claude Code and run `/mcp`. Authenticate each server listed (Atlassian and GitLab use OAuth in the browser). For GitHub, export `GITHUB_PERSONAL_ACCESS_TOKEN` in the environment Claude Code runs in — see [GitHub](github.md).

### 3. Point the agents at the servers

`novaspec/config.yml` → `agents.<name>.mcp_server` must match a server name in `.mcp.json`. The defaults (`atlassian`, `github`, `gitlab`) match what `init` / `mcp` write. See [config.yml reference](../reference/config-yml.md).

## Errors and fixes

### "`<agent>` needs the `<server>` MCP server"

The server isn't in `.mcp.json`, isn't authenticated, or `agents.<name>.mcp_server` doesn't match its name.

**Fix**: `npx nova-spec mcp`, then `/mcp` in Claude Code. Check the name in `config.yml` against `.mcp.json`.

### `.mcp.json is not valid JSON`

`npx nova-spec mcp` (and `init` / `sync`) refuse to rewrite a file they can't parse.

**Fix**: repair the JSON by hand and re-run `npx nova-spec mcp`.

### "No agents active … Nothing to write."

`ticket_system: none` and no forge resolved (`forge.type: none`, or `auto` with no recognised remote). Nothing needs an MCP server.

## What lives where

* `novaspec/skills/nova-jira/`, `nova-github/`, `nova-gitlab/` — the agents
* `.mcp.json` — MCP server declarations (committed, no secrets)
* `novaspec/config.yml` → `agents:` — per-agent settings (committed, no secrets)
* `lib/mcp.js` — server definitions and the `.mcp.json` merge
* `lib/cli.js` → `runMcp` — `npx nova-spec mcp`

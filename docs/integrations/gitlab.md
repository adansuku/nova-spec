---
description: GitLab (cloud or self-hosted) through the nova-gitlab agent and GitLab's built-in MCP server — MR creation, review feedback, pipelines, approvals.
---

# GitLab integration

**`nova-gitlab`** is a thin agent (`novaspec/skills/nova-gitlab/SKILL.md`) over **GitLab's built-in MCP server** (`<host>/api/v4/mcp`). Every merge-request operation goes through it — no `glab` CLI, no REST, no `curl`, no `GITLAB_TOKEN`.

It's selected when `forge.type: gitlab`, or `forge.type: auto` and the git remote points to a GitLab host. The same agent serves both the framework (`/nova-wrap`, `/nova-rework`) and your ad-hoc MR work (`/nova-gitlab`). See [Forge](forge.md) and [MCP agents](mcp.md).

## Requirements

Your GitLab instance must ship the built-in MCP server (GitLab 18.x or later) and have it enabled. On `gitlab.com` it's available out of the box; on self-hosted, check with your GitLab admins.

## Setup

### 1. Declare the MCP server

`npx nova-spec init` asks for your **GitLab URL** when the forge is GitLab and merges the server into `.mcp.json`:

```json
{
  "mcpServers": {
    "gitlab": { "type": "http", "url": "https://gitlab.your-company.com/api/v4/mcp" }
  }
}
```

If you change the host later, update `agents.nova-gitlab.host` and run `npx nova-spec mcp`. Note that an existing `gitlab` server in `.mcp.json` is never overwritten — edit its `url` by hand (or remove the entry and re-run).

Global install: run the printed command instead:

```bash
claude mcp add --scope user --transport http gitlab https://gitlab.your-company.com/api/v4/mcp
```

### 2. Authenticate

Open Claude Code and run `/mcp`, pick `gitlab` and complete the OAuth flow in the browser. No personal access token, no env var.

### 3. Config

```yaml
# novaspec/config.yml
forge:
  type: gitlab                       # or auto (detected from the git remote)
agents:
  nova-gitlab:
    mcp_server: "gitlab"             # must match the server name in .mcp.json
    host: "https://gitlab.com"       # or your self-hosted URL
```

## Operations

### Framework mode (automatic)

| Command | `nova-gitlab` operation |
|---|---|
| `/nova-wrap` | **find-mr** (is there already an MR for this branch?) → **create-mr** `<title>` `<description>` `<target>` |
| `/nova-rework` | **feedback** — unresolved discussions (file + line for diff notes) and approvals, grouped by reviewer |

`create-mr` enables "delete source branch" and squash when the tool allows it. If the branch isn't on the remote yet, the agent runs `git push -u origin <branch>` (with confirmation) first.

### User mode

```text
/nova-gitlab                       # interactive menu
/nova-gitlab list                  # open MRs in the project
/nova-gitlab my                    # MRs you authored
/nova-gitlab assigned              # MRs assigned to you or with you as reviewer
/nova-gitlab review <IID>          # review against context/conventions.md, decisions, review template
/nova-gitlab pipeline              # latest pipeline for the current branch, failing jobs
/nova-gitlab approve <IID>         # show state + pipeline, confirm, approve
/nova-gitlab merge <IID>           # show state + pipeline, confirm, merge
/nova-gitlab branch <TICKET>       # create a branch from a Jira ticket (alternative to /nova-start)
```

`branch` fetches the ticket through the [`nova-jira`](jira.md) agent, builds the name from `branch.pattern` / `branch.types`, then runs `git checkout <base> && git pull && git checkout -b <branch>`.

Writes (create, comment, approve, merge) are always shown and confirmed first.

## How the agent plays with framework files

- `novaspec/templates/pr-body.md` → MR description body (filled by `/nova-wrap`)
- `novaspec/templates/review.md` → review checklist for `review <IID>`
- `novaspec/config.yml → branch.base` → target branch for MRs
- `novaspec/config.yml → branch.pattern`, `branch.types` → branch naming for `branch <TICKET>`
- Project path (`group/project`) comes from `git remote get-url origin`

Customising MR behaviour is just editing those files. You don't fork the agent itself.

## Errors and fixes

### "nova-gitlab needs the `gitlab` MCP server"

The server isn't in `.mcp.json`, isn't authenticated, or `agents.nova-gitlab.mcp_server` doesn't match its name.

**Fix**: `npx nova-spec mcp`, then `/mcp` in Claude Code. `/nova-wrap` stops at MR creation and tells you; `/nova-rework` falls back to asking you to paste the review feedback.

### `/mcp` can't connect to the GitLab server

The URL in `.mcp.json` is wrong, or your instance doesn't expose `/api/v4/mcp` (too old, or the feature is disabled).

**Fix**: check the URL matches `agents.nova-gitlab.host` + `/api/v4/mcp` and that your GitLab version ships the MCP server.

### MR not found on `review <IID>`

The IID is wrong, or the project path from `git remote get-url origin` doesn't match the project you expect.

## Migrating from the `gitlab` skill

Older versions shipped a `gitlab` skill (`/gitlab`, `/gl-*` shortcuts) that used `curl` + `GITLAB_TOKEN`, plus `glab` for MR creation in `/nova-wrap`. Both are gone; `nova-gitlab` replaces them. `npx nova-spec sync` migrates `config.yml` (a legacy `gitlab.host` becomes `agents.nova-gitlab.host`) and removes the old skill folder if you hadn't modified it. You can drop `GITLAB_TOKEN` from your environment.

## What lives where

* `novaspec/skills/nova-gitlab/SKILL.md` — the agent (operations, hard rules)
* `.mcp.json` → `mcpServers.gitlab` — server declaration (committed, no secrets)
* `novaspec/config.yml → agents.nova-gitlab`, `forge`, `branch.*` — configuration
* `novaspec/templates/pr-body.md` — MR body template

You can override any of these by editing them in place — sync respects local edits via hash-compare.

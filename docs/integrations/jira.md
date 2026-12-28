---
description: Connect nova-spec to Atlassian Jira through the nova-jira agent and the Atlassian MCP server — setup, config, operations, errors.
---

# Jira integration

Everything Jira-related goes through **`nova-jira`**, a thin agent (a skill in `novaspec/skills/nova-jira/SKILL.md`) whose only job is to call the tools of the **Atlassian remote MCP server**. There is no REST client, no `curl`, and no API token anywhere in nova-spec: authentication is OAuth, handled by the MCP server and your AI runtime.

See [MCP agents](mcp.md) for how the three agents (`nova-jira`, `nova-github`, `nova-gitlab`) fit together.

## Setup

### 1. Declare the MCP server

If you ran `npx nova-spec init` and chose Jira, this is already done: the installer merged an `atlassian` server into your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "atlassian": { "type": "http", "url": "https://mcp.atlassian.com/v2/mcp" }
  }
}
```

Otherwise (or if you switched `ticket_system` to `jira` later), run:

```bash
npx nova-spec mcp
```

It reads `novaspec/config.yml` and merges the servers you need into `.mcp.json`. `.mcp.json` contains no secrets and is meant to be committed, so the whole team shares it.

For a **global** install (`~/.claude`) `.mcp.json` doesn't apply — the installer prints the equivalent command instead:

```bash
claude mcp add --scope user --transport http atlassian https://mcp.atlassian.com/v2/mcp
```

### 2. Authenticate

Open Claude Code in the repo and run:

```text
/mcp
```

Pick `atlassian` and complete the OAuth flow in the browser. Each developer authenticates with their own Atlassian account — nothing personal is stored in the repo.

### 3. Configure `novaspec/config.yml`

```yaml
ticket_system: jira

agents:
  nova-jira:
    mcp_server: "atlassian"                 # server name in .mcp.json
    site: "your-workspace.atlassian.net"    # site host, used as cloudId by the MCP tools
    project: "PROJ"                         # default project key
    transitions:                            # transition name or id
      in_progress: "In Progress"            # used by /nova-start
      on_pr: "Code Review"                  # used by /nova-wrap, when the PR/MR is opened
```

`npx nova-spec init` asks for the site and project key and writes this block for you. Transitions default to the names `"In Progress"` and `"Code Review"`.

### 4. Transitions: name or id

Each value under `transitions:` can be a transition **name** or **id**. `nova-jira` matches it (case-insensitive) against the available transitions' names and destination statuses. If nothing matches — your workflow calls it "Doing", "En progreso", "In Review"… — the agent shows the available transitions, asks you which one to use, applies it, and **persists its name** in `novaspec/config.yml` so you're not asked again.

To inspect what's reachable from a ticket's current status:

```text
/nova-jira transitions PROJ-42
```

### What nova-spec moves, and what it doesn't

* `/nova-start` assigns the ticket to you and moves it to **`in_progress`**.
* `/nova-wrap` moves it to **`on_pr`** ("Code Review") once the PR/MR is open.
* **Done** is not nova-spec's job: Jira's native GitHub/GitLab integration moves the ticket when the PR/MR merges.

## The agent: two modes in one

### Framework mode (automatic — used by `/nova-*` commands)

| Command | `nova-jira` operations |
|---|---|
| `/nova-start <TICKET>` | **get** → **assign `<TICKET>` me** (if unassigned) → **transition `<TICKET>` in_progress** |
| `/nova-wrap` | **transition `<TICKET>` on_pr**, optionally **comment** with the PR/MR link (confirmed first) |

The framework writes are part of the flow you already started, so they don't ask for confirmation.

### User mode (interactive — invoke directly)

```text
/nova-jira                         # interactive menu
/nova-jira show <TICKET>           # show ticket details (formatted)
/nova-jira list                    # your open tickets in the project
/nova-jira improve <TICKET>        # detect quality gaps, ask 2-4 questions, update the ticket
/nova-jira comment <TICKET>        # add a comment (confirmed first)
/nova-jira transitions <TICKET>    # list reachable transitions (debug config)
```

`list` searches with JQL: `project = <project> AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC` (max 20).

The headline feature is **`/nova-jira improve`** — when you have a vague ticket and want to bring it up to scratch, the agent:

1. Fetches the ticket through MCP.
2. Evaluates quality gaps: thin description, no acceptance criteria, unclear scope, unverifiable success criteria, no technical context for feature-sized work.
3. Cross-references with your repo's `context/services/` and `context/decisions/` to detect what the ticket should mention but doesn't.
4. Asks you 2-4 trade-off questions to fill the gaps.
5. Drafts an improved description (Context, Scope, Acceptance Criteria, Success metric, Notes).
6. Shows you before/after and asks: apply / edit / cancel.
7. Updates the issue description through the MCP server.

You can then run `/nova-start <TICKET>` to begin the formal flow on a properly-specified ticket.

All user-mode writes (edit, comment, transition) ask for confirmation first. The agent summarizes results — it never dumps raw JSON on you.

### What the agent explicitly does NOT include

`create` and `plan` are omitted on purpose:

- **Create a ticket** → use the Jira UI; ticket creation is rare and tooling adds little.
- **Analyze / plan** → use `/nova-start` + `/nova-spec` + `/nova-plan`. The formal flow writes a real `proposal.md` and `tasks.md` instead of a one-shot draft.

Framework operations bifurcate on `ticket_system`. If it's `none`, neither `/nova-start`'s fetch nor `/nova-wrap`'s transition runs. User-mode operations work regardless — they're invoked manually.

## Errors and fixes

### "nova-jira needs the `atlassian` MCP server"

The server isn't declared, or it's declared but not authenticated, so its tools aren't available to the agent.

**Fix**: run `npx nova-spec mcp` (adds the server to `.mcp.json`), then `/mcp` in Claude Code and authenticate `atlassian`. Check that `agents.nova-jira.mcp_server` matches the server name in `.mcp.json`.

Inside `/nova-start` the flow doesn't block: it falls back to asking you to paste the ticket, and the assign / transition steps are skipped — move the ticket manually.

### "Jira can't find PROJ-42 (or you have no access)"

The ticket doesn't exist, the key is wrong, or your Atlassian account can't see it.

**Fix**: confirm the key and `agents.nova-jira.project`. Try opening the ticket in a browser with the same account you used in `/mcp`.

### The MCP tools reject the site / cloudId

`agents.nova-jira.site` is passed as `cloudId`. If a tool rejects it, the agent calls the server's accessible-resources tool once and uses the returned cloud id. If that still fails, check that `site` is the bare host (`your-workspace.atlassian.net`, no `https://`, no trailing slash).

### Transition not found

The configured `in_progress` / `on_pr` value doesn't match any transition available from the ticket's current status.

**Fix**: nothing to do up front — the agent lists the available transitions, asks you which one to use, and saves it to `novaspec/config.yml`. To check by hand: `/nova-jira transitions PROJ-42`, then edit `agents.nova-jira.transitions`.

### Migrating from the token-based integration

Older versions used a Node REST client with `JIRA_API_TOKEN`, a `jira:` block (`url`, `email`, `token`, `done_transition_id`) and the `npx nova-spec jira …` CLI. All of that is gone. `npx nova-spec sync` rewrites the old block into `agents.nova-jira` (`url` → `site`; `done` / `on_pr` → `on_pr`; secrets dropped) and configures `.mcp.json`. You can remove `JIRA_API_TOKEN` from your shell rc. See [config.yml → Migration](../reference/config-yml.md#migration-from-older-configs).

## What lives where

* `novaspec/skills/nova-jira/SKILL.md` — the agent's instructions (operations, hard rules)
* `.mcp.json` → `mcpServers.atlassian` — the MCP server declaration (committed)
* `novaspec/config.yml` → `agents.nova-jira` — the team's config (committed)
* `lib/mcp.js` — server definitions used by `init` / `mcp` / `sync`

You can override the skill; sync preserves your edits.

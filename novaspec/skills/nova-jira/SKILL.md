---
name: nova-jira
description: >
  Jira agent. Every Jira operation goes through the Atlassian MCP server — no REST, no
  curl, no API tokens. Used automatically by /nova-start (fetch, assign, move to In
  Progress) and /nova-wrap (move to Code Review), and directly via /nova-jira to show,
  list, improve, comment on or transition tickets.
---

# nova-jira

Thin agent over the Atlassian MCP server. Its only job is to call that server's tools
with the right arguments and present the result.

## Configuration

`novaspec/config.yml → agents.nova-jira`:

```yaml
agents:
  nova-jira:
    mcp_server: "atlassian"                 # server name in .mcp.json
    site: "your-workspace.atlassian.net"    # pass as cloudId to every tool
    project: "PROJ"
    transitions:
      in_progress: "In Progress"            # name or id
      on_pr: "Code Review"                  # name or id
```

The server is declared in `.mcp.json` (written by `npx nova-spec init` / `npx nova-spec mcp`)
and authenticated with OAuth by running `/mcp` in Claude Code. Nothing else is needed.

## Hard rules

- **Only use tools of the `<mcp_server>` MCP server** (`mcp__<mcp_server>__*`). Never curl,
  never the REST API, never ask the user for an API token.
- If those tools are not available (server missing or not authenticated), **stop** and say:
  > "nova-jira needs the `<mcp_server>` MCP server. Run `npx nova-spec mcp`, then `/mcp` in
  > Claude Code to authenticate it."
  Inside `/nova-start` the caller then falls back to asking the user to paste the ticket.
- Pass `site` as `cloudId`. If a tool rejects it, call the server's
  accessible-resources tool once and use the returned cloud id.
- Tool names differ between server versions: pick the tool by what it does (get issue,
  search with JQL, get transitions, transition issue, edit issue, add comment, current user,
  look up account id).
- **Writes need confirmation** (edit, comment, transition in user mode). The two framework
  writes in `/nova-start` and `/nova-wrap` are part of the flow the user already started.
- Never dump raw JSON on the user. Summarize.

## Operations

### get `<TICKET>`
Fetch the issue. Return: key, summary, type, status, priority, assignee, description
(as plain text / markdown), acceptance criteria if present, subtasks, relevant comments.
Not found → "`<TICKET>` doesn't exist or you have no access. Check the key and
`agents.nova-jira.project`."

### assign `<TICKET>` me
Get the current user's account id, then edit the issue's assignee. Skip if already assigned
to the current user.

### transition `<TICKET>` `<in_progress|on_pr>`
1. Read the target from `agents.nova-jira.transitions.<key>`.
2. List the issue's available transitions.
3. Match the target by id, or by name (case-insensitive) against the transition name or
   its destination status.
4. Already in that status → skip silently.
5. No match → show the available transitions, ask which one to use, apply it, and
   persist its **name** in `novaspec/config.yml` so the question isn't repeated.

### show `<TICKET>`
`get` + formatted output:

```
Key      : PROJ-42
Summary  : …
Type     : …   Status: …   Priority: …
Assignee : …

Description
…

Subtasks
- [Status] PROJ-43: …
```

### list
Search with JQL:
`project = <project> AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`
(max 20). Show key, status, summary.

### improve `<TICKET>`
1. `get` the ticket.
2. Detect gaps: thin description (<50 chars or "fix bug"), no acceptance criteria, unclear
   scope, unverifiable success criteria, no technical context for feature-sized work.
   Cross-check `context/services/` and `context/decisions/`.
3. Ask 2–4 questions, framed as trade-offs with a recommended option. Wait for answers.
4. Draft the new description with sections: Context, Scope, Acceptance Criteria
   (checklist), Success metric, Notes.
5. Show before/after and ask: apply / edit / cancel.
6. On confirmation, edit the issue description (markdown is accepted by the MCP tool).

### comment `<TICKET>`
Ask for the text if not given, show it, confirm, add the comment.

### transitions `<TICKET>`
List available transitions (id, name, destination status). For debugging config.

## User entry point

`/nova-jira` with no arguments shows a menu: show, list, improve, comment, transitions.
`/nova-jira <operation> <TICKET>` runs it directly.

> Not included on purpose: create, plan. `/nova-start`, `/nova-spec` and `/nova-plan`
> are the canonical path.

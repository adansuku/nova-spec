---
description: Every work tracker nova-spec can read tickets from — Jira, Linear, Trello, GitHub and GitLab issues, Asana, ClickUp, monday.com, Azure DevOps and YouTrack — each through its own MCP server.
---

# Work trackers

nova-spec reads tickets from wherever your team organises its work. It never calls the
tracker's API itself: each one is reached through its own MCP server, so there are no API
tokens in `novaspec/config.yml` and nothing to install besides the server entry in `.mcp.json`.

To see the list from the terminal:

```bash
npx nova-spec mcp list
```

| `ticket_system` | Tracker | Agent | MCP server |
|---|---|---|---|
| `jira` | Jira | [`nova-jira`](jira.md) | `https://mcp.atlassian.com/v2/mcp` |
| `linear` | Linear | `nova-tracker` | `https://mcp.linear.app/mcp` |
| `trello` | Trello | `nova-tracker` | `https://mcp.trello.com/v1` |
| `github` | GitHub Issues | `nova-tracker` | the same server as [`nova-github`](github.md) |
| `gitlab` | GitLab issues | `nova-tracker` | the same server as [`nova-gitlab`](gitlab.md) |
| `asana` | Asana | `nova-tracker` | `https://mcp.asana.com/v2/mcp` |
| `clickup` | ClickUp | `nova-tracker` | `https://mcp.clickup.com/mcp` |
| `monday` | monday.com | `nova-tracker` | `https://mcp.monday.com/mcp` |
| `azure-devops` | Azure DevOps Boards | `nova-tracker` | `https://mcp.dev.azure.com/<organization>` |
| `youtrack` | YouTrack | `nova-tracker` | `<your YouTrack site>/mcp` |
| `none` | no tracker | — | paste the ticket, or [describe the task](../flow/nova-start.md#without-a-ticket) |

Jira has its own agent because it knows transitions and JQL. Every other tracker shares
one, **`nova-tracker`** (`novaspec/skills/nova-tracker/SKILL.md`), which finds the right
tool of whichever server is configured.

::: warning Checked against the vendors' documentation, not against live accounts
The endpoints above come from each vendor's MCP documentation. `nova-tracker` has not been
run against every one of them. If a tracker doesn't behave, `/nova-start` falls back to
asking you to paste the ticket, and the rest of the flow works as usual.
:::

## Set it up

1. Choose the tracker in `novaspec/config.yml`:

   ```yaml
   ticket_system: linear

   agents:
     nova-tracker:
       mcp_server: "linear"       # server name in .mcp.json
       host: ""                   # only azure-devops (organization) and youtrack (site URL)
       project: ""                # team, board or project to look in (optional)
       states:
         in_progress: "In Progress"   # /nova-start
         on_pr: "In Review"           # /nova-wrap, when the PR / MR is opened
   ```

   `npx nova-spec init` asks for it and writes this block for you.

2. Add the server to `.mcp.json`:

   ```bash
   npx nova-spec mcp
   ```

3. Open Claude Code and run `/mcp` to sign in. Most of these servers use OAuth in the
   browser. Some need an extra step on the vendor's side the first time (Asana asks for a
   registered client, Azure DevOps for an organization backed by Microsoft Entra): follow
   the vendor's page if `/mcp` can't complete the sign-in.

## What the flow does with the ticket

| Step | Operation | Effect |
|---|---|---|
| `/nova-start <id>` | `get` | Reads title, description, criteria and comments |
| `/nova-start <id>` | `assign … me` | Assigns it to you, if the tracker has assignees |
| `/nova-start <id>` | `transition … in_progress` | Moves it to `states.in_progress` |
| `/nova-wrap` | `transition … on_pr` | Moves it to `states.on_pr` when the PR / MR is opened |

`/nova-factory` does the same for each of its tickets.

What a "state" is depends on the tracker:

| Tracker | You pass | `states.*` names a |
|---|---|---|
| Linear | `ENG-123` | workflow state |
| Trello | card URL or short link | list of the board |
| GitHub Issues, GitLab issues | `#123` or `123` | label |
| Asana | task URL or id | section of the project |
| ClickUp | task id or URL | status |
| monday.com | item id or URL | value of the status column |
| Azure DevOps Boards | `123` | state |
| YouTrack | `ABC-123` | value of the State field |

If a name in `states` doesn't match anything, `nova-tracker` shows the options, asks which
one to use and saves it in `config.yml`. Nobody can answer inside `/nova-factory`, so there
the move is skipped and reported.

`nova-tracker` returns a short key for the ticket (`ENG-123`, or `123` for `#123`). That
key names the branch and the folder under `context/changes/`.

## Use it directly

```text
/nova-tracker show ENG-42
/nova-tracker list
/nova-tracker comment ENG-42
/nova-tracker states ENG-42
```

Writes ask for confirmation. Creating tickets and editing their description are left out
on purpose.

## A tracker that isn't listed

Set `ticket_system: none` and paste the ticket into `/nova-start`. If the tracker has an
MCP server, you can also add it to `.mcp.json` yourself and ask Claude to read the ticket
before you start: the flow only needs its text.

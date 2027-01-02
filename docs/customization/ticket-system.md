---
description: Choose where /nova-start reads tickets from — Jira, another work tracker, or pasted by hand.
---

# Ticket system

`/nova-start` can fetch tickets from Jira, from [any other supported work tracker](../integrations/trackers.md) (Linear, Trello, GitHub or GitLab issues, Asana, ClickUp, monday.com, Azure DevOps, YouTrack), or let you paste content manually. The switch is one config key:

```yaml
# novaspec/config.yml
ticket_system: jira    # jira | linear | trello | github | gitlab | … | none
```

## `ticket_system: jira`

The default if you enabled Jira during `npx nova-spec init`.

* `/nova-start PROJ-42` validates the key matches `[A-Z][A-Z0-9]+-[0-9]+`. Wrong format → refuses with a clear message.
* Invokes the [`nova-jira` agent](../integrations/jira.md), which fetches the ticket through the Atlassian MCP server. No API token — you authenticate once with `/mcp` in Claude Code.
* Ticket not found → stops with a clear message. MCP server unavailable or not authenticated → tells you to run `npx nova-spec mcp` and `/mcp`, then falls back to manual paste.
* Assigns the ticket to you and moves it to `in_progress`. `/nova-wrap` later moves it to `on_pr` ("Code Review").
* Branch name uses `{type}/PROJ-42-{slug}` per `branch.pattern`.

The full Jira config block:

```yaml
ticket_system: jira

agents:
  nova-jira:
    mcp_server: "atlassian"
    site: "your-workspace.atlassian.net"
    project: "PROJ"
    transitions:
      in_progress: "In Progress"    # /nova-start
      on_pr: "Code Review"          # /nova-wrap
```

See [Integrations → Jira](../integrations/jira.md) for setup, transitions, and troubleshooting.

## `ticket_system: none`

For teams that don't use a tracker, or use one without an API integration (Linear, GitHub Issues, ClickUp, internal tooling).

```yaml
ticket_system: none
```

What changes:

* `/nova-start <ANYTHING>` accepts any identifier — `auth-rewrite`, `BUG-1234`, `2026-q1-migration`, anything.
* No format validation, no MCP call.
* The command immediately asks you to paste:
  * title
  * description
  * acceptance criteria
  * relevant comments

* Branch name uses your identifier as-is. If `branch.pattern` is `{type}/{ticket}-{slug}` and you pass `auth-rewrite`, you get `feature/auth-rewrite-add-mfa` (slug from the title).

* `/nova-wrap` skips the Jira "move to Code Review" step.

You can leave the `agents.nova-jira` block in `config.yml` even with `ticket_system: none` — it'll just be ignored.

## One task without a ticket

You don't have to switch `ticket_system` for a change that has no ticket. Pass a
description instead of an id and the tracker is left alone for that task:

```text
/nova-start "add a retry with backoff to the uploader"
```

See [/nova-start → Without a ticket](../flow/nova-start.md#without-a-ticket).

## Hybrid use

If your team uses Jira mostly but occasionally has tickets in a different system, switch the config temporarily for those:

```bash
# Edit config.yml: ticket_system: none
/nova-start LINEAR-456
# When done, switch back: ticket_system: jira
```

Or run two project installs of nova-spec in separate clones — but in practice the switch is usually rare enough that one global setting works.

## What changes inside `/nova-start.md`

The command bifurcates on `ticket_system`:

```text
Read novaspec/config.yml → ticket_system

if ticket_system: jira
    Validate $ARGUMENTS matches [A-Z][A-Z0-9]+-[0-9]+
    Invoke nova-jira agent → get <TICKET>
    Not found → stop; MCP unavailable → manual paste

if ticket_system: none (or missing)
    Skip format validation
    Ask for paste
```

You can edit `novaspec/commands/nova-start.md` to add a third path (e.g. `linear`) if you want — see the file for the existing structure.

## Migration between values

* **Going from `jira` to `none`** — just change the key. Existing branches still work; new ones won't validate or move in Jira.
* **Going from `none` to `jira`** — set the key, fill in `agents.nova-jira` (`site`, `project`), run `npx nova-spec mcp` to add the `atlassian` server to `.mcp.json`, then `/mcp` in Claude Code to authenticate.

## What NOT to break

* If you set `ticket_system: jira`, the server named in `agents.nova-jira.mcp_server` must exist in `.mcp.json` and be authenticated (`/mcp`).
* Don't put Jira credentials in `config.yml` or `.env` — nothing reads them anymore.

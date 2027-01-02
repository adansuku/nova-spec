---
description: Pulls the ticket, classifies it, creates the branch, and loads architectural context.
---

# /nova-start

The entry point. Turns a ticket key into a working branch with the right context already loaded.

```text
/nova-start PROJ-42
```

## What it does, in order

1. **Fetches the ticket**. If you pass a description instead of an id (`/nova-start "add retry to the uploader"`), there is no ticket to fetch: see [Without a ticket](#without-a-ticket). Otherwise the path depends on `ticket_system` in `config.yml`:
   - `jira` → invokes the [`nova-jira` agent](../integrations/jira.md) (operation **get**), which reads the ticket through the Atlassian MCP server. Validates the key matches `[A-Z][A-Z0-9]+-[0-9]+` first.
   - another tracker (`linear`, `trello`, `github`, …) → invokes the [`nova-tracker` agent](../integrations/trackers.md), which reads it through that tool's MCP server.
   - `none` → asks you to paste title, description, acceptance criteria, comments. No format check on the identifier.
2. **Classifies the work** into `quick-fix` (<2h, no spec needed), `feature` (2h–3d, full flow), or `architecture` (>3d, requires documented decision in `/nova-wrap`). Picks the more conservative option when torn.
3. **Identifies affected services** from the ticket text, matched against `context/services/<name>.md`. Asks you if unclear.
4. **Creates the git branch** following `branch.pattern` (default `{type}/{ticket}-{slug}`), cut from `branch.base` (default `main`). Verifies the working tree is clean and pulls the base branch first.
5. **Loads context** by invoking the [`context-loader` agent](overview.md) in its own context window. The agent reads `context/stack.md`, `context/conventions.md`, the relevant service files, and 3–5 decisions/gotchas whose names match the ticket scope.
6. **Assigns and moves the ticket** (only `ticket_system: jira`) — through `nova-jira`: assigns it to you if unassigned, and moves it to `agents.nova-jira.transitions.in_progress` (default `"In Progress"`, matched by name or id) if it isn't there already. If no transition matches, the agent asks which one to use and saves it in `config.yml`.
7. **Prints the summary** using `novaspec/templates/ticket-summary.md` and points you at the next step.

## Without a ticket {#without-a-ticket}

Not every change has a ticket. Pass what you want done, in quotes:

```text
/nova-start "add a retry with backoff to the uploader"
```

* It works with any `ticket_system`. No tracker is read or changed.
* The description is the ticket. Acceptance criteria are not invented: `/nova-spec` closes them with you.
* The task gets an id from the date and time, such as `TASK-01021530`. It names the branch (`feature/TASK-01021530-uploader-retry`), the folder under `context/changes/` and the commit.
* `/nova-wrap` opens the PR / MR as usual and skips the tracker step.

## Guardrails

| # | Check | Effect |
|---|---|---|
| 0 | `nova-installed` — `config.yml` and `context/` exist | Refuses to run if nova-spec isn't installed |
| Working tree | Clean (no uncommitted changes) | Stops with a message; commit or stash first |
| Base branch | Exists locally | If missing, asks you which branch to use and recommends setting `branch.base` |

## What it produces

| Artifact | Where |
|---|---|
| Git branch | `<type>/<TICKET>-<slug>` |
| Context summary | Printed to chat (not persisted) |
| `context/changes/active/<TICKET>/` | Created (empty until `/nova-spec`) |

## Next step

| Classification | Next |
|---|---|
| `quick-fix` | `/nova-build` (skips spec + plan) |
| `feature` | `/nova-spec` |
| `architecture` | `/nova-spec` (note: requires documented decision in `/nova-wrap`) |

## Errors you may see

| Error | What it means | Fix |
|---|---|---|
| `Jira can't find PROJ-42 (or you have no access)` | Ticket doesn't exist, wrong project prefix, or your account can't see it | Verify the key and `agents.nova-jira.project` in `config.yml` |
| `Couldn't reach Jira through MCP` | `atlassian` MCP server missing from `.mcp.json` or not authenticated | Run `npx nova-spec mcp`, then `/mcp` in Claude Code. Meanwhile it falls back to manual paste |
| `Working tree is dirty` | Uncommitted changes | Commit or stash, then re-run |
| Branch pattern doesn't match `branch.types` | Branch type not in config | Add it to `branch.types` in `config.yml` |

## Customizing it

* The ticket-summary format → edit `novaspec/templates/ticket-summary.md`.
* The classification heuristic → edit step 2 of `novaspec/commands/nova-start.md`.
* What context is loaded → edit `novaspec/agents/context-loader.md` (e.g. add another file under "Always read").
* Skip the Jira format check → set `ticket_system: none` in `config.yml`.

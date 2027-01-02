---
description: How nova-spec commands, skills, agents and guardrails connect end to end.
---

# Flow overview

nova-spec is twelve slash commands plus a small set of supporting pieces. This page is the map.

## The happy path

<div class="diagram">

![The nova-spec flow in three lanes: a ticket or a task goes through /nova-start, /nova-spec, /nova-plan, /nova-build, /nova-review and /nova-wrap; the wrap opens the PR or MR and updates the memory the next ticket starts from; /nova-rework applies the reviewer's changes.](/diagrams/nova-spec-flow.svg)

</div>

<p class="diagram-note">Scroll sideways on a narrow screen, or <a href="https://adansuku.github.io/nova-spec/diagrams/nova-spec-flow.svg" target="_blank" rel="noreferrer">open the diagram on its own</a>.</p>

Read it left to right along the middle lane. The flow waits for you twice: to approve the
spec, and to confirm the wrap. The bottom lane is why the order matters: `/nova-wrap` writes
what was decided into `context/`, and the next `/nova-start` loads it.

The same path with the skills, agents and guardrails each command calls:

```text
(optional one-time, after install on an existing codebase)
/nova-seed
       │
       ▼
/nova-start TICKET
       │
       ├─► context-loader (agent)         ── reads stack.md, conventions.md, services, decisions, gotchas
       └─► ticket agent (MCP)             ── nova-jira or nova-tracker: get, assign me, transition in_progress
       │
       ▼
/nova-spec
       │
       └─► close-requirement (skill)      ── forces decisions to be closed
       │
       ▼
/nova-plan
       │
       └─► proposal-closed.sh (guardrail) ── greps TBD/TODO/??? in proposal.md
       │
       ▼
/nova-build                                ── executes tasks one by one
       │
       ▼
/nova-review
       │
       ├─► nova-review-agent (subagent)
       │       │
       │       └─► review-checks.sh       ── diff non-empty, files-to-touch present, lint, tests
       │
       ▼
/nova-wrap
       │
       ├─► write-decision (skill)         ── if real architectural decision was made
       ├─► update-service-context (skill) ── if a service's public interface changed
       ├─► nova-github | nova-gitlab      ── find-pr/find-mr, create-pr/create-mr (MCP)
       ├─► ticket agent (MCP)             ── transition on_pr ("Code Review")
       │
       ▼
PR open
       │
       │   ┌────────────────────────────────────────┐
       │   │  Reviewer requests changes             │
       │   ▼                                        │
       │   /nova-rework                             │
       │   ├─► fetch PR feedback (forge agent, MCP) │
       │   ├─► generate "## Review fixes (round N)" │
       │   └─► execute tasks (like /nova-build)     │
       │   /nova-review  →  ✓                       │
       │   /nova-wrap    →  commit + push            │
       │   │              (PR updates, no new PR)   │
       │   └─loop until reviewer approves ──────────┘
       │
       ▼
Reviewer approves + merges PR
       │
       └─► Jira's native forge integration moves ticket to "Done"
           (nova-spec does NOT do this — it's Atlassian's Jira+GitHub
           or Jira+GitLab app, configured once at workspace level)
```

`quick-fix` tickets skip `/nova-spec` and `/nova-plan`.

A task with no ticket takes the same path: `/nova-start "what to do"` gives it an id and skips the tracker. See [/nova-start → Without a ticket](nova-start.md#without-a-ticket).

To run this path on several tickets at once, with one agent per step, see [`/nova-factory`](nova-factory.md).

## The other commands

| Command | Type | When |
|---|---|---|
| [`/nova-status`](nova-status.md) | read-only | Anytime, to inspect where a ticket is |
| [`/nova-diff <path>`](nova-diff.md) | read-only | After a sync flagged a file as "you edited it" |
| [`/nova-sync`](nova-sync.md) | maintenance | Manually trigger what the SessionStart hook does on its own |
| [`/nova-rework`](nova-rework.md) | post-PR | Apply reviewer feedback after `/nova-wrap` — fetches comments, executes fixes, pushes |
| [`/nova-factory <TICKET> ...`](nova-factory.md) | optional, parallel | Several tickets at once: one worktree and four agents (plan, code, review, merge request) per ticket. Stops at the PR / MR; anything doubtful waits for a person |
| [`/nova-seed`](nova-seed.md) | bootstrap | One-time, on adopting nova-spec on an existing codebase — populates `context/` |

## MCP agents (`/nova-jira`, `/nova-tracker`, `/nova-github`, `/nova-gitlab`)

Four thin agents cover everything around the formal `/nova-*` flow. Each one only calls the tools of its MCP server — see [MCP agents](../integrations/mcp.md):

| Command | Agent | What it does |
|---|---|---|
| [`/nova-jira show <TICKET>`](../integrations/jira.md) | `nova-jira` | Show ticket details (formatted) |
| [`/nova-jira list`](../integrations/jira.md) | `nova-jira` | Your open tickets |
| [`/nova-jira improve <TICKET>`](../integrations/jira.md) | `nova-jira` | Detect quality gaps, ask 2-4 questions, update the ticket in Jira |
| [`/nova-jira comment <TICKET>`](../integrations/jira.md) | `nova-jira` | Add a comment |
| [`/nova-jira transitions <TICKET>`](../integrations/jira.md) | `nova-jira` | List reachable transitions (debug config) |
| [`/nova-github list` / `my` / `review-requested`](../integrations/github.md) | `nova-github` | List PRs |
| [`/nova-github review <NUMBER>`](../integrations/github.md) | `nova-github` | Review a PR — fetch, comment, approve / request changes |
| [`/nova-github checks`](../integrations/github.md) | `nova-github` | CI checks for the current branch's PR |
| [`/nova-github merge <NUMBER>`](../integrations/github.md) | `nova-github` | Merge a PR (squash by default) |
| [`/nova-gitlab list` / `my` / `assigned`](../integrations/gitlab.md) | `nova-gitlab` | List MRs |
| [`/nova-gitlab review <IID>`](../integrations/gitlab.md) | `nova-gitlab` | Review an MR — fetch, comment |
| [`/nova-gitlab pipeline`](../integrations/gitlab.md) | `nova-gitlab` | Pipeline status for current branch |
| [`/nova-gitlab approve <IID>` / `merge <IID>`](../integrations/gitlab.md) | `nova-gitlab` | Approve or merge an MR |
| [`/nova-gitlab branch <TICKET>`](../integrations/gitlab.md) | `nova-gitlab` | Create branch from a Jira ticket (alternative to `/nova-start`) |

`nova-tracker` does for [every other work tracker](../integrations/trackers.md) (Linear, Trello, GitHub or GitLab issues, Asana, ClickUp, monday.com, Azure DevOps, YouTrack) what `nova-jira` does for Jira: `/nova-tracker show`, `list`, `comment` and `states`.

The same agents are also used **automatically**: the ticket agent (`nova-jira` or `nova-tracker`) by `/nova-start` (fetch, assign, move to "In Progress") and `/nova-wrap` (move to "Code Review"); `nova-github` / `nova-gitlab` by `/nova-wrap` (find / create the PR/MR) and `/nova-rework` (fetch review feedback). One agent, two modes.

## Pieces in one paragraph

* **Commands** (`novaspec/commands/*.md`) — markdown with imperative instructions for the agent. One per `/nova-*` slash command.
* **Skills** (`novaspec/skills/<name>/SKILL.md`) — reusable units invoked by commands. Seven ship: `close-requirement`, `write-decision`, `update-service-context`, and four MCP agents — `nova-jira` (Atlassian MCP), `nova-tracker` (the MCP server of any other work tracker), `nova-github` (GitHub MCP), `nova-gitlab` (GitLab MCP).
* **Agents** (`novaspec/agents/*.md`) — sub-agents that run in their own context window. Six ship: `context-loader` (loads memory at `/nova-start`), `nova-review-agent` (runs the review), and the four that only [`/nova-factory`](nova-factory.md) uses — `nova-factory-planner`, `nova-factory-coder`, `nova-factory-merger` and `nova-factory-gate` (the optional auto-merge).
* **Guardrails** (`novaspec/guardrails/`) — deterministic preconditions. `checklist.md` lists 7 invariants; `proposal-closed.sh` and `review-checks.sh` are bash scripts that exit non-zero to block.
* **Templates** (`novaspec/templates/*.md`) — starting shapes for `proposal.md`, `tasks.md`, `commit.md`, `pr-body.md`, `review.md`, `status-report.md`, `ticket-summary.md`.
* **CLI** (`bin/nova-spec.js` → `lib/`) — `init`, `sync`, `mcp`, `forge`, `source`. The CLI is what `npx nova-spec ...` runs; the slash commands invoke it for deterministic local operations (forge detection, PR/MR vocabulary, source path lookup). It never calls an external API.

## How the agent discovers all this

The installer creates symlinks under `.claude/` (and `.opencode/`):

```text
.claude/commands  →  ../novaspec/commands/
.claude/skills    →  ../novaspec/skills/
.claude/agents    →  ../novaspec/agents/
```

Claude Code's standard slash-command and skill discovery picks them up. There is no plugin, no registry, no daemon. Editing `novaspec/commands/nova-wrap.md` directly changes what the agent does — the next session sees your edit through the symlink.

## How files reach you when nova-spec releases an update

Two mechanisms work together:

1. **`SessionStart` hook** in `.claude/settings.local.json` runs `npx nova-spec@latest sync` every time Claude Code or OpenCode starts. The `@latest` forces npm to re-check the registry, so a published `1.0.3` reaches every developer the next time they open the IDE.

2. **Hash-compare in sync.** Every framework file is hashed (SHA-256) at install time. On sync, the new shipped hash is compared with what was last shipped (recorded in the manifest). If your local copy still matches the previously-shipped hash, the new version overwrites it. If you edited the file, your edit is preserved and the path is reported in the sync output.

See [Architecture → Sync internals](../architecture/sync-internals.md) for the gritty details.

## What happens at each step

Click into the dedicated page for each command:

* [`/nova-start`](nova-start.md) — classify, branch, load context
* [`/nova-spec`](nova-spec.md) — close decisions, write `proposal.md`
* [`/nova-plan`](nova-plan.md) — translate spec into `tasks.md`
* [`/nova-build`](nova-build.md) — execute tasks one by one
* [`/nova-review`](nova-review.md) — deterministic checks + LLM review
* [`/nova-wrap`](nova-wrap.md) — memory, commit, PR/MR, close ticket
* [`/nova-status`](nova-status.md) — read-only state inspection

<p align="center">
  <img src="img/novaspec-logo.svg" alt="nova-spec" width="480">
</p>

<p align="center">
  <strong>Spec-Driven Development for Claude Code and OpenCode.</strong><br>
  From a ticket to a merged PR in explicit steps, with architectural memory that doesn't decay.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Status: experimental" src="https://img.shields.io/badge/status-experimental-orange.svg">
  <a href="https://www.npmjs.com/package/nova-spec"><img alt="npm" src="https://img.shields.io/npm/v/nova-spec.svg"></a>
  <img alt="Built for Claude Code" src="https://img.shields.io/badge/built%20for-Claude%20Code%20%7C%20OpenCode-purple.svg">
</p>

<p align="center">
  <a href="https://adansuku.github.io/nova-spec/"><strong>📖 Read the documentation →</strong></a>
</p>

---

## What it is

`nova-spec` adds `/nova-*` slash commands to Claude Code (and OpenCode) that turn a ticket into a traceable change: classify, close requirements, plan, implement task by task, review, and wrap up with commit + PR + memory update.

<p align="center">
  <img src="docs/public/diagrams/nova-spec-flow.svg" alt="The nova-spec flow in three lanes: a ticket or a task goes through /nova-start, /nova-spec, /nova-plan, /nova-build, /nova-review and /nova-wrap; the wrap opens the PR or MR and updates the memory the next ticket starts from; /nova-rework applies the reviewer's changes.">
</p>

Architectural memory (`context/decisions/`, `context/gotchas/`, `context/services/`) lives in atomic markdown files that humans edit and `grep` finds.

It's not a template or a generator. It's a set of conventions + commands that your AI agent runs as slash commands inside your repo.

## Who is this for

- Developers using **Claude Code** or **OpenCode** on real projects, not toy demos.
- Teams that want their AI agent to follow a **disciplined ticket → PR flow** instead of one-shotting code.
- Anyone tired of **re-explaining the same architectural context** every new chat.

If you only use Claude Code for one-off scripts, this is overkill. If you ship to production with it, read on.

## Quickstart

```bash
npx nova-spec init
```

That's it. The interactive wizard asks where to install (global or per-project), which runtime (Claude Code, OpenCode, or both), and optionally your Jira site + project and your forge. It generates a ready-to-use `config.yml` and adds the MCP servers it needs to `.mcp.json` — no manual editing, no API tokens. Open Claude Code and run `/mcp` once to authenticate them.

Then open your editor and run your first ticket:

```
/nova-start PROJ-123
```

## A taste of it

What `/nova-start PROJ-42` actually does:

```text
> /nova-start PROJ-42

Ticket: PROJ-42 — "Add rate limiting to /api/login"
Classification: feature (2h-3d)
Affected services: auth-api ✓

Branch created: feature/PROJ-42-rate-limit-login (from main)

Loaded context:
  Stack: ✓ loaded
  Conventions: ✓ loaded
  Services: auth-api ✓
  Decisions read: throttling-strategy.md, redis-usage.md
  Gaps: none
  Questions: none

Next step: /nova-spec
```

No code yet. The agent classified the work, created the branch, and pulled in only the architectural decisions that matter for this ticket.

## Flow

```
/nova-start → /nova-spec → /nova-plan → /nova-build → /nova-review → /nova-wrap → /nova-rework (if review feedback)
```

| Command | What it does |
|---|---|
| `/nova-start <TICKET>` | Pulls the ticket, classifies it (quick-fix / feature / architecture), creates a branch, loads context. With no ticket: `/nova-start "what to do"` |
| `/nova-spec` | Closes open decisions and writes `proposal.md` |
| `/nova-plan` | Translates the spec into `tasks.md` (plan + tasks) |
| `/nova-build` | Executes tasks one by one with incremental review |
| `/nova-review` | Final code review against spec, conventions and decisions |
| `/nova-wrap` | Updates memory, archives the spec, creates commit and PR — moves Jira to **Code Review** |
| `/nova-rework` | Apply reviewer feedback rounds after PR is open — pushes to existing PR |
| `/nova-status [TICKET]` | Current status of the ticket (read-only) |
| `/nova-sync` | Updates nova-spec core to the latest version |
| `/nova-diff <path>` | Shows diff between your local edits and the latest package version |
| `/nova-factory <TICKET> ...` | **Optional.** Several tickets in parallel — one worktree per ticket; one agent plans, one codes, one reviews, one opens the PR/MR. Doubts wait for a person; nothing is deployed, and nothing is merged unless you set `factory.auto_merge: true` |
| `/nova-seed` | **One-time** bootstrap of `context/` (stack, conventions, services) from an existing codebase |

`quick-fix` tickets skip `/nova-spec` and `/nova-plan`. **Jira ticket reaches "Done" automatically when the PR merges** via Jira's native GitHub / GitLab integration — nova-spec doesn't do that step.

### The factory (optional)

`/nova-factory PROJ-41 PROJ-42 "a task with no ticket"` runs that same flow on several tickets at once: one git worktree per ticket and one agent per step. It stops at the PR / MR, and anything in doubt waits for a person. [How it works](https://adansuku.github.io/nova-spec/flow/nova-factory).

<p align="center">
  <img src="docs/public/diagrams/nova-factory.svg" alt="nova-factory on top of nova-spec in five lanes: your work list, the /nova-factory command, the orchestrator with its thread pool, the nova-spec flow with one agent per step, and the fix rounds. Every thread ends ready, with its PR or MR open, or parked for a person.">
</p>

To watch it, the **board** extra (`npx nova-spec board`, kept apart from the core in `extras/`) opens a read-only board in your browser: every ticket in its column (queued, coding, review, needs attention, PR / MR open…) and, on click, its trail step by step. `npx nova-spec board --demo` shows a made-up run. [The board](https://adansuku.github.io/nova-spec/extras/board).

### MCP agents (work tracker, GitHub, GitLab)

All integrations run through MCP servers — no REST clients, no `gh` / `glab`, no API tokens in config. Thin agents call their server's tools, both inside the `/nova-*` flow and on demand. `nova-jira` is shown here; `nova-tracker` does the same for [Linear, Trello and the other trackers](https://adansuku.github.io/nova-spec/integrations/trackers):

| Command | What it does |
|---|---|
| `/nova-jira show <TICKET>` | Show ticket details (formatted) |
| `/nova-jira list` | Your open tickets |
| `/nova-jira improve <TICKET>` | Detect quality gaps, ask 2-4 questions, update the ticket in Jira |
| `/nova-jira comment <TICKET>` | Add a comment |
| `/nova-jira transitions <TICKET>` | List reachable transitions |
| `/nova-github list` / `my` / `review-requested` | List PRs |
| `/nova-github review <NUMBER>` / `checks` / `merge <NUMBER>` | Review a PR, CI status, merge |
| `/nova-gitlab list` / `my` / `assigned` | List MRs |
| `/nova-gitlab review <IID>` / `pipeline` | Review an MR, pipeline status |
| `/nova-gitlab approve <IID>` / `merge <IID>` | Approve or merge an MR |

`nova-jira` (Atlassian MCP) also powers `/nova-start` and `/nova-wrap`; `nova-github` / `nova-gitlab` (picked by `forge.type`) create the PR/MR in `/nova-wrap` and fetch feedback in `/nova-rework`. Run `npx nova-spec mcp` to (re)generate `.mcp.json` from your config. Details: [MCP agents](https://adansuku.github.io/nova-spec/integrations/mcp), [Jira](https://adansuku.github.io/nova-spec/integrations/jira), [GitHub](https://adansuku.github.io/nova-spec/integrations/github) and [GitLab](https://adansuku.github.io/nova-spec/integrations/gitlab).

## Customizing the framework

Edit any file under `novaspec/` directly. **There is no separate "custom" folder** — your edits live where they're used. `npx nova-spec sync` hash-compares every file and never overwrites the ones you've touched.

### The 5 things your team will likely want to change

1. **PR / MR template** → `novaspec/templates/pr-body.md`
   What `/nova-wrap` puts in the description box. Add your team's QA checklist, ticket-link format, security notes.

2. **Code review checklist** → `novaspec/templates/review.md`
   The structure `/nova-review` follows. Add your conventions, your blockers, your sections.

3. **Commit message format** → `novaspec/templates/commit.md`
   Conventional commits, custom prefixes, ticket-in-subject — whatever your team enforces.

4. **Ticket system** → `novaspec/config.yml` → `ticket_system`
   Set to `jira` for Atlassian Jira, to another tracker (`linear`, `trello`, `github`, `gitlab`, `asana`, `clickup`, `monday`, `azure-devops`, `youtrack` — list them with `npx nova-spec mcp list`), or `none` to paste tickets manually. `none` skips ticket-key validation in `/nova-start`.

5. **Stack & conventions context** → `context/stack.md` and `context/conventions.md`
   Loaded at the start of every ticket so the agent knows your tech, your patterns, your "we don't do that here". The installer creates both files with comments explaining what to put in them.

Other useful tweaks: forge (`config.yml` → `forge.type`: github/gitlab → picks `nova-github` / `nova-gitlab`), Jira transitions (`agents.nova-jira.transitions`), branch base (`branch.base`), guardrails (`novaspec/guardrails/*.sh`).

After any edit, commit it with the team — everyone gets the same flow.

## Keeping up to date

`npx nova-spec sync` runs automatically when Claude Code or OpenCode start (via a `SessionStart` hook). You can also run it manually:

```bash
npx nova-spec sync
```

It updates only the files you haven't edited locally and reports the rest.

To change the configuration later — work tracker, base branch, the factory's threads and models — run `npx nova-spec config`: it asks, shows the change and rewrites `config.yml`, keeping a backup. If the file has a problem (a typo in a key, a tracker that doesn't exist, a missing MCP server), Claude tells you when you open a session; `npx nova-spec config --check` prints the list. Full guide: [Configuration](https://adansuku.github.io/nova-spec/configuration).

Coming from an older version whose `config.yml` still holds API tokens? See what the upgrade changes before it happens:

```bash
npx nova-spec migrate --dry-run   # show the changes, write nothing
npx nova-spec migrate             # apply them; the old file is backed up first
```

## Principles

- **No skipping steps.** Each command has a guardrail that checks preconditions.
- **No making up context.** If info is missing, the command asks.
- **Human checkpoints** after `/nova-spec` and before `/nova-wrap`.
- **Memory that doesn't decay:** one fact = one file, name = index, explicit supersede.

## Documentation

**Full docs site**: [adansuku.github.io/nova-spec](https://adansuku.github.io/nova-spec/) — getting started, every command, customization, integrations, architecture, troubleshooting, working as a team.

Local references in this repo:
- Install options: [INSTALL.md](./INSTALL.md)
- Design philosophy: [PHILOSOPHY.md](./PHILOSOPHY.md)
- Contributing: [CONTRIBUTING.md](./CONTRIBUTING.md)

## License

MIT — see [LICENSE](./LICENSE).

---
description: Every key in novaspec/config.yml with its default and effect.
---

# config.yml reference

`novaspec/config.yml` is your project config. The installer generates it; everything else respects it. **Commit it**: it is the team's configuration, the same for everyone. It contains **no API tokens** — every integration runs through an MCP server declared in `.mcp.json` (see [MCP agents](../integrations/mcp.md)) and each developer authenticates there with their own account.

## Full example

```yaml
branch:
  pattern: "{type}/{ticket}-{slug}"
  types:
    bugfix: bugfix
    hotfix: hotfix
    feature: feature
    documentation: docs
    refactor: refactor
    chore: chore
    architecture: arch
  ticket_case: upper    # upper | lower
  base: "main"

forge:
  type: auto    # auto | github | gitlab | none  → picks nova-github / nova-gitlab

ticket_system: jira    # jira | linear | trello | github | gitlab | asana | clickup | monday | azure-devops | youtrack | none

agents:
  nova-jira:
    mcp_server: "atlassian"
    site: "your-workspace.atlassian.net"
    project: "PROJ"
    transitions:              # transition name or id
      in_progress: "In Progress"    # /nova-start
      on_pr: "Code Review"          # /nova-wrap, when the PR/MR is opened
  nova-github:
    mcp_server: "github"
  nova-gitlab:
    mcp_server: "gitlab"
    host: "https://gitlab.com"

# Optional — only read by /nova-factory. Works without it.
factory:
  max_parallel: 3
  setup: ""
  fix_rounds: 1
  max_tasks: 8
models:
  default: ""
  nova-plan: ""
  nova-build: ""
  nova-review: ""
  nova-wrap: ""
```

The canonical template ships as `novaspec/config.example.yml`.

## `branch:`

Controls how `/nova-start` names the new branch.

| Key | Default | Effect |
|---|---|---|
| `branch.pattern` | `{type}/{ticket}-{slug}` | Branch-name template. Tokens: `{type}`, `{ticket}`, `{slug}`. |
| `branch.types` | (7 entries: `bugfix`, `hotfix`, `feature`, `documentation` → `docs`, `refactor`, `chore`, `architecture` → `arch`) | Map of classification → branch prefix. The **values** are the actual prefixes used; keys are display names. |
| `branch.ticket_case` | `upper` | `upper` (`PROJ-42`) or `lower` (`proj-42`) for the `{ticket}` token. |
| `branch.base` | `main` | Branch new ticket branches are cut from, and PR/MR target. |

`branch.types` example: `documentation: docs` means tickets classified as "documentation" get a branch starting with `docs/`. Add or rename freely. Whatever values appear here are also accepted by guardrail #1 (`branch-pattern`).

## `forge:`

Selects the forge agent used by `/nova-wrap` (PR/MR creation) and `/nova-rework` (review feedback).

| Key | Default | Effect |
|---|---|---|
| `forge.type` | `auto` | `auto` re-detects from `git remote`. `github` → `nova-github`, `gitlab` → `nova-gitlab`, `none` → no agent. |

`forge.type: none` disables PR/MR creation. `/nova-wrap` commits and prints the title and body for you to open the PR/MR by hand.

See [Integrations → Forge](../integrations/forge.md).

## `ticket_system`

Where `/nova-start` reads the ticket from.

| Value | Behavior |
|---|---|
| `jira` | `/nova-start <KEY>` validates regex `[A-Z][A-Z0-9]+-[0-9]+`, fetches the ticket through `nova-jira`, assigns it, and moves it to `in_progress`. `/nova-wrap` moves it to `on_pr`. |
| `linear`, `trello`, `github`, `gitlab`, `asana`, `clickup`, `monday`, `azure-devops`, `youtrack` | No format check. `/nova-start <id>` fetches the ticket through `nova-tracker`, assigns it and moves it to `states.in_progress`. `/nova-wrap` moves it to `states.on_pr`. See [Work trackers](../integrations/trackers.md). |
| `none` | No format check, no MCP call. `/nova-start` asks you to paste content. |

A missing key behaves like `none`. (When migrating a legacy config that had a `jira:` block, `sync` sets it to `jira`.)

See [Customization → Ticket system](../customization/ticket-system.md).

## `agents:`

One block per agent. Each agent is a skill in `novaspec/skills/<name>/` that only calls the tools of its MCP server. `mcp_server` must match a server name in `.mcp.json` — regenerate that file with `npx nova-spec mcp`.

### `agents.nova-jira`

Used when `ticket_system: jira`. Ignored otherwise.

| Key | Default | Effect |
|---|---|---|
| `mcp_server` | `atlassian` | Server name in `.mcp.json`. |
| `site` | — | Site host (e.g. `your-workspace.atlassian.net`, no scheme), passed as `cloudId` to the Atlassian MCP tools. |
| `project` | — | Default project key. Used by `/nova-jira list` and in error hints. |
| `transitions.in_progress` | `In Progress` | Transition name or id applied by `/nova-start`. |
| `transitions.on_pr` | `Code Review` | Transition name or id applied by `/nova-wrap` when the PR/MR is opened. |

Transitions are matched by id, or by name (case-insensitive) against the transition name or destination status. If nothing matches, the agent asks which one to use and persists its name here. Inspect them with `/nova-jira transitions <TICKET>`.

See [Integrations → Jira](../integrations/jira.md).

### `agents.nova-github`

| Key | Default | Effect |
|---|---|---|
| `mcp_server` | `github` | Server name in `.mcp.json`. The server reads `GITHUB_PERSONAL_ACCESS_TOKEN` from your environment. |

See [Integrations → GitHub](../integrations/github.md).

### `agents.nova-gitlab`

| Key | Default | Effect |
|---|---|---|
| `mcp_server` | `gitlab` | Server name in `.mcp.json`. |
| `host` | `https://gitlab.com` | GitLab base URL (no trailing slash). The MCP server is `<host>/api/v4/mcp`. |

See [Integrations → GitLab](../integrations/gitlab.md).

### `agents.nova-tracker`

Present when `ticket_system` is a tracker other than Jira. See [Work trackers](../integrations/trackers.md).

| Key | Default | Notes |
|---|---|---|
| `mcp_server` | the tracker's name (`linear`, `trello`, …) | Server name in `.mcp.json`. For `github` and `gitlab` it is the forge agent's server and is not a separate setting. |
| `host` | `""` | Only `azure-devops` (organization name) and `youtrack` (site URL). Without it `npx nova-spec mcp` can't build the server URL. |
| `project` | `""` | Team, board or project the agent stays inside. Optional. |
| `states.in_progress` | `In Progress` | Where `/nova-start` moves the ticket. |
| `states.on_pr` | `In Review` | Where `/nova-wrap` moves it when the PR / MR is opened. |

## `factory:` {#factory}

You don't have to write this section by hand: [`npx nova-spec config`](cli.md#config) asks for each value and writes it, and `npx nova-spec config --set factory.max_tasks=5 --yes` sets one from a script.

Optional. Only [`/nova-factory`](../flow/nova-factory.md) reads it; the interactive flow ignores it. The installer writes it as a commented block — uncomment it to change a default.

| Key | Default | Effect |
|---|---|---|
| `factory.max_parallel` | `3` | Threads (tickets) in flight at once. Anything that isn't an integer ≥ 1 falls back to the default. `max_threads` is read as another name for this key. |
| `factory.setup` | `""` | Command run once inside each new worktree, before the first agent (e.g. `npm ci`). A fresh worktree has no gitignored files, so no installed dependencies. If it fails, the thread is parked. |
| `factory.fix_rounds` | `1` | How many times the coder may fix a change the reviewer rejected, each followed by a new review. `0` parks the thread at the first rejection. Anything that isn't an integer ≥ 0 falls back to the default. |
| `factory.max_tasks` | `8` | The biggest plan the factory takes. A ticket whose plan needs more tasks is parked for a person instead of being built. Anything that isn't an integer ≥ 1 falls back to the default. |
| `factory.auto_merge` | `false` | `true` lets the factory merge each PR / MR into `branch.base` after it is open, through the forge, when its checks pass and the forge allows it. Anything other than `true` is `false`. See [Auto-merge](../flow/nova-factory.md#auto-merge). |

## `models:` {#models}

Optional. The model each `/nova-factory` step runs on. `""` means the model of the session that launched the factory.

| Key | Step | Agent |
|---|---|---|
| `models.default` | any step without its own value | — |
| `models.nova-plan` | plan | `nova-factory-planner` |
| `models.nova-build` | code | `nova-factory-coder` |
| `models.nova-review` | review | `nova-review-agent` |
| `models.nova-wrap` | merge request | `nova-factory-merger` |

Values: `opus`, `sonnet`, `haiku` (Claude Code subagent models). The keys are named after the interactive command each step stands in for. Today only the factory reads this section: `/nova-plan`, `/nova-build` and the rest run on the session's model. Other keys you add are kept as written.

## How keys are read

Every command that needs config reads `novaspec/config.yml` directly (not from a cache). Edit and the next command sees the change. No restart required.

The CLI side (`nova-spec mcp`, `nova-spec forge`, `sync`) parses it with a regular YAML parser. Malformed YAML is reported, never rewritten.

## Migration from older configs

`lib/migrate-config.js` runs during `sync`, and on demand with [`npx nova-spec migrate`](cli.md#migrate), which shows the changes before applying them (`--dry-run` only shows them). The current migration is structural:

| Migration | Detects | Applies |
|---|---|---|
| `agents-via-mcp` | No `agents:` block, or a legacy `jira:` / `gitlab:` / `github:` block, or `forge.cli` | Rewrites the whole file in the current schema |

What it does with legacy keys:

* `jira.url` → `agents.nova-jira.site` (scheme stripped); `jira.project` → `agents.nova-jira.project`
* `jira.transitions.in_progress` → `transitions.in_progress`; `jira.transitions.on_pr`, `jira.transitions.done` or `done_transition_id` → `transitions.on_pr`
* `gitlab.host` → `agents.nova-gitlab.host`
* `ticket_system`, if missing, is set to `jira` when a legacy `jira.url` / `jira.skill` existed (otherwise `none`)
* **Dropped**: `jira.email`, `jira.token`, `jira.skill`, any `gitlab:` / `github:` token, `forge.cli`
* `branch:` is kept

Because the file is re-rendered, **comments in the old file are lost**. The previous file is saved first to `~/.nova-spec-backups/`, outside the repo and readable only by you; if that copy can't be written, the config is left as it was. Right after the migration, `sync` configures `.mcp.json` once (or prints `claude mcp add` commands for a global install). Then run `/mcp` in Claude Code to authenticate.

The migration is idempotent: its output never matches the detection again. You don't have to do anything — it runs automatically. To read the changes before they happen, run `npx nova-spec migrate --dry-run` before `sync`. See [Architecture → Sync internals](../architecture/sync-internals.md).

## Sharing an existing config {#sharing-an-existing-config}

Installs made before integrations moved to MCP kept `config.yml` out of git, because it could hold tokens. `npx nova-spec sync` now shares it for you:

1. It migrates the file, which drops the tokens.
2. It checks that nothing in it looks like a secret: no `token`, `password`, `api_key` or `email` key with a value, and no value with a known token prefix.
3. If the file is clean, it removes the `novaspec/config.yml` line from the `# nova-spec (local)` block of your `.gitignore`. The file then shows up in `git status`.

What is left for you: read the file once, then commit `.gitignore`, `novaspec/config.yml` and `.mcp.json`.

If something still looks like a secret, the file stays ignored and sync names the key. Remove it and run `npx nova-spec sync` again.

sync only removes the line nova-spec itself added. If your team ignores `novaspec/config.yml` somewhere else in `.gitignore`, that line is yours and stays.

Teammates pull and are done. If git complains that their own untracked `config.yml` would be overwritten, they move it away first.

## What NOT to put in this file

* **Secrets**. Nothing in nova-spec needs a token in config. Authentication belongs to the MCP servers (OAuth via `/mcp`, or `GITHUB_PERSONAL_ACCESS_TOKEN` in your env for GitHub).
* **Per-developer overrides**. The file is shared: what you write here applies to the whole team.

## Where it lives

* Path: `novaspec/config.yml`
* Committed: yes. [Installs from before 1.1 gitignore it](#sharing-an-existing-config)
* Created by: `npx nova-spec init`
* Read by: every command + agent that needs project settings + the CLI subcommands `mcp`, `forge` and `sync`

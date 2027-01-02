---
description: Everything you can configure in nova-spec and the three ways to do it — the install wizard, npx nova-spec config, or editing novaspec/config.yml.
---

# Configuration

Everything nova-spec reads lives in one file, `novaspec/config.yml`. It holds no secrets —
every integration goes through an MCP server — so you commit it and the whole team shares it.

## Three ways to change it

| When | How |
|---|---|
| Installing | `npx nova-spec init` asks for the work tracker, the base branch and the forge, and writes the file. |
| Later, by answering questions | `npx nova-spec config` — pick the sections to change; the current values are the defaults. |
| Later, from a script | `npx nova-spec config --set branch.base=develop --yes` |
| By hand | Edit `novaspec/config.yml`. Every key is in the [reference](reference/config-yml.md). |

`config` shows the change as a diff before writing, keeps a copy of the previous file in
`~/.nova-spec-backups/`, and adds any MCP server the new configuration needs to
`.mcp.json`. Details: [CLI → `config`](reference/cli.md#config).

## What you can configure

### Where tickets come from

```yaml
ticket_system: linear        # jira | linear | trello | github | gitlab | asana | clickup | monday | azure-devops | youtrack | none
```

Each tracker is reached through its own MCP server. `npx nova-spec mcp list` prints them
and marks the one in use. With `none` you paste the ticket, or start from a sentence:
`/nova-start "what to do"`. See [Work trackers](integrations/trackers.md).

### Where work starts and where it goes

```yaml
branch:
  base: "develop"            # ticket branches are cut from it; PRs / MRs target it
forge:
  type: auto                 # auto | github | gitlab | none
```

`auto` reads the forge from your git remote. See [GitHub](integrations/github.md) and
[GitLab](integrations/gitlab.md).

### Which MCP servers are used

You don't list servers: they follow from the two choices above. `ticket_system` decides
the tracker's server and `forge.type` the forge's. To see and apply them:

```bash
npx nova-spec mcp list       # the tracker catalog, with the current one marked
npx nova-spec mcp            # write the servers this config needs to .mcp.json
```

Then `/mcp` in Claude Code to sign in. The server *name* each agent looks for is
`agents.<agent>.mcp_server`; change it only if your `.mcp.json` calls the server something
else. See [MCP agents](integrations/mcp.md).

### The factory

Optional; [`/nova-factory`](flow/nova-factory.md) works without this section.

```yaml
factory:
  max_parallel: 3            # threads (tickets) in flight at once
  max_tasks: 8               # a plan with more tasks than this goes to a person
  fix_rounds: 1              # coder retries after a rejected review; 0 = none
  setup: "npm ci"            # run once in each new worktree
  auto_merge: false          # true = merge into branch.base when review and checks pass
```

With `auto_merge: false` a thread ends at the open PR / MR and a person merges. With
`true`, a merge gate merges it — only if it is exactly the commit that was reviewed, the
forge reports no conflicts, every check passed and the forge accepts the merge. Read
[Auto-merge](flow/nova-factory.md#auto-merge) before turning it on.

### The model of each step

```yaml
models:
  default: "sonnet"          # every step without its own model
  nova-plan: "opus"          # planner: writes the spec and the plan
  nova-build: "sonnet"       # coder: implements, and fixes after a rejected review
  nova-review: "opus"        # reviewer
  nova-wrap: "haiku"         # merge request, and the merge gate
```

An empty value means `models.default`; if that is empty too, the model of the session
that launched the factory. Three things to know:

- The spec and the plan are written by the same agent in one pass, so they share `nova-plan`.
- `/nova-start` inside the factory is done by the orchestrator: your session's model.
- Only the factory reads this section. The step-by-step commands (`/nova-start`,
  `/nova-spec`, …) run on the model of your session.

### Everything else

Branch naming (`branch.pattern`, `branch.types`, `branch.ticket_case`) and the names of
the tracker's states (`agents.nova-jira.transitions`, `agents.nova-tracker.states`) are
in the [reference](reference/config-yml.md). The PR template, the review checklist and the
commit format are files, not keys: see [Customization](customization/overview.md).

## When the file is wrong

nova-spec never refuses to run because of a bad value: a key it doesn't know is ignored
and a value it can't use becomes the default. That is forgiving, and it also means a typo
can go unnoticed — `max_task: 5` does nothing. So the file is checked for you:

```bash
npx nova-spec config --check
```

```text
  novaspec/config.yml needs attention:

  ✗ ticket_system: "lineal" is not a tracker nova-spec knows (did you mean "linear"?). Tickets can't be read.
     → npx nova-spec mcp list, then npx nova-spec config
  ⚠ factory.max_task is not a key nova-spec reads (did you mean "max_tasks"?). It has no effect.
     → npx nova-spec config
```

**You don't have to remember to run it.** The same check runs every time you open Claude
Code, as part of the [auto-sync hook](architecture/auto-sync-hook.md). If it finds
something, Claude Code shows a one-line notice and Claude tells you what is wrong and
which command fixes it. When the file is fine, you see nothing.

What it looks for:

| Problem | Level |
|---|---|
| The file is missing, or is not valid YAML | error |
| `ticket_system` or `forge.type` is not one of the known values; `branch.base` is empty | error |
| A tracker that needs its site (YouTrack, Azure DevOps) has no `agents.nova-tracker.host` | error |
| The file still uses the format from before the MCP agents, or holds what looks like a secret | warning |
| Jira is the tracker but its site or project was never filled in | warning |
| A `factory:` key nova-spec doesn't read, or a value that falls back to the default | warning |
| `factory.auto_merge` is on but there is no forge to merge through | warning |
| A `models:` value that is not text | warning |
| `.mcp.json` lacks a server the configuration needs | warning |

An **error** means a command can't do its job; `config --check` exits 1. A **warning**
means it works, but not as the file says.

## Coming from an older version

```bash
npx nova-spec migrate --dry-run   # see what changes
npx nova-spec migrate             # apply it; the old file is backed up first
```

See [CLI → `migrate`](reference/cli.md#migrate).

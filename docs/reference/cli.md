---
description: Every npx nova-spec subcommand, what it does, and when to call it.
---

# CLI reference

The `nova-spec` CLI lives at `bin/nova-spec.js` (registered in `package.json` → `bin`). Every subcommand is implemented in `lib/`.

```text
npx nova-spec <subcommand> [args...]
```

## `init`

Interactive installer. Run once per project (or once globally).

```bash
npx nova-spec init
# or simply:
npx nova-spec
```

Prompts:

1. **Scope** — `project` (current dir) / `global` (`~/.claude`) / `update`
2. **Runtime** — `claude` / `opencode` / `both`
3. **Ticket system** — `jira` / `none`
4. **Jira site + project key** (only if `jira`) — no email, no token
5. **Base branch** — default `main`
6. **Forge** — auto-detected from `git remote`; you confirm or override
7. **GitLab URL** (only if the forge is GitLab) — default `https://gitlab.com`

Side effects:

* Copies framework files from the installed package into `novaspec/`
* Generates `novaspec/config.yml`
* Merges the MCP servers for the enabled agents (`nova-jira`, `nova-github`, `nova-gitlab`) into the project's `.mcp.json` — existing servers with the same name are never overwritten. Global install prints `claude mcp add --scope user …` commands instead. Skipped for an OpenCode-only runtime. Afterwards, run `/mcp` in Claude Code to authenticate.
* Creates `.claude/` and/or `.opencode/` symlinks
* Installs `SessionStart` hook in `.claude/settings.local.json`
* Creates `context/` scaffolding (project install only): `stack.md`, `conventions.md`, plus `decisions/`, `gotchas/`, `services/`, `changes/active/`, `changes/archive/`
* Generates initial `.nova-manifest.json`
* Adds entries to `.gitignore`

`init` is safe to re-run if you need to repair a broken install. It preserves `novaspec/config.yml` and does not overwrite an existing `CLAUDE.md`, but it will re-copy stock framework files under `novaspec/`. For updates that must not clobber local edits, use `npx nova-spec sync`.

`update` scope is a shortcut for `npx nova-spec sync`.

## `sync`

Apply package updates to an existing install.

```bash
npx nova-spec sync
```

Runs automatically on every Claude Code / OpenCode session start via the `SessionStart` hook. You can also call it manually.

Steps:

1. Reads `novaspec/.nova-manifest.json` (last-shipped hashes)
2. Walks every framework file in the installed package
3. For each file, hash-compares against the consumer's local copy
4. **Untouched locally** → overwrites with the new version
5. **Modified locally** → skips, reports
6. **New in this version** → creates
7. **Removed upstream and untouched locally** → deletes
8. **Removed upstream but modified locally** → keeps with warning
9. Migrates `config.yml` (idempotent). If a legacy config is migrated to the MCP agents schema, also configures `.mcp.json` once (see [config.yml → Migration](config-yml.md#migration-from-older-configs))
10. Refreshes the `SessionStart` hook command (in case it changed)
11. Regenerates the manifest
12. Checks `novaspec/config.yml` and lists anything wrong with it (the same list as [`config --check`](#config))

`sync --hook` is the form the `SessionStart` hook runs: the report above goes to `~/.nova-spec.log`, and the only thing printed is a JSON notice for Claude Code when the configuration has a problem. See [Auto-sync hook](../architecture/auto-sync-hook.md#config-check).

Output is sectioned: `+ new`, `↻ updated`, `⚠ NOT updated`, `− removed`, `⚠ removed upstream but kept`.

See [Architecture → Sync internals](../architecture/sync-internals.md).

## `config`

Change `novaspec/config.yml` without editing YAML by hand. Works on an existing config: the current values are the defaults.

```bash
npx nova-spec config
```

It asks what you want to change and only asks about that:

| Section | Asks for |
|---|---|
| Work tracker | `ticket_system` and the tracker's site, team or project |
| Base branch | `branch.base`: where work starts and where PRs / MRs go |
| Forge | `forge.type`, and the GitLab URL |
| `/nova-factory` | Threads at once, largest plan, fix rounds, worktree setup command, auto-merge |
| Models | A model for each factory step: `default`, `nova-plan`, `nova-build`, `nova-review`, `nova-wrap` |

Then it shows the change as a line diff, asks, saves the previous file to `~/.nova-spec-backups/`, writes the new one and adds any MCP server the new config needs to `.mcp.json`. Keys it didn't ask about keep their values; comments you added by hand are not kept, because the file is rendered again.

To only check the file, without changing anything:

```bash
npx nova-spec config --check
```

It lists what is wrong and the command that fixes each thing, and exits 1 if any of them stops a command from working. The same check runs when you open Claude Code. See [Configuration → When the file is wrong](../configuration.md#when-the-file-is-wrong).

For scripts, set keys directly:

```bash
npx nova-spec config --set branch.base=develop --set factory.auto_merge=true --yes
npx nova-spec config --set models.nova-plan=opus --set models.nova-build=sonnet --yes
```

`--set` accepts `ticket_system`, `branch.base`, `forge.type`, `factory.*`, `models.*` and the site, host, project, server and state names under `agents.*`. A value that isn't valid for its key is an error and nothing is written. Without `--yes` and without a terminal it prints the change and applies nothing.

Exits 1 if nova-spec isn't installed in the directory, `config.yml` has invalid YAML, a value is invalid, or it is run without a terminal and without `--set`.

## `migrate`

Bring an older install's `novaspec/config.yml` up to date, showing every change first.

```bash
npx nova-spec migrate --dry-run   # show what would change; write nothing
npx nova-spec migrate             # show it, ask, then apply
npx nova-spec migrate --yes       # apply without asking (scripts, CI)
```

`sync` already migrates an old config on its own. `migrate` is the same upgrade done in the open:

1. **Explains the changes** in words (`jira:` becomes `agents.nova-jira`, `forge.cli` is removed, which secrets are dropped…) and **prints a line diff** of the file. Values of secret-looking keys are printed as `••••`.
2. **Backs up the current file** to `~/.nova-spec-backups/<project>-config-<timestamp>.yml`, readable only by you. It lives outside the repo because an old config usually holds tokens. If the backup can't be written, nothing is migrated. Set `NOVA_SPEC_BACKUP_DIR` to keep the copies somewhere else.
3. **Rewrites `config.yml`** in the current schema.
4. **Adds the MCP servers** the config needs to `.mcp.json` (what [`mcp`](#mcp) does).
5. **Stops gitignoring `config.yml`** if no secret is left in it, so the team can commit it. See [Sharing an existing config](config-yml.md#sharing-an-existing-config).

Run on a config that is already current, it skips steps 1–3 and still does 4 and 5, so it is safe to run twice.

Without a terminal (a pipe, CI) and without `--yes`, it prints the changes and applies nothing. Exits 1 if `config.yml` is missing or has invalid YAML; the file is never rewritten in that case.

The backup is the only copy of the dropped tokens. Once `/mcp` works for every server, delete it.

## `board`

**Extra, optional.** Open the [board](../extras/board.md): a read-only page on `http://127.0.0.1:4177/` with the
factory's runs and the step-by-step tickets, column by column.

```bash
npx nova-spec board             # this repo
npx nova-spec board --demo      # a made-up run, no install needed
npx nova-spec board --port=5000 # another port (the next free one is used if it is busy)
```

It listens on this machine only, answers `GET` only, and makes no request of its own.

| Exit | Meaning |
|---|---|
| 0 | Stopped with Ctrl+C |
| 1 | nova-spec isn't installed here (without `--demo`), or the port couldn't be opened |
| 2 | `--port` isn't a number between 0 and 65535 |

## `trace`

Append one event to the factory's trail, `.nova-factory/trace.jsonl`, which the board
reads. [`/nova-factory`](../flow/nova-factory.md) calls it at every step; you rarely need it
by hand.

```bash
npx nova-spec trace <event> [ticket] [--step s] [--result r] [--note text] [--link url] [--title text]
```

| Event | When | Needs |
|---|---|---|
| `run` | a run starts | the run's items as arguments |
| `queued` | a thread waits for a slot | ticket, `--title` |
| `started` | a step starts | ticket, `--step` |
| `finished` | a step returns | ticket, `--step`, `--result`, `--note` |
| `parked` | the thread stops for a person | ticket, `--step`, `--note` |
| `skipped` | a ticket is left out of the run | ticket, `--note` |
| `pr` | the PR / MR is open | ticket, `--link` |
| `merged` | the merge gate merged it | ticket, `--link` |
| `left-open` | the merge gate left it open | ticket, `--note`, `--link` |
| `done` | the run ends | — |

Steps: `classify`, `setup`, `plan`, `code`, `review`, `fix`, `merge-request`, `merge`.
Results: `ok`, `needs-human` (planner, coder, merger), `pass`, `fail` (reviewer).

Ticket ids are letters, digits, `.`, `_` and `-` (no `..`); links must be `http(s)`; notes
are cut at 2000 characters. `.nova-factory/` is added to `.git/info/exclude` the first time.

| Exit | Meaning |
|---|---|
| 0 | Event written |
| 2 | Unknown event, step or result; unsafe ticket id; missing field; bad link |

## `mcp`

(Re)generate the project's `.mcp.json` from `novaspec/config.yml`.

```bash
npx nova-spec mcp
```

Adds one MCP server per active agent:

| Agent | Active when | Server added |
|---|---|---|
| `nova-jira` | `ticket_system: jira` | `atlassian` → `https://mcp.atlassian.com/v2/mcp` |
| `nova-github` | forge resolves to `github` | `github` → `https://api.githubcopilot.com/mcp/` (header reads `${GITHUB_PERSONAL_ACCESS_TOKEN}`) |
| `nova-gitlab` | forge resolves to `gitlab` | `gitlab` → `<agents.nova-gitlab.host>/api/v4/mcp` |
| `nova-tracker` | `ticket_system` is another tracker (`linear`, `trello`, …) | the tracker's own server — see `mcp list` below |

Server names come from `agents.<name>.mcp_server`. The file is merged: servers that already exist are reported as `= <name> already in .mcp.json (left untouched)`, new ones as `+ <name> added`. Run it after changing `ticket_system`, `forge.type` or the GitLab host, then `/mcp` in Claude Code to authenticate.

Exits 1 if `config.yml` is missing, has invalid YAML, or `.mcp.json` isn't valid JSON. Prints "Nothing to write" when no agent is active, or when the tracker needs a site in `agents.nova-tracker.host` and has none.

### `mcp list`

```bash
npx nova-spec mcp list
```

Prints every work tracker nova-spec can read tickets from, the agent that handles it and its MCP endpoint, with an arrow on the one your `config.yml` uses. It changes nothing. See [Work trackers](../integrations/trackers.md).

See [Integrations → MCP agents](../integrations/mcp.md).

## `forge <subcmd> [args...]`

Local forge helpers. Reads `novaspec/config.yml` → `forge:` and falls back to git-remote detection. PR/MR operations are not here — they go through the `nova-github` / `nova-gitlab` agents (MCP).

```bash
# What does the repo's remote suggest?
npx nova-spec forge detect
# → github | gitlab | bitbucket | (exit 1 if none)

# What's the right vocabulary for user-facing messages?
npx nova-spec forge term
# → PR (github) or MR (gitlab)
```

`/nova-wrap` invokes `detect` (when `forge.type: auto`) and `term`. You can use them in your own scripts too.

See [Integrations → Forge](../integrations/forge.md).

## `source <relative-path>`

Print the absolute path to a framework file inside the installed nova-spec package.

```bash
npx nova-spec source novaspec/templates/pr-body.md
# → /Users/adan/.npm/_npx/<hash>/node_modules/nova-spec/novaspec/templates/pr-body.md
```

Used by `/nova-diff` to locate the package version of a file the user has edited locally.

The subcommand **sandboxes the path inside the installed package**: any
input that resolves outside (e.g. `../../etc/passwd`) is rejected with
exit 1 and `✗ Path escapes the nova-spec package`.

| Exit | Meaning |
|---|---|
| 0 | Path resolved and printed |
| 1 | Path escapes the package OR file does not exist inside the package |
| 2 | Usage error (no `<path>` argument given) |

## Exit code summary

| Code | Where | Meaning |
|---|---|---|
| 0 | Any | Success |
| 1 | Generic | Operation failed (file missing, path escapes, invalid `config.yml` / `.mcp.json`, no forge detected, etc.) |
| 2 | Any | Usage error (bad args) |

## Implementation map

| Subcommand | File |
|---|---|
| `init` | `lib/installer.js` |
| `sync` | `lib/sync.js` |
| `config` | `lib/configure.js` (`runConfigure`, `applyChanges`) |
| `migrate` | `lib/cli.js` → `runMigrate` → `lib/migrate-config.js` (`planMigration`, `migrateConfig`) |
| `mcp` | `lib/cli.js` → `runMcp` → `lib/mcp.js` |
| `forge` | `lib/cli.js` → `runForge` → `lib/forge.js` |
| `source` | `lib/cli.js` → `runSource` |
| `board` | `extras/board/server.js` (`runBoard`, `createServer`), `state.js`, `demo.js` — an extra, outside the core |
| `trace` | `lib/cli.js` → `runTrace` → `lib/trace.js` (`appendEvent`) |
| Config schema | `lib/config.js` (`normalizeConfig`, `renderConfig`) |
| Migrations | `lib/migrate-config.js` (called from `sync` and `migrate`) |

Edit any of these in your project to change CLI behavior — but remember sync hash-compares them too: your edits survive updates.

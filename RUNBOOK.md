# nova-spec — Runbook

Quick reference for installing and managing nova-spec in a team. Built for live demo and day-to-day operation.

**Docs site**: https://adansuku.github.io/nova-spec/
**npm**: https://www.npmjs.com/package/nova-spec
**Repo**: https://github.com/Adansuku/nova-spec

---

## 1. Install (per developer, one-time)

```bash
# In the team's repo root
npx nova-spec init
```

Interactive wizard asks:

| Prompt | Recommended answer | Why |
|---|---|---|
| Scope | `This project only` | Lets the team share customizations via git |
| Runtime | `Claude Code` (or `Both`) | Symlinks `.claude/` to the framework |
| Ticket system | `jira` | Enables auto-fetch in `/nova-start` |
| Jira site + project | `your-workspace.atlassian.net` + `PROJ` | No email, no token — auth is OAuth via MCP |
| Base branch | `main` | New ticket branches cut from here |
| Forge | `Auto-detect from git remote` | Picks the `nova-github` agent for GitHub, `nova-gitlab` for GitLab |
| GitLab URL (only GitLab) | `https://gitlab.com` or your self-hosted URL | MCP server lives at `<url>/api/v4/mcp` |

The installer writes `novaspec/`, `context/` (with onboarding README scaffolding), `.claude/`, `AGENTS.md`, `.mcp.json` (MCP servers for the agents — commit it, no secrets inside), and a SessionStart hook that auto-updates the framework on every IDE start.

### After install on an EXISTING codebase

`context/` is empty after `init` (just READMEs explaining what each folder is for). To bootstrap the architectural memory from your existing code in one shot:

```text
/nova-seed
```

Scans `package.json`, linter configs, source structure, drafts `stack.md`, `conventions.md`, and `context/services/<svc>.md` per detected service. You approve each draft. 15-30 minutes total. Commit the result; teammates inherit it on `git pull`.

### Authenticate the MCP servers (per developer, one-time)

Everything external (Jira, GitHub, GitLab) runs through MCP servers declared in `.mcp.json`. No API tokens in config, no `gh` / `glab` needed. Each dev, once:

```text
# inside Claude Code
/mcp
```

…and authenticates each server listed (`atlassian`, `gitlab` → OAuth in the browser).

**GitHub only**: Claude Code has no OAuth for the GitHub MCP server, so each dev exports a personal token in their shell rc:

```bash
# ~/.zshrc or ~/.bashrc
export GITHUB_PERSONAL_ACCESS_TOKEN="<personal-token>"
```

If `.mcp.json` is missing a server (e.g. you switched `ticket_system` or forge later): `npx nova-spec mcp`.

---

## 2. The full flow (one screen)

```text
/nova-start TICKET   → classify, branch, load context (stack + conventions + services)
/nova-spec           → close decisions, write proposal.md
/nova-plan           → translate spec into tasks.md
/nova-build          → execute tasks one by one
/nova-review         → deterministic checks (lint/tests) + 4-axis LLM review
/nova-wrap           → memory update, archive spec, commit, PR/MR, move Jira → "Code Review"
/nova-rework         → apply reviewer feedback after PR is open (no new PR)
```

`quick-fix` tickets skip `/nova-spec` and `/nova-plan`.

**About Jira "Done"**: `/nova-wrap` moves the ticket to **Code Review**, not Done. When the PR merges, Jira's native GitHub / GitLab integration moves it to Done automatically. If your workspace doesn't have that integration, someone moves the ticket manually after merge.

Side commands:

| | What it does |
|---|---|
| `/nova-status [TICKET]` | Read-only: where is this ticket in the flow? |
| `/nova-sync` | Force-pull the latest framework version (auto runs on session start) |
| `/nova-diff <path>` | Show what changed upstream for a file you edited locally |
| `/nova-seed` | **One-time** bootstrap of `context/` from an existing codebase. Run right after `init` on repos with existing code. |
| `/nova-factory <TICKET> ...` | **Optional.** Run several tickets in parallel, each in its own worktree (`.nova-factory/<TICKET>/`) with four agents: plan → code → review → PR/MR. A thread in doubt is parked for a person; nothing is merged. The flow above works the same without it. |

### MCP agent commands (Jira, GitHub, GitLab)

Outside the `/nova-*` flow, the same three agents the framework uses are exposed for ad-hoc operations. Each one only calls its MCP server.

**`/nova-jira`** — same agent `/nova-start` and `/nova-wrap` use:

| | What it does |
|---|---|
| `/nova-jira show <TICKET>` | Show ticket details (formatted) |
| `/nova-jira list` | Your open tickets |
| `/nova-jira improve <TICKET>` | Detect quality gaps, ask 2-4 questions, update the ticket |
| `/nova-jira comment <TICKET>` | Add a comment |
| `/nova-jira transitions <TICKET>` | List reachable transitions (debug config) |

**`/nova-github`** — same agent `/nova-wrap` / `/nova-rework` use on GitHub:

| | What it does |
|---|---|
| `/nova-github list` / `my` / `review-requested` | List PRs |
| `/nova-github review <NUMBER>` | Review a PR, optionally post the review |
| `/nova-github checks` | CI checks on the current branch's PR |
| `/nova-github merge <NUMBER>` | Merge (squash by default) |

**`/nova-gitlab`** — same agent `/nova-wrap` / `/nova-rework` use on GitLab:

| | What it does |
|---|---|
| `/nova-gitlab list` / `my` / `assigned` | List MRs |
| `/nova-gitlab review <IID>` | Review an MR, optionally post notes |
| `/nova-gitlab pipeline` | Pipeline status for current branch |
| `/nova-gitlab approve <IID>` / `merge <IID>` | Approve or merge |
| `/nova-gitlab branch <TICKET>` | Create branch from Jira ticket (alternative to `/nova-start`) |

Every write (comment, approve, merge, edit, transition) is confirmed first.

---

## 3. First-day customizations (15 minutes)

Edit these files directly. Sync preserves them via hash-compare — never overwrites your edits.

### a. PR / MR template

```bash
$EDITOR novaspec/templates/pr-body.md
```

Add your team's checklist (QA, security review, screenshots, ticket link format).

### b. Code review structure

```bash
$EDITOR novaspec/templates/review.md
```

Adjust the axes `/nova-review` evaluates. Keep the literal line `✓ Ready for /nova-wrap` — that's the deterministic gate.

### c. Commit message format

```bash
$EDITOR novaspec/templates/commit.md
```

Default is conventional commits. Add your trailers / scope rules here.

### d. Stack & conventions (so the AI knows your project)

```bash
$EDITOR context/stack.md
$EDITOR context/conventions.md
```

Both files come pre-filled with HTML-comment guides. **Fill them properly** — the AI loads them on every ticket and matches your style automatically.

### e. Commit the customizations

```bash
git add novaspec/ context/stack.md context/conventions.md
git commit -m "chore: customize nova-spec for our team"
git push
```

Everyone else on the team gets the same flow after `git pull`.

---

## 4. Architectural memory (the long-term value)

Three directories under `context/` that survive tool changes and team turnover:

| Directory | What goes there |
|---|---|
| `context/decisions/` | One file per architectural decision. Filename = the concept. Example: `throttling-strategy.md` |
| `context/gotchas/` | One file per non-obvious trap. Example: `redis-key-collision.md` |
| `context/services/` | One file per service, ≤80 lines, describes the public interface |

Rules:
- **One fact = one file** (don't aggregate)
- **Filename is the index** (no numbering, no frontmatter)
- **Supersede explicitly**: new decision has `> Supersedes: <old>.md` and the old file goes to `decisions/archived/` via `git mv`

`/nova-wrap` prompts you to add these when relevant. You can also write them by hand any time.

---

## 5. Maintenance commands

```bash
# Force-update to the latest framework version
npx nova-spec sync

# Get the path to a file inside the installed package (used by /nova-diff)
npx nova-spec source novaspec/templates/pr-body.md

# (Re)generate .mcp.json from novaspec/config.yml (existing servers are kept)
npx nova-spec mcp

# Detect what forge the repo uses
npx nova-spec forge detect

# PR or MR? (vocabulary for the current forge)
npx nova-spec forge term
```

Jira transitions for a ticket (to debug `agents.nova-jira.transitions`): `/nova-jira transitions PROJ-42` inside Claude Code.

Auto-sync logs land at `~/.nova-spec.log` — first place to look when something seems off.

---

## 6. Updating to a new version

You don't. The `SessionStart` hook does it automatically:

```bash
# What runs on every Claude Code / OpenCode session start
npx nova-spec@latest sync --hook 2>> "$HOME/.nova-spec.log" || true
```

When you publish a new nova-spec version to npm, every dev picks it up at their next IDE start. **Their local customizations are preserved** via SHA-256 hash-compare against the manifest.

Files you've edited locally are reported as `⚠ NOT updated (you have local edits)`. Run `/nova-diff <path>` to see upstream changes and decide: keep, merge manually, or replace.

---

## 7. Troubleshooting (in order of likelihood)

### "nova-jira / nova-github / nova-gitlab needs the `<server>` MCP server"
Server missing from `.mcp.json` or not authenticated. `npx nova-spec mcp` → `/mcp` in Claude Code → authenticate. GitHub: check `GITHUB_PERSONAL_ACCESS_TOKEN` is exported in the shell that launched Claude Code. Meanwhile `/nova-start` and `/nova-rework` fall back to manual paste.

### `Jira can't find PROJ-X (or you have no access)`
Wrong key, wrong project prefix, or your Atlassian account can't see it. Verify the key opens in browser, check `novaspec/config.yml` → `agents.nova-jira.project`.

### Transition not found ("In Progress" / "Code Review")
Your workflow uses different names. `nova-jira` lists the available transitions, asks which one to use, and saves it in `agents.nova-jira.transitions`. Nothing to do up front.

### Upgrading from a token-based install
`npx nova-spec migrate --dry-run` shows what will change in `config.yml`; `npx nova-spec migrate` applies it. `npx nova-spec sync` does the same migration automatically (old `jira:` / `gitlab:` blocks and `forge.cli` → `agents:`; tokens dropped; comments in the old file are lost) and adds the MCP servers to `.mcp.json`. Either way the old file is saved to `~/.nova-spec-backups/` first. Then `/mcp`. You can remove `JIRA_API_TOKEN` / `GITLAB_TOKEN` from your shell rc.

### Slash commands don't appear in autocomplete
1. Restart Claude Code (sometimes caches the listing)
2. Check `ls -la .claude/` — `commands`, `skills`, `agents` should be symlinks pointing to `novaspec/`
3. If symlinks broken after clone: `git config core.symlinks true && git reset --hard HEAD`

### Sync says "you have local edits" but I don't remember editing
Run `/nova-diff <path>` — it shows your version vs the package version. Pick `[R] Replace` to discard your local copy and adopt upstream.

### "Proposal has open markers"
`/nova-plan` refused because `proposal.md` contains `TBD`, `TODO`, `FIXME`, `???`, or `<placeholder>`. Re-run `/nova-spec` to close them.

### Auto-sync seems not to be running
1. `cat ~/.nova-spec.log` — first place
2. `cat .claude/settings.local.json` — verify the `SessionStart` hook is there with the marker `# nova-spec auto-sync`
3. Force-run manually: `npx nova-spec@latest sync`

---

## 8. What does NOT need coordination

- Updating to a new framework version (auto-sync)
- Each dev authenticates the MCP servers with their own account (`/mcp`)
- Forge detection (per-repo, via git remote)

## What DOES need coordination

- Changing a template that affects everyone → regular team PR
- Changing `branch.types` or `branch.base` → communicate before merging
- Adding a new guardrail → could block mid-flow

---

## 9. Likely FAQ from the team

**Q: ¿Y si no quiero usar Jira?**
A: Editar `novaspec/config.yml` → `ticket_system: none`. `/nova-start <ANYTHING>` ya no valida formato y pide los detalles a mano.

**Q: ¿Y si la red de la empresa bloquea npmjs.com?**
A: El hook hace `|| true` → no bloquea el arranque del IDE. Pero no recibirás updates. Solución: pinear a una versión local (`npm i -g nova-spec` y cambiar el hook a `npx nova-spec sync` sin `@latest`).

**Q: ¿Puedo personalizar un comando, por ejemplo `/nova-wrap`?**
A: Sí. Editas `novaspec/commands/nova-wrap.md` directamente. Sync respeta tus edits via hash-compare.

**Q: ¿Se rompe algo si dos personas tocan el mismo template a la vez?**
A: Merge conflict normal en git. No hay magia adicional — los `.md` son archivos como cualquier otro.

**Q: ¿Y los datos sensibles? ¿Se envía algo a un servidor?**
A: Cero telemetría. Cero servidor. Cero daemon. Todo vive en `git`. El CLI solo habla con npmjs.com para sync. Jira / GitHub / GitLab se consultan desde Claude Code a través de los servidores MCP oficiales de **vuestras** cuentas (declarados en `.mcp.json`, sin tokens en el repo).

**Q: ¿El AI agent puede leer cualquier archivo de mi disco?**
A: No vía nova-spec. `npx nova-spec source <path>` está sandboxed al paquete instalado; un `../../../etc/passwd` es rechazado.

**Q: Si quiero salirme del framework para un ticket concreto, ¿puedo?**
A: Sí. Saltas los `/nova-*` y trabajas como antes. Los guardrails no son ejecutables, son texto que sigue el agente. El control siempre lo tienes tú.

---

## 10. The 60-second elevator pitch

> nova-spec es un framework de Spec-Driven Development que añade 9 slash commands a Claude Code. Convierte un ticket de Jira en una serie de pasos explícitos: clasificar → cerrar decisiones → plan → implementar → review → cerrar. La memoria arquitectónica (decisions, gotchas, services) vive en markdown plano dentro de git — sobrevive a cualquier cambio de herramienta y al turnover del equipo. Sin servidor, sin daemon, sin DB. Lo único que necesita es Node ≥18.

---

## Cheat sheet (print this)

```text
INSTALL              npx nova-spec init
DAILY FLOW           /nova-start → /nova-spec → /nova-plan → /nova-build → /nova-review → /nova-wrap
QUICK-FIX FLOW       /nova-start → /nova-build → /nova-review → /nova-wrap
STATUS               /nova-status
FORCE UPDATE         /nova-sync  (auto on every session start)
SEE UPSTREAM CHANGE  /nova-diff <path>
CUSTOMIZE            edit novaspec/* directly, commit, push
MEMORY               context/{decisions,gotchas,services}/
TROUBLESHOOTING      tail ~/.nova-spec.log
DOCS                 https://adansuku.github.io/nova-spec/
```

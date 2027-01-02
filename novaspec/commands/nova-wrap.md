---
description: Close the ticket — update memory, archive spec, commit and PR. Also used to commit and push each rework round.
---

This is the step that feeds architectural memory.
**Without this step, the system doesn't learn.**

## Guardrail

`checklist.md` → 0, 1, 5, 6 (nova-installed, branch-pattern, review-approved, old-decision-archived)

## Precondition

- `/nova-review` with `✓` verdict
- No pending blockers

---

## Step 0. Detect existing PR

Resolve the forge agent: `forge.type` in `novaspec/config.yml` (`auto` → `npx nova-spec forge detect`).
`github` → `nova-github` agent, `gitlab` → `nova-gitlab` agent, `none` → manual PR.

Check if a PR / MR already exists for the current branch with the agent's
**find-pr** (GitHub) / **find-mr** (GitLab) operation. MCP only — never `gh` / `glab`.

- **PR does not exist** → continue with **First wrap** (steps 1–8 below).
- **PR already exists** → jump to **Rework round** section at the bottom.

---

## First wrap

### 1. Detect architectural decision

If a real decision was made with an alternative and trade-off, invoke the `write-decision` skill.

> "Should we document this decision?
>  - Yes, create `context/decisions/<concept>.md`
>  - No, no real alternative / it's cosmetic
>  - Supersedes an existing decision → name of the old file"

If supersede: the new file includes `> Supersedes: <old>.md` and run `git mv context/decisions/<old>.md context/decisions/archived/<old>.md`. Guardrail #6 validates this invariant.

### 2. Update service

For every modified service whose public interface changed, invoke the `update-service-context` skill.

> "Did service X's public interface change?
>  - Yes, rewrite `context/services/<svc>.md` (≤80 lines, replace, don't accumulate)
>  - No, internal change without external impact"

### 3. Gotcha discovered

> "Did you discover during the build something counterintuitive that another person would rediscover?
>  - Yes → add `context/gotchas/<concept>.md` (atomic, brief)
>  - No"

Default: don't write. Most tickets don't generate a gotcha.

### 4. Commit

Use the structure of `novaspec/templates/commit.md` as a template.
If there are many changes, propose grouping into logical commits.

### 5. Create PR / MR (forge-agnostic)

Resolve the base branch the same way `/nova-start` does:
- Read `branch.base` from `novaspec/config.yml`.
- If the key is missing, try `develop`; if that doesn't exist either, ask
  the user and recommend setting `branch.base` in `novaspec/config.yml`.

Create it through the forge agent — MCP only, never `gh` / `glab`:

- GitHub → `nova-github` → **create-pr** `<title>` `<body>` `<base>`
- GitLab → `nova-gitlab` → **create-mr** `<title>` `<description>` `<base>`
- `forge.type: none` → print title and body so the user opens it by hand.

Push the branch first if it isn't on the remote. Show the user title, base and body,
get confirmation, then create it. If the MCP server isn't available, stop and tell the
user to run `npx nova-spec mcp` and `/mcp`.

For user-facing messages use the right vocabulary (PR vs MR):
```bash
TERM=$(npx nova-spec forge term)
```

**Title**: `<TICKET-ID>: <title>`

**Description**: use the structure of `novaspec/templates/pr-body.md` as a template.

### 5b. Move the ticket to Code Review

Only if `ticket_system` is not `none` and the ticket exists in the tracker: an id like
`TASK-01021530` (`TASK-` and eight or nine digits) was made by `/nova-start` or
`/nova-factory` for a task without a ticket, so there is nothing to move. The ticket agent is `nova-jira` for `jira` and
`nova-tracker` for any other tracker: ticket agent → **transition `<TICKET>` on_pr**
(target in `agents.nova-jira.transitions.on_pr` or `agents.nova-tracker.states.on_pr`).
Optionally add the PR/MR link as a comment (**comment** operation, confirm first). Don't
move it to Done: that happens on merge, through the tracker's own forge integration or
by hand.

### 6. Archive the spec

Move the spec folder now that the PR is open:

```bash
mv context/changes/active/<ticket-id>/ context/changes/archive/<ticket-id>/
```

### 7. Final summary

```
## Ticket <TICKET-ID> ready for review

- Spec archived: context/changes/archive/<ticket-id>/
- Decisions created: <list or "none">
- Gotchas added: <list or "none">
- Services updated: <list or "none">
- Commits: <count>
- PR / MR: <link>

Next: a reviewer will look at the PR. If they request changes, run /nova-rework.
```

---

## Rework round

The PR already exists. The user has run `/nova-rework` to apply fixes and
`/nova-review` to verify them. Now commit and push the round.

### R1. Check for new decisions

Quick pass only — did the rework introduce a new architectural decision
(a real alternative was considered)? If yes, invoke `write-decision` now.
Skip if nothing new.

### R2. Commit

Use `novaspec/templates/commit.md` as a guide. One commit per round keeps
history clean. Suggested subject pattern:

```text
review(<scope>): address round <N> feedback from @<reviewer>
```

Get confirmation before committing.

### R3. Push to the existing branch

```bash
git push
```

**Don't create a new PR.** The existing PR updates automatically.
The reviewer gets a notification.

### R4. Summary

```
## Round <N> pushed

- Files touched: <list>
- Commit: <hash> <subject>
- Pushed to: <branch>
- PR / MR: <link>  (waiting for re-review)
```

---

## Rules

- Don't skip the memory step on first wrap.
- If the user says "no" to everything on first wrap, warn: "we're closing without memory, are you sure?"
- Don't run commits or PR without confirmation.
- If something fails, stop and report.

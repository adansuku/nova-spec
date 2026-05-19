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

Check if a PR / MR already exists for the current branch:

```bash
# GitHub:
gh pr view --json url,number,state 2>/dev/null

# GitLab:
glab mr view --output json 2>/dev/null
```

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

**Do NOT hardcode `gh`.** Ask the CLI to build the right command for the
forge (`gh pr create ...` for GitHub, `glab mr create ...` for GitLab):

```bash
npx nova-spec forge pr-command "<TICKET-ID>: <title>" "<description>" "<base>"
```

The CLI also verifies the forge binary is installed; if it isn't, it exits
with code 127 and a clear error. Show the user the command, get confirmation,
then execute it.

For user-facing messages use the right vocabulary (PR vs MR):
```bash
TERM=$(npx nova-spec forge term)
```

**Title**: `<TICKET-ID>: <title>`

**Description**: use the structure of `novaspec/templates/pr-body.md` as a template.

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

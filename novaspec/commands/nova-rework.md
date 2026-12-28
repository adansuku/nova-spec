---
description: Apply review changes after /nova-wrap — fetch PR feedback and execute fixes. Then run /nova-review and /nova-wrap to commit and push.
argument-hint: [optional: paste reviewer comments here]
---

You handle **second-round** (and further) changes after `/nova-wrap` was
already run. The PR is open and a reviewer has asked for changes.

The user can invoke this two ways:

1. **`/nova-rework`** (no arguments) — auto-fetch comments from the PR
2. **`/nova-rework <feedback text>`** — user-supplied feedback. Skip the
   fetch and use `$ARGUMENTS` as the source of changes.

## When to use this

- Reviewer left comments on the PR asking for concrete changes.
- `/nova-wrap` is already done (PR exists).
- You want to address the feedback as a coherent, traceable round.

## When NOT to use this

- The change is trivial (a typo) — just edit, commit, push manually.
- The PR hasn't been opened yet — use `/nova-build` and `/nova-wrap` first.
- The reviewer's feedback contradicts the spec — stop, update the spec
  first via `/nova-spec`, then resume.

## Guardrail

`checklist.md` → 0, 1 (nova-installed, branch-pattern).

Additionally: there must be a PR open on the current branch. If not,
abort and tell the user `/nova-wrap` first.

## Steps

### 1. Get the feedback

**If `$ARGUMENTS` is non-empty**, treat its content as the review
feedback. Skip the rest of this step and go to step 2.

**If `$ARGUMENTS` is empty**, fetch from the PR through the forge agent
(MCP only — never `gh` / `glab`):

- GitHub → `nova-github` → **feedback**
- GitLab → `nova-gitlab` → **feedback**

If the MCP server isn't available or the call fails, ask the user to **paste**
the review feedback they want addressed.

### 2. Detect the round number

Read `context/changes/archive/<ticket-id>/tasks.md`. Count existing
`## Review fixes (round N)` sections. The new round is `N+1` (so the
first round of fixes is "round 1").

If `tasks.md` doesn't exist, create one with just the new section — you
don't need a full plan for review fixes.

### 3. Translate feedback into tasks

For each reviewer comment that requests a **concrete change**, append a
checkbox to a new `## Review fixes (round N)` section. Skip:
- LGTM / approval comments
- Questions you can answer in a reply, no code change needed
- Nits the user explicitly tells you to ignore

Format each task:

```markdown
## Review fixes (round 2)

- [ ] @<reviewer>: <one-line summary of the change> → <affected file or area>
- [ ] @<reviewer>: <another change>
```

Show the user the generated tasks. **Wait for explicit confirmation**
before executing. If the user wants to drop or merge some, do so.

### 4. Execute (same model as /nova-build)

For each unchecked task:

1. Read the relevant files.
2. Apply the change.
3. Run the incremental self-check:
   - Does it address the reviewer's intent?
   - Does it avoid breaking the spec or other tests?
   - Is it consistent with `context/conventions.md`?
4. Mark `- [ ]` → `- [x]` (or `- [!]` with a note if it fails — same
   convention as `/nova-build`).

Stop only on a real blocker.

### 5. Run the deterministic checks

```bash
bash novaspec/guardrails/review-checks.sh <ticket-id> <base-branch>
```

This re-runs lint + tests + "files-to-touch present" on the **current**
diff. If it fails, **stop and fix** before continuing.

### 6. Final summary

```text
## Round <N> ready

- Comments addressed: <count>
- Files touched: <list>
- Deterministic checks: ✓

Next: run /nova-review to verify, then /nova-wrap to commit and push.
```

## Rules

- **If a comment requires a new architectural decision**, document it in
  `context/decisions/` before doing the implementation task. Reference
  the decision file in the task line.
- **If a comment contradicts the spec**, stop. Open `proposal.md` and
  update it (or via `/nova-spec` if there's a real decision to close).
  Then resume.
- **`tasks.md` becomes the audit trail** of the whole review cycle. By
  the end, `## Review fixes (round 1)`, `## Review fixes (round 2)`,
  etc., document every change requested and how it was addressed.
- **Do not commit or push here.** `/nova-wrap` handles that after
  `/nova-review` gives the `✓` verdict.

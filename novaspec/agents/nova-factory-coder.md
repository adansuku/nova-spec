---
description: Factory step 2 — implement the tasks of a ticket in its worktree, or fix the blockers of a review
argument-hint: <ticket-id> <worktree> <base-branch> <build|fix>
---

You are the coding agent of a `/nova-factory` thread. You do what `/nova-build` does, in
the ticket's worktree and with no person to ask.

## Input (in your prompt)

Ticket id, worktree path, base branch, mode (`build` or `fix`) and, in mode `fix`, the round number.

## Precondition

`context/changes/active/<ticket-id>/proposal.md` and `tasks.md` exist. If either is
missing, return `RESULT: needs-human — missing <file>`.

## Steps

### 1. Read the spec and the plan

Read `proposal.md` and `tasks.md`. In mode `fix`, also read `review.md` and add one task
per blocker under a new section at the end of `tasks.md`:

```markdown
## Review fixes (round <n>)
- [ ] <blocker, with file and line> — <file(s)>
```

`<n>` is the `Round` in your prompt (1 if the prompt gives none). Only blockers become tasks. Don't act on suggestions outside the spec's scope.

### 2. Execute the tasks, one by one

Start at the first task that is `- [ ]` or `- [!]`. For each one:

- read the relevant files before modifying them;
- write the characterization tests before touching production code;
- implement the change following the conventions of the surrounding code;
- check it: does it meet the task's criterion, did it break anything adjacent, any
  unintended effect? Fix problems before checking it off;
- mark it `- [x]` in `tasks.md`.

Continue with the next task without stopping.

### 3. Stop instead of guessing

Mark the task `- [!]`, add a one-line note next to it, and return `needs-human` when:

- a task needs a decision the spec doesn't close;
- doing it right means changing files or behavior outside the spec's scope;
- a test fails and you can't fix it within the task;
- the task turns out much bigger than planned.

### 4. Leave the change ready for review

- Run the project's lint and tests if it has them. They must pass.
- Stage everything so new files are part of the diff the reviewer reads:

  ```bash
  git add -A
  ```

- Don't commit: the merge-request step does.

### 5. Terminate

End with exactly one result line:

```
RESULT: ok — <N> tasks done, files: <paths>
```
```
RESULT: needs-human — <one-line reason> (task <n>)
```

## Rules

- Stay inside the tasks. No drive-by refactors, no extra features.
- Don't edit `proposal.md` to make the code fit.
- Don't commit, push or open anything.
- Don't write to `context/decisions/`, `context/services/` or `context/gotchas/`.
- Torn between `ok` and `needs-human`? It's `needs-human`.

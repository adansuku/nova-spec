---
description: Run several tickets at once — one worktree per ticket, four agents per thread, a person at the end. Optional.
---

# /nova-factory

The interactive flow takes one ticket at a time, with you at every step.
`/nova-factory` takes several and runs them in parallel: each ticket gets its own
worktree and four agents — one plans, one codes, one reviews, one opens the PR / MR.

```text
/nova-factory PROJ-41 PROJ-42 PROJ-43
```

::: tip It's optional
Nothing else in nova-spec depends on the factory. If you'd rather drive each ticket
yourself, start with [`/nova-start`](nova-start.md) exactly as before — no setup, no
config, nothing to switch off. Both ways can live in the same repo, and a ticket the
factory couldn't finish continues with the normal commands.
:::

## The whole picture

<div class="diagram">

![nova-factory on top of nova-spec in five lanes: your work list, the /nova-factory command, the orchestrator with its thread pool, the nova-spec flow with one agent per step, and the fix rounds. Every thread ends ready, with its PR or MR open, or parked for a person.](/diagrams/nova-factory.svg)

</div>

<p class="diagram-note">Scroll sideways on a narrow screen, or <a href="https://adansuku.github.io/nova-spec/diagrams/nova-factory.svg" target="_blank" rel="noreferrer">open the diagram on its own</a>.</p>

Follow the green line from your work list to your review. Lanes 02, 03 and 05 are what the
factory adds. Lane 04 was already there: it is the [step-by-step flow](overview.md), and
the label under each card says which agent does that step inside a thread. A dashed red
line is a thread stopping for a person.

## What a thread is

```text
ticket ──► plan ──► code ──► review ──► merge request ──► a person reviews and merges
            │        │         │              │
            └────────┴─────────┴──────────────┴──► in doubt? the thread stops and waits for a person
```

| Step | Agent | Same job as | Leaves on disk |
|---|---|---|---|
| plan | `nova-factory-planner` | `/nova-spec` + `/nova-plan` | `proposal.md`, `tasks.md` |
| code | `nova-factory-coder` | `/nova-build` | the change, staged |
| review | `nova-review-agent` | `/nova-review` (it is the same agent) | `review.md` |
| merge request | `nova-factory-merger` | `/nova-wrap`, minus memory | commit, pushed branch, PR / MR |
| merge *(only with `auto_merge`)* | `nova-factory-gate` | — | the PR / MR, merged into `branch.base` |

Every agent starts with a clean context and only knows what the previous one wrote.
The artifacts are the ones the interactive flow uses, in the same place
(`context/changes/active/<ticket>/`), so [`/nova-status`](nova-status.md) works on a
factory ticket too.

Each thread lives in its own git worktree, `.nova-factory/<TICKET>/`, on its own branch
cut from `branch.base`. Your main checkout is never switched or modified: keep working
there while the factory runs.

## The two rules

**Doubt stops the thread.** An agent that isn't sure doesn't guess — it returns
`needs-human` and the thread is parked. That happens when the ticket leaves a decision
open, contradicts a live decision, needs an architectural one, turns out bigger than
planned, a test can't be fixed, or the review still finds blockers after the fix rounds
it is allowed (one by default).
`architecture` tickets never enter the factory. The other threads carry on.

**The factory ends at the PR / MR.** No agent deploys, releases or pushes to the base
branch, and by default no agent merges: a person reads every PR / MR and merges it.
A team can opt in to [auto-merge](#auto-merge) into its integration branch.

## When a thread is parked

Nothing is cleaned up: the worktree, the branch and the artifacts stay as they are, and
`.nova-factory/<TICKET>.parked.md` says where it stopped and why (the planner's open
questions, the failing task, the review blockers).

Two ways to continue:

- answer the doubt where it belongs (usually the ticket) and run `/nova-factory <TICKET>`
  again — it resumes from the step it stopped at;
- or open a session in `.nova-factory/<TICKET>/` and finish by hand with `/nova-status`,
  `/nova-build`, `/nova-review`, `/nova-wrap`.

## What it doesn't do

- **No memory writes.** `context/decisions/`, `context/services/` and `context/gotchas/`
  stay untouched. The merge-request agent lists what looks worth recording in the PR / MR
  body ("Memory to consider"); a person decides and writes it.
- **No merge, unless you turn on [auto-merge](#auto-merge). No deploy, ever.**
- **No Jira beyond the flow.** It assigns the ticket and moves it to `in_progress` and
  then to `on_pr`, like `/nova-start` and `/nova-wrap`. No comments, no edits.

## What launching it authorises

Running `/nova-factory` is your approval, for the listed tickets only, to create the
worktree and branch, commit, push the branch, open the PR / MR, and make those Jira
changes. That's why the agents don't ask for confirmation at each write.

## Configuration

None required. To change the defaults, run `npx nova-spec config` — it asks for the
threads, the models and the rest, and writes them for you — or add this to
`novaspec/config.yml` yourself ([reference](../reference/config-yml.md#factory)):

```yaml
factory:
  max_parallel: 3      # threads (tickets) in flight at once
  setup: "npm ci"      # run once in each new worktree
  fix_rounds: 1        # coder retries after a failed review; 0 = park at the first one
  max_tasks: 8         # a plan with more tasks than this goes to a person
  auto_merge: false    # true = merge the PR / MR into branch.base once review and checks pass

models:                # model per step — "" = the session's model
  default: ""
  nova-plan: opus      # planner
  nova-build: sonnet   # coder
  nova-review: opus    # reviewer
  nova-wrap: haiku     # merge request
```

`factory.setup` matters when the project needs installed dependencies to run its tests:
a fresh worktree has none (`node_modules/` and other gitignored files don't come along).
If your repo doesn't commit `novaspec/config.yml` yet, the factory copies it into each worktree.

The branch every thread is cut from, and every PR / MR targets, is `branch.base` — the
same key the interactive flow uses. Set it to your integration branch if you have one:

```yaml
branch:
  base: "develop"
```

## Auto-merge {#auto-merge}

Off by default. With it on, the factory doesn't stop at the open PR / MR: a fifth agent,
the **merge gate**, merges it into `branch.base`.

```yaml
branch:
  base: "develop"      # where the work lands

factory:
  auto_merge: true
```

The gate doesn't review the code again — the reviewer already did. It merges only when
all of this holds, and otherwise leaves the PR / MR open for a person and says why:

| Check | Why |
|---|---|
| The PR / MR is open, not a draft, from the ticket's branch into `branch.base` | It merges nothing else |
| Its head is the commit the factory pushed | What gets merged is exactly what was reviewed |
| The forge reports no conflicts | Agents don't rebase or resolve conflicts |
| Every check / pipeline job finished and passed | A repository with no checks passes: the review step ran the tests |
| The forge accepts the merge | Required approvals, protected branches and merge queues stay in force. The gate never approves and never uses an admin bypass |

Good to know before turning it on:

- **Nobody reads the code before it lands.** Point `branch.base` at an integration branch
  (`develop`), not at the branch you deploy from, and keep a human step between the two.
- **One merge at a time.** Threads that touched the same files can conflict once the first
  one lands; those stay open.
- **Memory is still yours.** The factory doesn't write `context/`. The final report lists
  the "Memory to consider" of each merged ticket.
- The ticket is left in `states.on_pr`; whatever moves it to Done when a PR / MR merges
  (usually the tracker's own integration with the forge) keeps doing so.
- It needs a forge: with `forge.type: none` there is nothing to merge.

## Tasks without a ticket

An item can be a description instead of a ticket id. Put it in quotes and separate the
items with `;`:

```text
/nova-factory PROJ-41; "rename the uploader's timeout option to timeout_ms"; PROJ-42
```

Each one becomes a thread like any other, with an id such as `TASK-010215302` for its
branch and folder. No tracker is read or changed for it. A description that leaves a
decision open is parked at the plan step, with the questions, exactly like a vague ticket.

## Watching it run

Every thread leaves a trail of what it did: each step started and finished, what the agent
said, where it parked, the PR / MR link. `npx nova-spec board` shows it as a board in your
browser, column by column. It's optional and read-only. It lives apart from the core, in `extras/`. See [The board](../extras/board.md).

## Which tickets to send

Good factory tickets are small and closed: the description says what to build, the
acceptance criteria say when it's done. A vague ticket isn't a problem — it just gets
parked at the plan step with the questions a person has to answer.
[`/nova-jira improve <TICKET>`](../integrations/jira.md) closes those gaps beforehand.

## Limits

- Per-step models and parallel agents rely on Claude Code subagents. On OpenCode leave
  `models:` empty.
- Parallel threads cut from the same base can conflict with each other when they merge.
  That's resolved in the PR / MR, by a person.
- The factory is as good as the tests the project has: the review runs lint and tests
  when they exist, and can't run what isn't there.

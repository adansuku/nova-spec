---
title: The board
---

# The board

**An extra, not part of the core.** It lives in `extras/board/`: the flow and the factory never load it, and nothing runs until you start it. A read-only board in your browser that shows where every ticket is: which
are queued, which an agent is working on, which need a person, which have a PR / MR open.
Click a card to see its trail — every step it went through and what each agent said — and
the files it produced.

```bash
npx nova-spec board          # this repo's factory runs and step-by-step tickets
npx nova-spec board --demo   # a made-up run, to see what it looks like
```

It opens on `http://127.0.0.1:4177/` (the next free port if that one is busy; choose
another with `--port=N`) and refreshes every two seconds. Ctrl+C stops it.

![The board in demo mode: columns from Queued to Merged, with parked tickets under Needs attention](/board.png)

## Columns

| Column | A card is here when… |
|---|---|
| Queued | the factory accepted it and it is waiting for a thread |
| Spec & plan | the planner is writing the proposal and the tasks |
| Code | the coder is on the tasks, or fixing what the review found (`fix round n`) |
| Review | the reviewer is checking the change |
| Opening PR / MR | the PR / MR is being opened (or, with `auto_merge`, merged) |
| Needs attention | a person has to act: parked with questions, left out, or a PR the merge gate refused to merge |
| PR / MR open | the work is done and waiting for review |
| Merged | the merge gate merged it (`factory.auto_merge: true` only) |

Cards carry a `factory` or `step-by-step` tag. Cards that move flash for a moment so you
notice them.

## Where the data comes from

- **Factory runs.** [`/nova-factory`](../flow/nova-factory.md) appends one line per event to
  `.nova-factory/trace.jsonl` in the main checkout: the run starting, each ticket queued,
  each step started and finished (with the agent's one-line summary), parked, PR / MR
  opened, merged or left open, and the run ending. The dropdown at the top switches
  between runs.
- **Step-by-step tickets.** Tickets you are taking through `/nova-start` by hand show up
  too: the board reads `context/changes/active/*` and places them the way
  [`/nova-status`](../flow/nova-status.md) does — proposal only → Spec & plan, open tasks → Code,
  all tasks done → Review, review passed → Opening PR / MR, a blocked task `[!]` → Needs
  attention.
- **Threads with no trail.** A factory run from before the trail existed still shows up:
  each worktree in `.nova-factory/` is placed from its artifacts, and each `.parked.md`
  goes to Needs attention with its reason.

Nothing is stored anywhere else. `.nova-factory/` is kept out of git (it is added to
`.git/info/exclude`), so the trail stays on your machine. Delete the file to start over.

## What it doesn't do

- **It doesn't change anything.** It only answers `GET` requests; moving a card does not
  exist. To act, you use the commands: answer a parked thread and relaunch
  `/nova-factory`, or review the PR / MR.
- **It doesn't talk to anything.** It makes no request of its own — no tracker, no forge,
  no internet. It reads the files above and serves them to your browser.
- **It is not shared.** It listens on `127.0.0.1` only and refuses requests addressed to
  any other host name, so nobody else on the network can open it. It serves only the
  ticket files it lists (proposal, tasks, review, the parked note), never an arbitrary path.

## The trail by hand

The factory writes the trail with `npx nova-spec trace`; you can call it too, for
example from your own scripts:

```bash
npx nova-spec trace run PROJ-41 "a task with no ticket"
npx nova-spec trace queued PROJ-41 --title "Fix the login redirect"
npx nova-spec trace started PROJ-41 --step plan
npx nova-spec trace finished PROJ-41 --step plan --result ok --note "3 tasks"
npx nova-spec trace pr PROJ-41 --link https://example.com/pr/7
npx nova-spec trace done
```

See the [CLI reference](../reference/cli.md#trace) for every event, step and result.

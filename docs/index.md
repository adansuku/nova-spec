---
layout: home

hero:
  name: nova-spec
  text: Spec-Driven Development for Claude Code
  tagline: From a ticket to a merged PR in explicit steps, with architectural memory that doesn't decay.
  actions:
    - theme: brand
      text: Get started
      link: /getting-started
    - theme: alt
      text: View on GitHub
      link: https://github.com/Adansuku/nova-spec

features:
  - title: Disciplined ticket → PR flow
    details: Six /nova-* steps, from /nova-start to /nova-wrap, enforce sequence, file structure, and naming. Skip a step and the next one stops you.
  - title: Atomic markdown memory
    details: Decisions, gotchas, and services in one-fact-per-file markdown. No DSL, no daemon, no database.
  - title: Any tracker, any forge, all through MCP
    details: Tickets from Jira, Linear, Trello, GitHub or GitLab issues and more; pull requests on GitHub or GitLab. Every integration is an MCP agent, so there are no API tokens in config. Or start from a sentence, with no ticket at all.
  - title: A factory when you want one
    details: /nova-factory runs the same flow on several tickets at once — one worktree per ticket, one agent per step — and stops at the PR / MR. Optional; nothing else depends on it.
  - title: One config for the whole team
    details: novaspec/config.yml holds no secrets, so it is committed and shared. Coming from an older install? npx nova-spec migrate shows every change before it makes it.
  - title: Auto-sync that doesn't clobber
    details: Hash-compares every framework file on every Claude Code session start. Your local edits are always preserved.
---

<style>
.tldr {
  margin-top: 4rem;
  padding-top: 2rem;
  border-top: 1px solid var(--vp-c-divider);
}
</style>

<div class="tldr">

## At a glance

```
/nova-start  →  /nova-spec  →  /nova-plan  →  /nova-build  →  /nova-review  →  /nova-wrap
```

<div class="diagram">

![The nova-spec flow in three lanes: a ticket or a task goes through /nova-start, /nova-spec, /nova-plan, /nova-build, /nova-review and /nova-wrap; the wrap opens the PR or MR and updates the memory the next ticket starts from; /nova-rework applies the reviewer's changes.](/diagrams/nova-spec-flow.svg)

</div>

Each command has a guardrail. Each guardrail is deterministic (bash + file existence, never LLM judgment). Skip a step and the next one stops you. Edit any framework file in place — sync hash-compares and never overwrites your changes.

## Where to go next

* **First time?** → [Getting started](/getting-started)
* **Want to know what each command does?** → [Flow overview](/flow/overview)
* **Want several tickets at once?** → [/nova-factory](/flow/nova-factory)
* **Want to customize the PR template, review checklist, or commit format?** → [Customization overview](/customization/overview)
* **Want to look up a config key or CLI subcommand?** → [Reference](/reference/config-yml)
* **Hit an error?** → [Troubleshooting](/troubleshooting)

## Principles

| | |
|---|---|
| **Form, not substance** | Guardrails check sequence and file shape, not quality. Quality is your job. |
| **Plain markdown** | No DSLs, no schema, no build step. If you can `grep` it, it's source. |
| **No hidden state** | Everything in git. No daemon, no database, no cloud component. |
| **Atomic memory** | One fact = one file. Filename is the index. Supersede explicitly. |
| **You can always escape** | Skip a step, edit a command, bypass the framework — it never blocks shipping. |

The full philosophy lives in [`PHILOSOPHY.md`](https://github.com/Adansuku/nova-spec/blob/main/PHILOSOPHY.md) of the repo and is the antibody to scope creep.

</div>

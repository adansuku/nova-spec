# Extras

Optional tools that add to nova-spec without being part of it. The flow
(`/nova-start` … `/nova-wrap`) and the factory never load anything from this folder,
and `sync` never copies it into a project. You start an extra yourself, when you want it.

| Extra | Start it with | What it is |
|---|---|---|
| [board](board/) | `npx nova-spec board` (`--demo` to try it) | A read-only board in your browser: every ticket in its column and, on click, its trail step by step |

Rules for anything added here:

- **Opt-in.** Nothing runs unless the person starts it.
- **Core stays unaware.** `lib/` may only load an extra from the CLI command that starts it.
- **Read, don't act.** An extra can show what the flow produced; changing things is the
  commands' job.
- **Nothing outside.** Integrations go through MCP in the core; an extra makes no request
  of its own.

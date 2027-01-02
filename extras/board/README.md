# nova-spec board

A read-only board for the factory's threads and the step-by-step tickets, served on
`127.0.0.1` only.

```bash
npx nova-spec board            # this repo
npx nova-spec board --demo     # a made-up run
```

| File | What it does |
|---|---|
| `server.js` | The local HTTP server and the page (one self-contained HTML, no CDN) |
| `state.js` | Trail + artifacts → columns and cards |
| `demo.js` | The made-up run for `--demo` |

It reads what the core writes: `.nova-factory/trace.jsonl` (written by
`npx nova-spec trace`, see `lib/trace.js`), the threads' worktrees and parked notes, and
`context/changes/active/`. Full guide: https://adansuku.github.io/nova-spec/extras/board

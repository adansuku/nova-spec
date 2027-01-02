---
description: Start the nova-spec flow from a ticket, or from a description when there is no ticket
argument-hint: <TICKET-ID> | "<what to do>"
---

You are the initial orchestrator of the nova-spec flow.

The user has passed: **$ARGUMENTS** — a ticket id, or a description of a task that has no ticket.

Your job is to set the stage before any spec or code is written.
Don't implement anything. Don't propose a spec. Just orchestrate.

## Guardrail

`checklist.md` → 0 (nova-installed)

## Steps

### 1. Get the ticket

#### If there is no ticket

`$ARGUMENTS` is a **task without a ticket** when it is a description and not an id: it
is quoted, or it has spaces. This works with every `ticket_system`; no tracker is read
or changed for this task.

- The description is the ticket. Title: its first sentence, shortened to one line. Don't
  make up acceptance criteria: `/nova-spec` closes them with the user.
- If it is too short to act on (a couple of words), ask for one more sentence. Nothing else.
- Give it an id: run `date +TASK-%m%d%H%M` and use the output (e.g. `TASK-01021530`) as
  `<TICKET>` everywhere — branch, folder, commit.
- Skip step 2b.

Otherwise `$ARGUMENTS` is a ticket id. Read `novaspec/config.yml` → `ticket_system`. It's one of:
- `jira` — fetch the ticket via the `nova-jira` agent (Atlassian MCP)
- `linear`, `trello`, `github`, `gitlab`, `asana`, `clickup`, `monday`, `azure-devops`,
  `youtrack` — fetch it via the `nova-tracker` agent (that tool's MCP server)
- `none` (or missing key) — no tracker; user pastes content

The agent that applies is **the ticket agent** in the rest of this command.

#### If `ticket_system: jira`

Validate `$ARGUMENTS` matches `[A-Z][A-Z0-9]+-[0-9]+` (e.g. `PROJ-123`).
If not, refuse and ask for a properly-formatted ticket key.

Invoke the `nova-jira` skill → operation **get `<TICKET>`**. It only uses the MCP server
named in `agents.nova-jira.mcp_server`. Outcomes:

- **Not found / no access** — tell the user:
  > "Jira can't find `<TICKET>` (or you have no access). Check the key and `agents.nova-jira.project` in `novaspec/config.yml`."
  Stop.
- **MCP server unavailable or not authenticated** — tell the user to run
  `npx nova-spec mcp` and `/mcp`, then fall back to manual paste:
  > "Couldn't reach Jira through MCP. Paste the ticket title, description, AC, and relevant comments and I'll continue."

#### If `ticket_system` is another tracker

`$ARGUMENTS` is whatever identifies the ticket there: an id, a number or a URL. Don't
check its format.

Invoke the `nova-tracker` skill → operation **get `<TICKET>`**. It only uses the MCP server
named in `agents.nova-tracker.mcp_server`. It returns a `key` that is safe in a branch and
a folder name: **use that key as `<TICKET>` from here on**. Outcomes:

- **Not found / no access** — tell the user the tracker can't find it and stop.
- **MCP server unavailable or not authenticated** — tell the user to run
  `npx nova-spec mcp` and `/mcp`, then fall back to manual paste, as with Jira.

#### If `ticket_system: none` (or missing)

Skip the ticket-key format check — `$ARGUMENTS` is a free-form identifier.

Ask the user to paste:
- title
- description
- acceptance criteria
- relevant comments

Don't make up ticket content.

### 2. Classify the ticket

- **quick-fix**: minor bug, typo, config. < 2h. No formal spec required.
- **feature**: scoped functionality, module refactor. 2h-3d. Full flow.
- **architecture**: migration, rewrite, far-reaching decision. > 3d. Requires documented decision.

If you're torn between two, pick the more conservative one.
State your classification with brief reasoning.

### 2b. Assign and start the ticket in the tracker

Only if there is a ticket agent (`ticket_system` is not `none`) and the ticket came from
the tracker (not a task without a ticket):

Through the ticket agent (MCP only):

- If the ticket is unassigned → operation **assign `<TICKET>` me**.
- If it isn't already in progress → operation **transition `<TICKET>` in_progress**.
  The target comes from `agents.nova-jira.transitions.in_progress` (name or id) or from
  `agents.nova-tracker.states.in_progress` (name). If it doesn't match anything the
  ticket can move to, the agent asks and persists the answer.

Skip silently if the ticket is already assigned and already in progress.

### 3. Identify affected services

Infer which services the ticket touches (`context/services/<name>.md`).
If unclear, ask with concrete options.

### 4. Create the git branch

Read `novaspec/config.yml`:
- `branch.pattern` for the branch name (default `{type}/{ticket}-{slug}`).
- `branch.base` for the flow's base branch. Resolution:
  - If the key **exists**: use that value. If the branch doesn't exist
    in git, let `git checkout` fail with its native error.
  - If the key **is missing** (old install): try `develop`.
    - If `develop` exists: use it, but warn the user:
      "Using `develop` as fallback. Add `branch.base` to
      `novaspec/config.yml` to make it explicit."
    - If `develop` doesn't exist: list local branches (`git branch`),
      ask the user which to use, and recommend writing it into
      `novaspec/config.yml`. Don't proceed without an answer.

Default per type: `feature/<TICKET>-<slug>`, `fix/<TICKET>-<slug>`,
`arch/<TICKET>-<slug>`.

Before creating:
- verify a clean working tree
- run `git checkout <base>` and `git pull` on the resolved base branch
- if the ticket branch already exists, ask: continue or abort

### 5. Load context

Invoke the agent `novaspec/agents/context-loader.md` passing the services
identified in step 3 as arguments (space-separated).
Show the summary returned by the agent.

### 6. Summary and next step

Present the summary using the structure of `novaspec/templates/ticket-summary.md`
as a template.

Next step:
- quick-fix → `/nova-build`
- feature → `/nova-spec`
- architecture → `/nova-spec` (note: will require documented decision in /nova-wrap)

## Rules

- Don't write code here.
- Don't make up context. If info is missing, ask.
- If the working tree is dirty, stop.

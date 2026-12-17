# Agent capability roadmap

Ideas taken from how well-known developers run their own agent harnesses
(research of 2026-12-15), filtered by the owner's decisions. Keep token cost in
mind throughout: the people these ideas come from have far more usage than one
subscription, so every feature here should cost nothing until it is used, and
should be bounded when it is.

## How each item starts

Nothing here is implemented in one shot. Each planned item gets its own chat
that starts in Plan mode and scopes the feature with the owner before any code:
how the owner actually wants to use it, the options, what it costs in usage, and
a recommendation. Implementation starts only after the owner approves that plan.
The brief under each item is the starting point for that scoping conversation,
not a specification.

## Decided

| #   | Item                                          | Status  | Depends on                   |
| --- | --------------------------------------------- | ------- | ---------------------------- |
| 1   | Transcript mining report                      | Done    | none                         |
| 2   | Skill-writer skill                            | Done    | none                         |
| 3   | Gardening skills (docs, code, Memory Web)     | Done    | 6 supports schedules         |
| 4   | `consult` tool: ask the other provider        | Done    | 1 helps tune it              |
| 5   | Project invariant checks with fix-it messages | Done    | 1 helps find them            |
| 6   | Heartbeat and recurring schedules             | Done    | none                         |
| 7   | Fixed context cost audit                      | Done    | none                         |
| 8   | Land-conflict helper                          | Explore | 1 can count conflicts first  |

Skipped, with reasons: phone access (Tailscale already covers it); digest
instead of pings (pings preferred); reliability-flag "ratchet" button (flag is
unused; item 5 covers the useful part); recorded video proof; Ralph and
autoresearch loops (Goal mode already covers this); read-only tests,
test-change disclosure and Goal acceptance checks (not needed); per-worktree app
plus observability stack (tabs and acceptance scripts cover it);
lethal-trifecta and credential scoping (not needed now).

## Completed

### 1. Transcript mining report

**Failure reports** in the sidebar (see docs/OPERATIONS.md). The host mines
history with no model calls for denials, failed and repeated commands, failed
lands, stops, likely corrections, failed or interrupted turns and Goals paused
more than once, then one pass on the Auto-review agent (at most about 90k
tokens, shown first) groups them into causes with a proposed fix. The first
report covers all history, later ones what came after the last; due every 30
days, run manually or through Automations. A host pass over all history on 2026-12-16
found about 2,800 moments in about 760 signatures. Messages Harness sends on
the owner's behalf (Goal resumes, usage continuations) are not counted as
corrections. After the first report, failed command batches are named after
the step that decided their exit code rather than their first word, and
examples carry line breaks and the end of the output. On the same history
that leaves about 2,200 command moments in 566 signatures, down from 2,300
in 762; 233 moments that had been labelled `get-content` now go to the step
that failed, or drop out because the batch ended in a search with no match.
`run_command` now tells agents to leave the timeout unset for tests and
builds. Harness's `npm test` takes four to eight minutes, and agents that set
240 or 300 seconds timed out 26 times.

### 2. Skill-writer skill

Paste [skill-writer](../skills/skill-writer/skill-text.txt) into the Skills
modal as `skill-writer`. Use `/skill-writer` to create or revise a Harness
skill. It asks up to three questions only when needed and tests the draft
with one simulated subagent scenario by default. It reviews locally when
subagents are unavailable and revises failures without an automatic retest.

### 3. Gardening skills

Paste each linked text into the Skills modal under its command name without
the slash. Run a command alone or add a focus, such as `/garden-docs setup`.

- [/garden-docs](../skills/garden-docs/skill-text.txt) checks the active
  project's documentation against code and history, correcting up to 6 claims.
- [/garden-code](../skills/garden-code/skill-text.txt) makes one verified,
  behavior-preserving cleanup in the active project across at most 5 files,
  including tests. It targets unused code, equivalent helpers and violations
  of written project rules.
- [/garden-memory](../skills/garden-memory/skill-text.txt) repairs broken links,
  orphan notes and outdated entries across the shared Memory Web using only
  its tools. Up to 5 notes may change, counting both sides of a supersession.

Each run considers at most 20 candidates without delegation, reports checks
and deferred leads, and can finish without edits. Automations offers all three as opt-in templates.

### 4. `consult` tool: ask the other provider

Implemented. Enable second opinions in Agent rules (off by default). Claude
and Codex can ask each other once per turn on request or after reporting
two different failed approaches. There is no daily cap. The other provider
uses its Independent plan review model with subscription usage only.
The consultant receives task context, selected files and an optional tracked
diff. It can make up to 16 read-only repository calls. Expand the chat card
for the question and answer. Failure reports group consultations by outcome
and reason. A successful consultation alone is no indication of failure.

### 5. Project invariant checks with fix-it messages

Run `npm run check:invariants` or `npm test`. The same local check runs
before landing when the project's **Check before landing** setting is
`node scripts/check-invariants.mjs`. It checks background Node launches
for `windowsHide: true`, PID lookups for runner objects and `killIfMatched`
calls for bare PIDs or incomplete records. Failures identify the call,
explain the risk and suggest a fix. A one-call exemption requires a reason.
See [Project invariant checks](INVARIANTS.md) for coverage and examples.

### 6. Heartbeat and recurring schedules

**Automations** in the sidebar manages global and per-project instructions,
recurring schedules and reminders. The host checks conditions every five
minutes by default. Unchanged inputs and reminders use no inference. Optional
daily review runs only after new activity. Each agent assignment opens a fresh
Codex or Claude chat. The default limits are three automatic starts per rolling
day and ten per rolling week. Jobs are opt-in, including gardening and the
30-day failure report. Existing pings signal results and problems.

See [Automations](OPERATIONS.md#automations) for permissions, recovery,
usage and examples. Timers and watches still belong to individual requests.

### 7. Fixed context cost audit

Measured on 2026-12-16 without model calls, from 101 Harness Claude
transcripts (30 days), the 27 Harness Codex rollouts on disk and the
instruction text in code. About 2.7 characters make a Claude token and 4.7 a
Codex token. Median first request of a new chat:

| Provider | Default | Plan | Goal (incl. objective) | Ask |
| -------- | ------- | ---- | ---------------------- | --- |
| Claude   | 29,457 (17,275 cached) | 30,653 | 44,587 | 21,816 (one chat) |
| Codex    | 24,297 (none cached)   | 32,615 | 31,600 | none in sample |

No Automations chat had run yet; they leave out several instruction blocks
and the browser. Every later request rereads the whole prefix from cache,
so each fixed token is paid again on each of a chat's 40 to 80 requests.
Codex sends Harness tool descriptions once per thread (again after
compaction), inside its `exec` tool. Claude loads a few Harness tools up
front and finds the rest with ToolSearch. That search is not free: 160 of
211 searches were round trips that reread a median 94K tokens, 71 of them for
land_changes. Before the cuts, Harness's share was about 5.4K Claude tokens
of instructions plus 2.1K of always-loaded tools, and about 2.8K Codex tokens
of instructions plus 5.1K of tool descriptions. The rest is the providers'
own prompt, tools, skill and agent listings.

Shipped:

- Harness instructions shrank from 13,134 to 8,340 characters (about 1.8K
  Claude or 1.0K Codex tokens per chat). Watch, question, computer-control,
  mode-suggestion, command and file-link guidance keep their rules; call
  details moved into the tool descriptions, which load when used.
- Claude: land_changes loads up front in worktree chats; Goal tools load up
  front only in Goal mode; move_chat waits for ToolSearch.
- Codex: twelve rarely used Harness tools sit in a deferred `harness`
  namespace (Codex requires one for deferred tools), and image generation and
  plugin-install suggestions are off. Harness declarations in `exec` fell
  from 24.0K to 9.9K characters. A probe turn found and called a deferred
  tool.

Kept by the owner's choice: Claude Code's bundled-skill listing (about 2.5K tokens). Not done: giving
Automations chats a smaller tool set. After the Codex deferral it would save
only a few names, and a changed set replaces a Codex thread when a scheduled
chat resumes. The delegation cost rule, called once in two months, was removed
on 2026-12-17.

## Explore

### 8. Land-conflict helper

Gas Town's "Refinery" agent resolves merge conflicts between workers. When
land_changes reports conflicts between chats, offer a bounded agent pass that
resolves them with both chats' intent. Costs nothing unless a conflict happens;
check how often conflicts actually occur first (item 1 can count them).

## Sources

- Hamel Husain, error analysis: https://hamel.dev/notes/llm/ai-product-engineering/evals-error-analysis.html
- Jesse Vincent, Superpowers: https://blog.fsck.com/2025/10/09/superpowers/
- Armin Ronacher, Pi: https://lucumr.pocoo.org/2026/1/31/pi/
- OpenAI, Harness engineering: https://openai.com/index/harness-engineering/
- Amp, Oracle: https://ampcode.com/news/oracle
- OpenClaw heartbeat and cron: https://cussid-huaz.github.io/agent-brain/concepts/ai/heartbeat-and-cron/
- Cloudflare, Code Mode: https://blog.cloudflare.com/code-mode/
- Mario Zechner, Pi coding agent: https://www.mariozechner.at/posts/2025-11-30-pi-coding-agent/
- Peter Steinberger, Just Talk To It: https://steipete.me/posts/just-talk-to-it
- Maggie Appleton on Gas Town: https://maggieappleton.com/gastown

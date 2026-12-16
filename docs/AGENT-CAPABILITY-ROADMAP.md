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
| 1   | Transcript mining report                      | Planned | none                         |
| 2   | Skill-writer skill                            | Planned | none                         |
| 3   | Gardening skills (docs, code, Memory Web)     | Planned | 2 helps; 6 runs them unasked |
| 4   | `consult` tool: ask the other provider        | Planned | 1 helps tune it              |
| 5   | Project invariant checks with fix-it messages | Planned | 1 helps find them            |
| 6   | Heartbeat and recurring schedules             | Planned | none                         |
| 7   | Fixed context cost audit                      | Explore | none                         |
| 8   | Land-conflict helper                          | Explore | 1 can count conflicts first  |

Skipped, with reasons: phone access (Tailscale already covers it); digest
instead of pings (pings preferred); reliability-flag "ratchet" button (flag is
unused; item 5 covers the useful part); recorded video proof; Ralph and
autoresearch loops (Goal mode already covers this); read-only tests,
test-change disclosure and Goal acceptance checks (not needed); per-worktree app
plus observability stack (tabs and acceptance scripts cover it);
lethal-trifecta and credential scoping (not needed now).

## Planned

### 1. Transcript mining report

Why: agents rarely make visible mistakes, so failures that matter are hidden in
history: denied commands, retried tools, user corrections, stops, failed checks,
reopened Goals. Hamel Husain's error analysis method: read traces, write open
notes, cluster them into a failure taxonomy, then fix the biggest groups.

Brief:

> Scope an on-demand transcript mining report for Harness. Read
> docs/AGENT-CAPABILITY-ROADMAP.md ("How each item starts" and item 1) first;
> plan with the owner before implementing. Starting idea: the host (no model
> calls) pulls candidate failure moments from the history database: permission
> denials, failed or repeated tool calls, failed checks and land_changes runs,
> user messages that correct or stop the agent, interrupted runs, Goals resumed
> more than once, reusing the event_kinds index and src/core/reliability.mjs
> evidence where possible. Then one bounded agent pass (a cheap worker, using
> the existing delegation worker settings) groups the excerpts into a failure
> taxonomy with counts, example links (harness://conversation/...) and a
> proposed fix for each group. The report changes nothing automatically, and its
> token budget is shown before the model pass runs. Settle with the owner: what
> counts as a failure, how often to run it, where the report lives, and the
> budget.

### 2. Skill-writer skill

Why: Jesse Vincent's Superpowers ships a skill for writing skills and tests new
skills on subagents with realistic pressure (deadlines, sunk cost) instead of
quiz questions, tightening wording after each failure. Armin Ronacher has his
agent write, and later delete, its own skills.

Brief:

> Scope a Harness skill named skill-writer. Read
> docs/AGENT-CAPABILITY-ROADMAP.md ("How each item starts" and item 2) and
> skills/README.md first; plan with the owner before writing it. Starting idea:
> it interviews the user briefly about the task the new skill covers, drafts
> skill-text.txt (under 8,000 characters) and supporting files in
> skills/<name>/, then tests the draft by giving a subagent a realistic scenario
> that tempts it to skip the skill's rules and revises the wording where it
> failed, at most three rounds to bound cost. It ends by telling the user to
> paste skill-text.txt into the Skills modal. Settle with the owner: which
> skills they expect to write with it, whether the subagent test is worth its
> usage, and how much the interview should ask.

### 3. Gardening skills

Why: OpenAI's Codex team runs scheduled agents that find docs that no longer
match the code and open fix-ups, and agents that check code against written
"golden principles" and open small refactors. That replaced a weekly manual
clean-up. The owner forgets to do this work, so these should be easy to start
by hand and run on a schedule once item 6 exists.

Brief:

> Scope gardening skills for Harness. Read docs/AGENT-CAPABILITY-ROADMAP.md
> ("How each item starts" and item 3) first; plan with the owner before writing
> them, and use the skill-writer skill if it exists. Starting idea: three
> skills. garden-docs compares README.md and docs/*.md (especially
> OPERATIONS.md, BACKLOG.md and PLAN.md) with the code and git history and fixes
> stale, duplicated or contradicted claims. garden-code looks for duplicated
> helpers, dead code and drift from the project's conventions, one small
> reviewable change per run. garden-memory fixes Memory Web maintenance issues
> (broken links, orphan notes, superseded notes still marked active) through the
> Memory Web tools only. Each caps its scope per run, lands through the normal
> path, and reports what it left for next time. Settle with the owner: which
> projects they apply to, what the code conventions are, and how big one run
> may be.

### 4. `consult` tool: ask the other provider

Why: Amp gives its main agent a read-only "oracle" on a different model to
consult when stuck; a different model fills its context differently. Harness
already runs Codex and Claude and already has reviewer settings and a
cost-measured delegation design (src/core/delegation.mjs, delegator.mjs,
rules.mjs). The owner's concern: make sure agents use it properly.

Brief:

> Scope a Harness host tool, consult, that lets an agent ask a read-only
> question of the other subscription provider (Claude asks Codex and vice
> versa). Read docs/AGENT-CAPABILITY-ROADMAP.md ("How each item starts" and
> item 4) first; plan with the owner before implementing. Starting idea: reuse
> the reviewer provider/model settings and the delegation patterns in
> src/core/delegator.mjs; the consultant gets the question, the files or diff
> the agent names and a short task summary, and cannot edit. Proper use should
> be enforced rather than hoped for: an Agent rules toggle (off by default),
> per-turn and per-day caps the host enforces, a tool description that names
> when to use it (stuck after two failed approaches, before a hard-to-reverse
> architecture choice, before claiming a large change is complete) and when not
> to, and a recorded event per call so the transcript mining report can measure
> it. Subscription only; stop on usage limits. Settle with the owner: the
> situations they want it used in, the caps, and how they want to see that it
> was used.

### 5. Project invariant checks with fix-it messages

Why: OpenAI's team turns repeated mistakes into custom lints whose error
messages tell the agent how to fix the problem. Harness has no linter beyond
Prettier, and several Memory Web lessons are exactly this kind of rule, for
example every child process launch needs windowsHide: true (visible console
popups), and processIdentity takes a pid, not a runner object.

Brief:

> Scope a project invariant check script for Harness. Read
> docs/AGENT-CAPABILITY-ROADMAP.md ("How each item starts" and item 5) first;
> plan with the owner before implementing. Starting idea: a script wired into
> npm test so land_changes runs it. Candidate rules come from fix commits in git
> history and from Memory Web lessons and gotchas for the agentic-harness
> project (start with windowsHide on every spawn/execFile/fork call). Only rules
> a simple static check can verify with few false positives. Each failure
> message says what is wrong, why it matters in one line, and exactly how to fix
> it, since an agent will read it; an inline exemption comment with a reason is
> allowed. Present the candidate rule list to the owner before writing any.

### 6. Heartbeat and recurring schedules

Why: OpenClaw's heartbeat.md is a standing-orders file ("check X", "remind me
about Y on Fridays"). A timer hands it to an agent every 30 minutes; the agent
decides whether anything needs doing and stays quiet when nothing does. It makes
the agent act without being asked. Separately, cron-style schedules run named
jobs at set times. Harness has only one-shot timers (`pause_until`) and watches.
This item also lets the gardening skills (item 3) run without the owner
remembering them.

Brief:

> Scope a heartbeat and recurring schedules for Harness. Read
> docs/AGENT-CAPABILITY-ROADMAP.md ("How each item starts" and item 6) and the
> Memory Web notes on host watches, pause_until and Claude's one-hour prompt
> cache first; plan with the owner before implementing. Questions to settle:
> what the owner wants in their standing orders (per project or global), how
> often a heartbeat should tick and what each tick may cost, whether a tick
> starts a fresh chat or resumes one, what the host can check without any model
> call so a model wakes only when something changed, how results reach the owner
> (existing pings are preferred over digests), and how cron-style jobs such as
> gardening are defined and shown. Estimate weekly usage for the owner's likely
> setup before recommending a design.

## Explore

### 7. Fixed context cost audit

Every turn pays for the system prompt, Harness instructions and every tool
schema before any work starts. Harness's own tools are tool schemas, the MCP
style: Claude gets them from an in-process SDK MCP server
(src/providers/claude.mjs), Codex as app-server dynamic tools
(src/providers/codex.mjs), and Cursor through the history-mcp.mjs server and
the host bridge. Agents use CLIs for everything else (git, gh, npm) through
their shell. Claude Code defers most MCP tool schemas until searched; whether
Codex dynamic tools are always sent has not been measured. Cloudflare's Code
Mode and the "CLI over MCP" camp (Mario Zechner, Peter Steinberger) exist to
shrink this fixed cost. Measure it per provider and mode, list the largest
contributors (the appended Harness instructions are likely one), and propose
cuts or deferred loading. Research only; decide after the numbers.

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

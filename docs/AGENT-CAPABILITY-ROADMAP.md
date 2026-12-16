# Agent capability roadmap

Ideas taken from how well-known developers run their own agent harnesses
(research of 2026-12-15), filtered by the owner's decisions. Each "Do" item has a
brief that can be pasted into a new Harness chat. Keep token cost in mind
throughout: the people these ideas come from have far more usage than one
subscription, so every feature here should cost nothing until it is used, and
should be bounded when it is.

## Decided

| #   | Item                                          | Status  | Depends on                 |
| --- | --------------------------------------------- | ------- | -------------------------- |
| 1   | Transcript mining report                      | Do      | none                       |
| 2   | Skill-writer skill                            | Do      | none                       |
| 3   | Gardening skills (docs, code, Memory Web)     | Do      | 2 helps                    |
| 4   | `consult` tool: ask the other provider        | Do      | 1 helps tune it            |
| 5   | Project invariant checks with fix-it messages | Do      | 1 helps find them          |
| 6   | Recurring schedules                           | Explore | needed to run 3 unattended |
| 7   | Fixed context cost audit                      | Explore | none                       |
| 8   | Test-change disclosure                        | Explore | none                       |
| 9   | Goal acceptance checks (feature list)         | Explore | none                       |
| 10  | Land-conflict helper                          | Explore | none                       |

Skipped, with reasons: phone access (Tailscale already covers it); digest
instead of pings (pings preferred); reliability-flag "ratchet" button (flag is
unused; item 5 covers the useful part); recorded video proof; Ralph and
autoresearch loops (Goal mode already does this; see note below); per-worktree
app plus observability stack (tabs and acceptance scripts cover it);
lethal-trifecta and credential scoping (not needed now).

Ralph versus Goal: a Ralph loop restarts the agent with a fresh context each pass
and lets files (spec, progress log, git) carry state; Goal mode continues one
session with compaction. Karpathy's autoresearch adds keep-or-revert against a
measured score. If Goals ever struggle with very long work, item 9 is the place
to borrow from these, not a new mode.

## Do

### 1. Transcript mining report

Why: agents rarely make visible mistakes, so failures that matter are hidden in
history: denied commands, retried tools, user corrections, stops, failed checks,
reopened Goals. Hamel Husain's error analysis method: read traces, write open
notes, cluster them into a failure taxonomy, then fix the biggest groups.

Brief:

> Build an on-demand transcript mining report for Harness. Read
> docs/AGENT-CAPABILITY-ROADMAP.md item 1 first. Use the host (no model calls) to
> pull candidate failure moments from the history database: permission denials,
> failed or repeated tool calls, failed checks and land_changes runs, user
> messages that correct or stop the agent, interrupted runs, Goals resumed more
> than once. Reuse the event_kinds index and src/core/reliability.mjs evidence
> where possible. Then let one bounded agent pass (a cheap worker, using the
> existing delegation worker settings) group the excerpts into a failure
> taxonomy with counts, example links (harness://conversation/...) and a
> proposed fix for each group (a rule, a lint, a tool change, a doc). Output a
> Markdown report the user can read; do not change anything automatically. Show
> the token budget before the model pass runs and stop at that cap.

### 2. Skill-writer skill

Why: Jesse Vincent's Superpowers ships a skill for writing skills and tests new
skills on subagents with realistic pressure (deadlines, sunk cost) instead of
quiz questions, tightening wording after each failure. Armin Ronacher has his
agent write, and later delete, its own skills.

Brief:

> Create a Harness skill named skill-writer, following skills/README.md
> (skill-text.txt under 8,000 characters, supporting files in
> skills/skill-writer/). Read docs/AGENT-CAPABILITY-ROADMAP.md item 2. The skill
> should: interview the user briefly about the task the new skill covers; draft
> skill-text.txt and any supporting files; check the length limit; then test the
> draft by giving a subagent a realistic scenario that tempts it to skip the
> skill's rules, and revise the wording where it failed (at most three rounds,
> to bound cost). It should end by telling the user to paste skill-text.txt into
> the Skills modal. Reference supporting files by absolute main-checkout path.

### 3. Gardening skills

Why: OpenAI's Codex team runs scheduled agents that find docs that no longer
match the code and open fix-ups, and agents that check code against written
"golden principles" and open small refactors. That replaced a weekly manual
clean-up. The owner forgets to do this work, so these should be easy to start
now and schedulable later (item 6).

Brief:

> Create three Harness skills with the skill-writer skill if it exists
> (otherwise follow skills/README.md): garden-docs, garden-code and
> garden-memory. Read docs/AGENT-CAPABILITY-ROADMAP.md item 3. garden-docs
> compares README.md and docs/*.md (especially OPERATIONS.md, BACKLOG.md and
> PLAN.md) with the code and git history, and fixes claims that are stale,
> duplicated or contradicted. garden-code looks for duplicated helpers, dead
> code and drift from the project's conventions, limited to a small reviewable
> change per run. garden-memory fixes Memory Web maintenance issues (broken
> links, orphan notes, superseded notes still marked active) through the Memory
> Web tools only. Each skill must cap its scope per run, commit and land through
> the normal path, and report what it left for next time.

### 4. `consult` tool: ask the other provider

Why: Amp gives its main agent a read-only "oracle" on a different model to
consult when stuck; a different model fills its context differently. Harness
already runs Codex and Claude and already has reviewer settings and a
cost-measured delegation design (src/core/delegation.mjs, delegator.mjs,
rules.mjs). The owner's concern: make sure agents use it properly.

Brief:

> Add a Harness host tool, consult, that lets an agent ask a read-only question
> of the other subscription provider (Claude asks Codex and vice versa). Read
> docs/AGENT-CAPABILITY-ROADMAP.md item 4. Reuse the reviewer provider/model
> settings and the delegation patterns in src/core/delegator.mjs. The consultant
> gets the question, the files or diff the agent names, and a short summary of
> the task; it cannot edit. Make proper use enforceable rather than hoped for:
> an Agent rules toggle (off by default), a per-turn and per-day cap the host
> enforces, a tool description that names when to use it (stuck after two
> failed approaches, before an architecture choice that is hard to reverse,
> before claiming a large change is complete) and when not to, and a recorded
> event per call with the question, cost and whether the agent acted on the
> answer, so the transcript mining report can measure it. Subscription only;
> stop on usage limits.

### 5. Project invariant checks with fix-it messages

Why: OpenAI's team turns repeated mistakes into custom lints whose error
messages tell the agent how to fix the problem. Harness has no linter beyond
Prettier, and several Memory Web lessons are exactly this kind of rule, for
example every child process launch needs windowsHide: true (visible console
popups), and processIdentity takes a pid, not a runner object.

Brief:

> Add a project invariant check script to Harness and wire it into npm test so
> land_changes runs it. Read docs/AGENT-CAPABILITY-ROADMAP.md item 5. Find
> candidate rules from fix commits in git history and from Memory Web lessons
> and gotchas for the agentic-harness project (start with windowsHide on every
> spawn/execFile/fork call). Only add a rule that a simple static check can
> verify with few false positives. Each failure message must say what is wrong,
> why it matters (one line), and exactly how to fix it, since an agent will read
> it. Allow an explicit inline exemption comment with a reason. No new
> dependencies unless clearly worth it.

## Explore

### 6. Recurring schedules

`pause_until` is one-shot. Gardening and OpenClaw-style standing checks need a
recurring timer that starts a fresh chat on a schedule (a fresh chat avoids
re-reading a long cached context; see the Memory Web note on Claude's 1-hour
prompt cache). OpenClaw's heartbeat.md is a standing-orders file the timer feeds
to the agent every 30 minutes so it can decide whether anything needs doing; its
cost is a model call per tick, so prefer host-side checks that only wake a model
when something changed. Question to answer: which schedules would the owner
actually keep, and at what weekly token cost?

### 7. Fixed context cost audit

Every turn pays for the system prompt, Harness instructions and every tool
schema before any work starts. Cloudflare's Code Mode and the "CLI over MCP"
camp (Mario Zechner, Peter Steinberger) exist to shrink that fixed cost. Measure
it per provider and mode, list the largest contributors, and propose cuts or
deferred loading. Research only; decide after the numbers.

### 8. Test-change disclosure

Kent Beck's "tests behind glass" makes tests read-only while implementing,
because agents delete assertions to get green. Intended test breaks are real, so
instead of locking: whenever a change removes or weakens assertions or deletes
tests, require the final message (or Auto-review) to list each one with the
reason. Cheap, no blocking.

### 9. Goal acceptance checks

Anthropic's long-running harness keeps a feature list where every item starts
failing, so a later session cannot declare victory early. Goals already need
completed phases and evidence; explore letting a phase carry a check command
that must pass before complete_goal is accepted.

### 10. Land-conflict helper

Gas Town's "Refinery" agent resolves merge conflicts between workers. When
land_changes reports conflicts between chats, offer a bounded agent pass that
resolves them with both chats' intent. Costs nothing unless a conflict happens;
explore how often conflicts actually occur first (item 1 can count them).

## Sources

- Hamel Husain, error analysis: https://hamel.dev/notes/llm/ai-product-engineering/evals-error-analysis.html
- Jesse Vincent, Superpowers: https://blog.fsck.com/2025/10/09/superpowers/
- Armin Ronacher, Pi: https://lucumr.pocoo.org/2026/1/31/pi/
- OpenAI, Harness engineering: https://openai.com/index/harness-engineering/
- Amp, Oracle: https://ampcode.com/news/oracle
- Mitchell Hashimoto, My AI Adoption Journey: https://mitchellh.com/writing/my-ai-adoption-journey
- OpenClaw heartbeat and cron: https://cussid-huaz.github.io/agent-brain/concepts/ai/heartbeat-and-cron/
- Cloudflare, Code Mode: https://blog.cloudflare.com/code-mode/
- Mario Zechner, Pi coding agent: https://www.mariozechner.at/posts/2025-11-30-pi-coding-agent/
- Kent Beck, augmented coding: https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes
- Anthropic, Effective harnesses for long-running agents: https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- Geoffrey Huntley's Ralph loop: https://www.theregister.com/2026/01/27/ralph_wiggum_claude_loops/
- Karpathy, autoresearch: https://github.com/karpathy/autoresearch
- Maggie Appleton on Gas Town: https://maggieappleton.com/gastown

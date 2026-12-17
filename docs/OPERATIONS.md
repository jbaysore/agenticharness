# Daily use, setup and recovery

## Launch and first task

Use **Agentic Harness** on the Windows desktop or Start menu. Pin that shortcut,
or right-click the open Harness window and choose **Pin to taskbar**. The window
is an Edge app, and its taskbar identity is separate from the Edge browser only
when that shortcut is present. Pinning the window before the shortcut exists pins
Edge instead. The installed app and its bundled
runtime are under `%LOCALAPPDATA%\Programs\AgenticHarness\<version>`. Data is separate,
under `%LOCALAPPDATA%\AgenticHarness`. Closing the app window leaves the host and
ongoing work running. The host starts when you launch the app, or through the
optional Windows startup task described below.

Verify installed-app launches through the actual Windows desktop shortcut.
Packaged development tools can redirect `%LOCALAPPDATA%` into their own private
storage; starting the host there can create a separate runtime and database from
the ones Windows Explorer sees. A desktop launch can then encounter an occupied
port even though its runtime file is missing. Preserve the existing database and
configuration before consolidating those folders, and restart the idle host from
Explorer. The launcher reports an early host exit with the new host error instead
of waiting for a generic startup timeout; earlier log entries are excluded.

Pick a project in the sidebar, then choose an agent and model in the composer.
Before sending the first message, click the folder path or **Change** above the
composer to choose an existing project or enter another directory. Your draft,
attachments, and model settings stay with the conversation.
Applying a directory waits for the assignment and attachment copies; sidebar
refreshes run in the background.
After a conversation has started, ask its agent to move the chat to another
directory. Harness applies the move after the turn ends, resets the native
session, and automatically starts a new turn in the destination to continue the
task. Chat history and settings stay available; queued messages take priority.
Stop prevents automatic continuation. If unfinished work prevents the move,
Harness keeps the old directory and reports the problem.
Completed agent turns play a short, soft chime, including chats outside the
current view. In **Connections & usage → Sounds**, turn it off or use **Preview
sound** to hear it. The preference stays in this browser. Audio becomes available
after you first click or press a key in the app; browser or system mute settings
still apply.
The picker comes from the connected native integrations. No model or effort is
selected until you choose one. Supported effort choices
change with the model. Cursor's effort control stays disabled and uses each model's
provider default. Composer, Grok, and the other advertised models are selectable
at standard speed. Auto is omitted from the picker. Assistant messages identify the route
and model; new Claude responses resolve aliases from native initialization events.
The mode menu beside Permissions is separate from review. **Default** takes the
message as usual. **Ask** is read-only: the agent answers questions and explains
how the project works, and it cannot change files, land commits, or change a
page. Cursor uses its own Ask mode. Codex stays in a read-only sandbox, including
when permissions are Override. Claude Code is limited to read and search tools.
Harness offers its own tools (history, questions, commands, `land_changes`,
self restart, mode suggestions and the browser) to every agent in every mode,
and the mode decides whether a call may proceed when it is made. Switching
modes therefore never removes a tool from a chat. A Codex thread keeps the tools
it started with, so a thread started with a different set is replaced once with
a handoff, unless an open Goal lives in it.
**Plan** researches and proposes a plan. One **Confirm and build** button accepts
it and returns the chat to Default so the plan can be built. **Goal** keeps Codex or Claude Code working until the
message's condition is met. Codex uses its native Goal lifecycle. Harness continues
Claude turns directly; Claude calls `complete_goal` with verification evidence
when the entire objective is achieved. A finished reply alone does not complete
a Claude Goal. Completion requires its saved Goal ID and a recorded checklist
whose phases are all completed. Resumed Claude prompts repeat the canonical
objective so an earlier native Goal or status question cannot replace it.
Cursor has no goal mode. `/ask`, `/plan`, `/goal`,
and `/default` anywhere in a message switch modes the same way. Ordinary Goal
follow-ups retain the saved objective and phases. An explicit `/goal <objective>`
replaces them; a message after completion starts a new Goal. `/queue` and
`/steer` work anywhere too.

In Goal the agent stays in Goal until the condition is met. It does not suggest
another mode, and carrying out a plan does not leave Goal. Permission requests
are decided by the automatic reviewer, including when permissions are Manual,
and one that needs you is declined so the work continues. Override still allows
those actions. A question is shown for 60 seconds. If it is not answered, the
agent chooses the path that best completes the objective and continues. The
same question does not wait again after it times out, and after three timeouts
further questions are answered by the agent at once.

Goal chats show **Goal progress** as a small chip beside the Mode selector under
the composer. The chip shows the completed-phase count and the current phase (or
status); click it for the checklist, status, explanation when supplied, and last
update time. Agents record phases for the whole objective, including verification
and delivery, with Codex `update_plan` or Harness `update_goal_progress` (Claude's
`TodoWrite` may be disabled). Phase counts measure completed
milestones; they do not estimate time or percentage of effort. Until the agent
records phases, the chip says it is waiting. No extra model calls are made to
collect progress. The checklist survives pauses, CI waits, restarts, chat moves,
and provider handoffs. A replacement Goal starts a new checklist. Confirmed Goal
completion completes its phases; other stops retain the last reported work.

After a completed Claude turn, Harness sends the next Goal continuation itself.
New queued user messages take priority. A continuation with no activity for two
minutes gets one recovery request; another two minutes fails visibly with the
objective and progress retained. Usage telemetry does not reset this deadline.
Three consecutive turns without tool work or explicit completion also fail
visibly. These checks do not interrupt an active tool or an owner/host watch wait.
An incomplete chat worktree is preserved in a sibling `.recovery-*` directory
and restored on its assigned branch before another provider turn starts.
An empty residual directory is restored in place, even if a local service still
uses it as its working directory. Idle cleanup moves a checkout aside before
deleting files; a Windows directory lock leaves the checkout intact for the next
turn. Files that cannot be deleted after a successful move remain in a
`.cleanup-*` sibling without blocking restoration at the chat's assigned path.

**Stop work** requests a Goal pause and waits for the provider to acknowledge it.
The composer shows **Pausing…** while confirmation is pending. A disconnected
provider leaves the Goal unconfirmed; press **Stop work** again to reconnect and
verify the pause without submitting a new prompt. Unconfirmed Goals keep updates
waiting. After usage runs out, **Continue with a new provider** keeps the original
objective and saved progress. Retrying the same choice reuses its submission ID.
**Check connections** refreshes the alternative providers independently.

Codex initialization has a two-minute deadline; starting or restoring a thread
has a three-minute deadline. The composer shows the current phase and elapsed
time, and **Stop work** remains available during startup. Session setup failures
retain the saved native session. Startup and thread-setup diagnostics are saved
under `diagnostics/codex-startup.jsonl` in the data folder.

Successful startup does not wait for diagnostic files to finish writing. Writes
are queued with a fixed limit and retain the existing rotation and filtering;
failure reporting waits at most 250 ms for persistence. Logs are best effort if
the disk is stalled or the queue is full.

For responsiveness investigations, `diagnostics/performance.jsonl` records
startup phases, first provider activity and text, slow HTTP requests (250 ms or
more), and a minute-by-minute event-loop summary. It retains a 2 MiB file and
three rotated backups. HTTP routes are templates without query strings; phase
records contain durations and chat/run/provider identifiers, not prompts or
credentials. `Server-Timing` response headers report host request time separately
from browser/network delay. A successful connection's diagnostic-persistence
span measures background log writing rather than time blocking startup.

Goal pause polling reads only current run and pause status, without reloading
the transcript each second. Actual provider acknowledgment is still required.
Run `npm.cmd run test:performance` for a synthetic archive, concurrent HTTP
benchmark, and browser checks locally and with 150 ms simulated network latency.
The check uses simulated providers and consumes no model usage.
`npm.cmd run perf:workspace` compares the old and scoped action-history queries
against the current archive using a read-only SQLite connection and checks that
their selected events match. An optional database filename can be passed after
`--`; the script never runs Store migrations or changes the archive.

When a Goal is blocked on something only you can do, such as merging a pull
request or running a command on a machine the agent cannot reach, it calls
`pause_for_owner` and the turn ends. The native Goal is confirmed paused, then
saved as **waiting on you**, with its objective kept and no further model
calls. The card leads with the action you need to take as a headline. Under it
is the exact command, URL, or steps, rendered so a command can be copied.
A Goal cannot park on a pull request watch alone: that would show the blue
watching mark instead of this card, so the host refuses the yield and the agent
uses `pause_for_owner`, which keeps the watch armed.
A file link can add context; it is not a substitute for the command. When the agent needs you to finish an action
and report that it is done, **I've done this** resumes the Goal. When the
agent needs a specific value, such as a code or a URL, the card shows a field
for that value and **Send**, and it does not offer **I've done this**.
**Deny** and **Other** each need a reason, and that reason resumes it too. A
message you send while the card is up also resumes the Goal and is passed
along as your answer. **Stop work** leaves it paused for a later manual resume.
An unconfirmed pause does not stick: the turn fails and you can continue
manually. Confirmed owner pauses do not block Harness updates.

Three projects are configured on the delivery PC: Agentic Harness, linescience,
and linescience-personal. Only linescience-personal lists linescience as an
upstream reference. The reverse relationship is absent. Add more folders with
the **+** beside Projects. Each folder retains its own Git state.

Drag the inside edge of either sidebar to change its width. You can also focus
the edge with Tab and use the left/right arrows (Shift for larger steps), Home
or End for the smallest/largest width, or double-click to reset. The sidebar
buttons in the conversation header hide or reopen each side; each sidebar also
has its own collapse button. Desktop widths and visibility are remembered in
this browser. On smaller screens the work panel opens over the conversation,
and on phones the project sidebar does too. Escape dismisses these overlays.

Phones show one chat at a time, including in landscape. Tap the usage strip for
full limits and reset times, and the details button beside the mode picker for
history and workspace information. Return adds a new line on phones; tap Send
to submit (Ctrl+Enter or Command+Enter also sends). The composer and dialogs
follow the visible space above the keyboard. The sidebar scrolls on short screens
so its settings remain reachable.

## OpenRouter

Open **Connections & usage → OpenRouter connection**. This connection starts
disabled, with no stored API key. There is no model list to manage: chats offer
every model OpenRouter currently serves free with tool calling.

1. Enter an OpenRouter API key. It is protected with Windows DPAPI for your
   Windows account, in `secrets/openrouter.dpapi` under Harness's data directory.
   JSON exports and SQLite backups exclude the key; reconnect after restoring
   data on another Windows account. Harness does not use environment API keys.
2. Read and select the data-sharing consent, then **Enable OpenRouter** and
   **Save connection**. Prompts, permitted project-file content and supported
   attachments may be sent to OpenRouter and its hosting providers.
3. Choose OpenRouter and one of its models in the chat composer. The panel
   lists the same models under **Free models available now**.

While OpenRouter is enabled, Harness re-reads OpenRouter's public model
metadata every four minutes, without a key or a model call. A model is offered
only if its ID ends in `:free`, every listed price is zero, it takes text in
and out and advertises tool calling, and at least one of its hosts is free,
takes tool calls and has served recently. Models that appear are offered right
away; models that drop out are removed, and a chat on one switches to an
available model. If the metadata is more than five minutes old, no OpenRouter
request runs until it is refreshed.

The free-model rules are independent of tool permissions and apply even in
Override. Ask permits reading/searching but no commands or project changes.
Plan holds changes until **Confirm and build**. Default uses the usual command
and file-edit permission review. Upstream references remain read-only. Existing
Codex/Claude subscription integrations perform automatic permission reviews;
OpenRouter cannot be selected as a reviewer or delegated worker.

Changing settings stops active OpenRouter turns and checks queued messages
against the latest settings. A request already sent to OpenRouter cannot be
recalled. Unavailable or repriced models are blocked before every request.
Uncheck **Enable OpenRouter** to disconnect, or select
**Remove stored key when saving** to delete the credential.

This version allows only zero-priced `:free` entries and sends zero-price limits
on every request. It does not use automatic routers, cross-model fallback,
paid plugins or credits. OpenRouter may choose a different host for the same
model. Free-model capacity and daily limits come from OpenRouter.
Rate-limit errors stop the turn without automatic retries or model substitutions.

Each turn is capped at 20 model requests and 8,192 output tokens per request
(lower when the selected model requires it). UTF-8 text attachments are limited
to 256 KB and supported images to 4 MB. Other formats require an explicitly
converted text/image attachment; Harness does not call paid file parsers.
Transcripts and completed tool exchanges are saved locally. Interrupted tools
are reported as uncertain to the next turn and are never automatically replayed.
Context is bounded without silent trimming; use a new chat and bounded handoff
when the selected model's context fills. Goal mode is unavailable.

## Working in several chats

Each chat runs its own turn, so several can work at once. Up to four show at
once. One, two, or three sit side by side; four fill a two-by-two grid:

- Click a chat to open it in the focused pane. Ctrl-click or middle-click it, or
  use **Open beside** on its sidebar row, to add a pane. The split button in the
  header adds an empty pane, and Ctrl-click on **New conversation** starts a new
  chat beside the current one.
- Each pane has its own composer, draft, agent and model. A draft stays with its
  chat when the pane is closed. Closing a pane never stops the chat's work.
- The header breadcrumb and the work panel (Review, Work, Files, Terminal) follow
  the pane you last clicked. Alt+1, Alt+2, Alt+3 and Alt+4 move focus between
  panes.
- The window width decides how many panes fit. A row needs 390 px for each
  pane. Four panes need the width of two, because they stack in two rows. A
  pane that does not fit stays open and reappears when the window widens. The
  work panel stays docked while every pane keeps that width and otherwise
  opens over them.
- Open panes are part of the address and are restored on the next launch.

Sidebar rows mark what a chat is doing: a pulsing dot while it works, **!** when
it waits for your approval, **×** when it stopped before finishing, and a solid
dot when it finished since you last looked. **Active** at the top of the sidebar
lists those chats from every project, and the window title counts the ones
waiting on you. A chat shown in a visible window counts as looked at. Hover a
row to rename, pin, or archive it. Pinned chats stay at the top of their
project and are listed under **Pinned**, newest pin first. A pin is kept while
a chat is archived, and the chat returns to **Pinned** when you unarchive it
or send it a message. Archived chats sit behind **Show archived** in their
project.

When a turn stops because included usage runs out, its chat keeps a usage flag
and reminder. **Dismiss** in the reminder or sidebar acknowledges that run;
the same error stays hidden after reload, and later failures still appear.
A resumed Goal's earlier usage-limit state does not mark a successful run failed.

Codex, Claude Code and Cursor give new chats a short title silently at the start
of their work. If an agent misses naming a chat, it is reminded on the next turn.
An automatic title never replaces one you chose or an earlier automatic title.

When a chat's first turn starts, and the project folder is the top of a Git
repository on a branch, the chat gets its own Git worktree under `%LOCALAPPDATA%\AgenticHarness\worktrees`
on a branch named `harness/<id>`. It keeps that worktree for good. Its agent,
Review, Files and Terminal all work there, so no other chat's unfinished edits
reach its builds, tests or commits. `node_modules` initially links to the project
folder. If the worktree's lockfile differs, the agent is told to install local
dependencies. A direct package installation through `run_command` detaches the
link first, leaving the shared dependencies intact. `.env` files and local
databases are not copied.

A chat in a worktree commits to its own branch and delivers the work by calling
`land_changes`. Harness then lands one branch at a time per project: it rebases
the branch onto the project's branch, runs the project's check command on the
result, fast-forwards the project's branch in the project folder and pushes it
to its upstream. Conflicts, a failing check or uncommitted work go back to the
agent to fix and land again. Set the check command under **Check before
landing** in the Files panel; with none set, a clean rebase is enough. Landing
fails if the project folder has uncommitted changes in the same files, or is on
another branch. Before each turn, a worktree with no commits of its own catches
up with the project's branch.

When a chat's turn ends and everything in its worktree has landed, with no
uncommitted, untracked or unlanded work left, Harness removes the worktree and
its branch. The next turn recreates it at the same path from the project's
branch, so a project with nothing left to land is back to its one folder.
Worktrees that still hold work are kept, as are any a terminal or other program
has open; Harness tries again after the chat's next turn and at startup.

A chat that began before every chat got a worktree, or whose project folder is
not the top of a Git repository on a branch, stays in the shared project
folder. When a turn starts while another chat is working in that folder, or in a
folder nested inside it, the agent is told who else is working, what they were
asked, and which files already had uncommitted changes. It is instructed to
commit only its own files by path and not to stash, reset, rebase or switch
branches. Every agent can also call `workspace_activity` to check again before
committing. The composer and Review panel show how many other chats are working
in the same folder. This is guidance to the agents, not enforcement: Harness
cannot tell which chat made an edit while turns overlap.

## Skills

**Skills** in the sidebar is where you write a skill: a name and the instructions
an agent should follow. Harness stores it and gives it a slash command from the
name, so Review notes becomes `/review-notes`. A skill you create here is not a
Cursor skill, a Claude Code skill, or a Codex skill, so the same command works
for every agent.

In the message box, type `/` and pick a skill, or type the command yourself.
`/review-notes look at the parser` includes that skill’s full text on that
message only, for Codex, Claude Code, or Cursor, including when the chat
continues an existing session. A message can invoke six. The command has to be
its own word, so a path does not trigger one. The work log names the skills
that went with a turn. Text that every chat should always see belongs in
**Agent rules** instead.

A name can be 60 characters and the instructions 8,000. You can keep 40 skills.
A long skill is sent in full every time you invoke it, so it spends included
usage each time.

## Failure reports

**Failure reports** in the sidebar finds where agents went wrong across all
projects. **Prepare the first report** (later, **Prepare the next report**)
has the host read history on a background thread, with no model calls. It
collects denials (auto-review, Goal mode and your declines), failed commands and
checks, the same failing command run twice in one turn, land_changes runs that
did not land, stops, messages that read like you correcting the agent, failed or
interrupted turns, and Goals that paused more than once. Each moment gets a
signature, such as `npm test` failing or a land blocked by conflicts, and the
preview shows the counts.

Usage limits and billing stops are counted on their own and never sent to a
model. A correction is found by keywords, so treat those as possible
corrections. A search that exits 1 found nothing, so it does not count as a
failure. A batch of commands is named after the step that decided its exit
code, usually the last one that is not setup such as `cd` or setting a
variable, so a batch that ends in a search with no match does not count
either. Command examples keep their line breaks (shown as ⏎) and end with the
last lines of the command's output.

The preview also shows how many tokens the grouping pass would read, with a cap
of about 90,000; the least frequent signatures are left out first. **Run the
grouping** sends that material once to the first available worker set in Agent
rules (delegation does not need to be on). The worker groups the signatures
into causes and proposes a fix for each. Counts and example chat links come
from the history, not from the model. A report changes nothing by itself.

The first report covers all history. Each later one covers what came after the
last finished report. The sidebar shows **Due** 30 days after the last one.
Run manually or enable the **Failure report** automation. If the worker is
out of usage, the preview stays and can be run again.

## Automations

Open **Automations** in the sidebar. Choose **New automation** or a template.
You can also ask an agent to draft an automation in chat, then select
**Review automation**. Check the scope, instructions, model and permission
before choosing **Approve and enable**. Nothing is enabled by installing
Harness or by an agent returning a draft.

- **Heartbeat** checks standing instructions for new activity every five
  minutes by default. Set a minimum interval between successful runs. The
  first check considers existing inputs. Each later check compares against
  the last successful run. An unchanged check costs no model usage.
- **Schedules** run daily, weekly, monthly or every N minutes. Calendar times
  use the chosen IANA time zone, such as America/Chicago. A missing day of
  the month is skipped, a repeated local time runs once and a missing time
  runs at the first valid minute after the clock change. Add a condition
  to skip quiet periods or choose **Every time** for unconditional work.
- **Ping only** delivers the reminder without an agent. Conditions include
  new user messages, new commits (optionally under a repository path),
  file modification time or size, new automation failures, completed
  GitHub CI or PR watches and changes in Memory Web's daily maintenance
  findings. Git checks use the local checkout. File checks stay inside it.
- **Daily review** is an optional agent review after user activity. Use
  a global scope for a directoryless chat, or choose a specific project.
  To cover several repositories, create one job per project.
- For **Documentation gardening** and **Code gardening**, select a project
  and install the corresponding skill in Skills. Both check weekly for new
  commits. **Memory gardening** checks the shared issue list with a seven-day
  cooldown. A template starts in Investigate. Select Apply to authorize
  repairs and normal delivery. The current saved skill is used each run.
- **Failure report** follows the existing 30-day due date, including manual
  reports. The host mines history locally. An empty period finishes without
  inference. Otherwise the schedule authorizes one grouping pass on the
  first available configured Codex or Claude worker. Review its potential
  size (about 90,000 input tokens) before enabling.

**Permissions and usage.** Each scheduled assignment starts a fresh chat.
Investigate uses read-only Ask mode. Prepare uses a Codex project worktree
with sandbox escalation and host delivery disabled. Apply allows verified
edits and delivery under normal auto-review, including commits and pushes.
Global Memory Web repair uses Memory Web tools and its own synchronization.
Scheduled project edits require an isolated Git worktree. Goal is opt-in for
Apply on a project. It can make many requests within one assignment. Scheduled
turns cannot ask Harness to consult, take over the computer or change their
own schedule. Apply is intended for trusted projects and instructions,
since it can run project commands.

Project jobs with Apply can opt into one automatic timer or CI follow-up.
It resumes the same chat after confirmed suspension, counts as another
start and checks limits again. No progress reviews or further wakes are
allowed. The timeout applies to each active turn. A long wait can require
Claude to rewrite context after its one-hour prompt cache expires. An
owner can also allow the configured delegation workers for non-gardening
Apply jobs. Those workers consume additional subscription usage. Both
options default to off.

**Limits** controls the heartbeat, automatic starts (three per rolling day,
ten per rolling week by default), host-local working hours and a remaining
usage reserve. A positive reserve waits for reported usage windows. Start
limits count agent assignments, timer or CI follow-ups and grouping passes.
Individual model requests, worker calls and permission reviews can all add
usage within a start. Recent runs show provider token
totals when available. No paid route or API key is used. **Pause AI** stops
new AI starts. Host checks and reminders continue. Use **Stop** to cancel
an active assignment. An unavailable subscription leaves work pending.

**Recovery and results.** The host must be running. Closing the browser is
fine. After sleep or restart overdue jobs catch up once, unless configured
to skip. One automatic assignment starts at a time, yielding to interactive
work on the project or provider. A pending owner approval frees the slot.
Interrupted or failed AI work pauses for review. Host errors retry after
30 minutes and pause after three failures. A moved or missing project pauses
its jobs. Review the chat before resuming or skipping an occurrence.

Use **Run now** to bypass the time and change condition while keeping usage
limits. Edit, pause, resume, skip or delete schedules independently of their
chats. **Recent runs** keeps the latest 200 results and links to chats and
reports. Scheduled chats are grouped under each project. Results and problems
use the existing browser chime and an unread count. A closed client cannot
play a sound. Choose **Mark read** when caught up. Quiet checks and agent
replies ending on a separate NO_CHANGE line stay silent.

## Agent rules

**Agent rules** in the sidebar holds standing rules that every agent receives at
the start of each turn, in every project. Changes apply to the next turn;
reviewer choices apply to the next review, even during an active turn.

- **Instructions for every agent** is free text given to Codex, Claude Code and
  Cursor chats as written.
- **Reviewing agents**, also in **Connections & usage**, configures Auto-review
  and independent plan reviews separately. Choose Codex or Claude Code as the
  primary provider, pin each provider's model and effort or use its current
  default, and choose whether to try the other provider when a review cannot
  complete. Plan reviews also offer **Different provider from the planner**.
  Existing model choices carry over to both review types; their settings can
  then be changed independently. Saving in Connections & usage preserves your
  standing instructions and delegation rules.
- **Ask the other provider for a second opinion** is off by default. When
  enabled, Claude can ask Codex and vice versa once per turn. Ask directly
  (for example, “Ask Codex about this fix”) or let the agent consult after
  reporting two different failed approaches. The other provider uses its
  independent plan review model and included usage. It gets your first and
  latest messages, the agent’s question and summary, and any selected files
  or tracked diff. It can make up to 16 repository reads or searches and
  cannot run commands or edit files. Expand the chat card for the answer.
  Refusals leave the turn’s allowance intact. A usage stop ends the consult
  without a fallback. Failure reports show how the tool was used.
- **Hand off work to a cheaper model** lets a chat give certain kinds of work to
  a worker model you choose instead of doing them on its own model. Pick the
  worker, optionally a fallback worker, tick the kinds of work you allow, and
  switch the rule on. Nothing is selected until you choose.

What can be handed off:

| Kind of work                       | What the chat gets back                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------- |
| Read a file for the relevant parts | The lines that answer its question, verbatim with line numbers               |
| Extract facts into a list          | The values, each with its file and line                                      |
| Sort items by relevance            | The items in order, with a reason for each                                   |
| Summarise for orientation          | A short summary with file and line references                                |
| Locate code or files               | Paths and line numbers                                                       |
| One specified edit to one file     | The diff of what changed, to review                                          |
| Run a command and report           | The exit code and the output, or its relevant lines verbatim when it is long |
| Draft a commit or changelog        | Text written from the uncommitted diff, to review                            |

Everything else stays on the chat's own model, and the agent is told so:
anything that must be exhaustive or prove absence, changes across several files,
configuration or infrastructure, new code or tests, multi-step terminal work,
planning, debugging and final review.

How the decision is made:

- Harness decides on every call, so no model spends tokens estimating. It
  compares the whole round trip (starting the worker, the worker's tokens, and
  the chat's model reading and checking the result) with the chat's model doing
  the work itself, and uses the worker only when that is at least a tenth cheaper.
- The sizes come from things Harness can measure for free: the files named, the
  command's output, the diff. What a worker costs comes from what that worker
  actually used on its recent runs of the same kind of work; until it has run,
  fixed starting figures are used.
- Tokens are weighed at list prices, so a token on a cheap model counts for less
  than one on an expensive model. The prices are a dated table in
  `src/core/prices.mjs`. A model with no price in that table is never compared,
  so nothing is handed to it or away from it.
- A job under about 2,000 tokens is never handed off. The saving would be a
  fraction of a cent and not worth the wait.
- When the worker is not cheaper, Harness does the plain part itself with no
  model: it returns the file text, the command output, or the lines an exact
  search for a name finds. An edit or draft that would not pay is declined and
  the chat does it.
- A kind of work that can never pay for a given pair of models is not offered
  to that chat at all. For example, with a worker only four times cheaper than
  the chat's model, drafts and small edits are left out.
- Each hand-off appears in the Work log with the worker, its tokens and its cost
  as a share of the estimate for the chat's own model. So does each job Harness
  did itself.

What a worker may do:

- A worker can be on a different provider from the chat. Harness runs it itself,
  so this does not depend on either provider's own subagents.
- For reading, extracting, sorting, summarising, command output and drafts, the
  worker is given the material and has no tools at all.
- A locating worker can search, list and read files in the project and nothing
  else.
- An editing worker may change the one file it was given and nothing else. If it
  fails part-way, Harness puts the file back as it was.
- A command runs only after you approve it, in PowerShell, with a ten-minute
  limit. Harness runs it; the worker only ever sees its output.
- A worker spends its own provider's included usage and passes the same
  subscription checks as a chat turn. A Codex chat with a Claude worker
  therefore spends Claude usage.
- Claude Code and Codex chats are covered. Cursor chats are not, and a Cursor
  model cannot be a worker. A chat already running on the worker model does its
  own work.

When a worker cannot run:

- If the worker's provider is out of usage, signed out or blocked when a turn
  starts, the turn uses the fallback worker. If neither can run, the chat is not
  offered the tools for that turn and does its own work.
- A limit reached during a turn is caught when the worker checks its own usage.
  That worker is skipped for the rest of the turn, the next one is tried, and
  provider status is refreshed.
- A worker that takes longer than five minutes or fails for another reason also
  gives way to the next one. A chat never fails because its worker could not run.
- The settings screen shows each worker's current status and one line saying
  where a hand-off would go right now. Every fallback is written to the Work log
  with the provider's reason.

Limits to keep in mind:

- The comparison counts parent-held input twice: once for this turn and once
  for a later turn that re-reads it. That applies to a file the chat would read,
  an unread file before an edit, the fixed search assumption, and the worker's
  answer that stays in the chat. A job under about 2,000 tokens is still never
  handed off.
- What a search would cost the chat's own model cannot be measured beforehand,
  so locating uses a fixed assumption of about 6,000 tokens, counted twice.
- A worker's answer can be wrong or incomplete. That is why exhaustive and
  absence questions are kept on the chat's model, edits come back as a diff, and
  the agent is told that "not found" is not proof.
- The fallback covers the worker's provider only. A chat whose own provider is
  out of usage still cannot run.

## Sign-in and subscription boundaries

The app uses the official native executables already installed for your Windows
user. Their browser sign-ins and credential stores remain theirs. It does not
extract or relay subscription tokens. Account/model probes do not submit prompts.

- **Codex:** sign in through Codex with ChatGPT. The app rejects API auth, custom
  endpoints, unavailable/depleted included quota, and available paid credits.
  Standard service tier is forced. Models and effort come from `model/list`.
- **Claude Code:** use the official Claude browser sign-in. Disable usage credits
  in Claude account Usage settings. The official SDK controls the unmodified CLI;
  its native usage response must confirm `user_disabled=true` and
  `is_enabled=false`. Fast mode and external API environment variables are off.
  The usage control is experimental and version-sensitive: a future incompatible
  version will block work rather than infer billing safety.
- **Cursor:** off by default since its subscription ended on 2026-11-14. While
  off it is not probed, listed, offered or run, and a Cursor chat continues on
  Codex or Claude Code through the usual agent handoff. **Turn on** in
  Connections & usage restores it; **Turn off Cursor** there hides it again.
  When on, use the official Cursor CLI browser sign-in and disable on-demand
  usage in the account dashboard. Confirm that setting once in Connections & usage.
  The confirmation stays with that account and does not expire. Confirm again only
  after signing in to a different Cursor account. ACP exposes no authoritative
  quota meter or paid-mode attestation, so the dashboard setting remains the
  required protection. The header and Connections show an assumed reset at noon
  local time on the 14th of each month. A model reply is not billing proof.

Use **Refresh** in Connections & usage after a login or plan change. The app never
automatically buys credits, supplies an inference API key, or retries a failed
turn with another route. Native subagents and compaction use the same account
billing boundary. No separate embedding or AI summary service runs in the app.

## Approvals and stopping

In **Auto-review**, the automatic reviewer allows or declines commands, edits,
and browser actions. It decides coding and command questions itself. It asks you
only for a managerial choice the task did not already settle, such as spending
money, publishing or sending something, signing in, or changing the goal, and
the note explains that choice in plain language. If automatic review cannot run,
the action is declined automatically with that reason. The agent can continue
other authorized work without asking you to approve the failed technical action.
The selected provider reviews first; when enabled, fallback uses the other
provider's included subscription usage if the first cannot complete a review.
Temporary connection failures, timeouts,
and invalid replies permit one fresh-session retry total, after trying the
configured fallback. Each attempt has at most 60 seconds, including startup and
usage verification, within a 120-second total budget. Valid decisions are final;
quota, sign-in, billing, configuration, and incomplete-context failures are not
retried. Failed sessions are closed, and new sessions receive complete policies.
Existing review events include the failure category, provider, timing, and whether
another attempt recovered the review; `reviewFailed` distinguishes an incomplete
review denial from a policy denial.
In Goal, a review that asks you or cannot run is declined and the agent continues.
**Manual** shows each request for **Allow once**. **Override** allows actions
without asking. A plan still comes to you as one **Confirm and build** button,
except in Goal, where a plan is carried out and the chat stays in Goal.

A plan card also offers **Get independent review**. That starts a separate
read-only reviewer, using the independent plan review settings. By default it
prefers a different subscription provider from the one that wrote the plan;
you can choose a fixed provider and disable fallback in Reviewing agents. The
review advises you. It can say the plan is sound, and a concern has to name a concrete
failure and the evidence for it. Nothing is sent to the planning agent unless
you choose **Send review to agent**, which fills the Keep planning feedback box
for you to edit first. Confirm and Keep planning stay available while a review
runs. The review is saved on that plan and shown again after a reload. Goal
still carries a plan out without this card.
If Harness cleaned up the chat's idle worktree, review restores it before
starting either provider and keeps it available until all reviews finish.
An unavailable folder is reported as a workspace preparation error.

Agents are told to ask only a managerial question,
and to explain why they cannot decide it. In Goal that question waits 60 seconds
and then the agent chooses. In every other mode a question stays open until you send an answer or stop the turn. Reading it or typing an answer does not start a countdown.

Requested commands, tool actions, plans and questions appear in the conversation
when they need you. Open the action details before **Allow once**. Approvals are
limited to that request. **Decline** rejects it. The square stop button interrupts
work and expires pending approvals. A repeated approval response cannot apply twice.

Agent questions use the control that matches the ask. A choice shows selectable
cards with the agent's brief explanation beneath each option. Choose one
option, or several when the question allows it. Choose **Other** to write a
different response. A request for a specific output shows a field for that
output. **Send answer** stays disabled until the field has text. A request to
perform an action and confirm shows **I've done this**. **Send answer** stays
disabled until each choice or written question has an answer. A failed
submission keeps your answers for retry.

Agents are instructed to explain each option's benefit or tradeoff. Cursor's
current ACP bridge accepts option IDs but drops free text, so Harness forwards
Other answers through its supported question feedback reason, including any
other selections from the same form.

Native provider permission models differ. Some workspace reads/edits need no
prompt under a provider's own policy. Harness does not claim that every operation
is independently sandboxed. Read-only references are directional context and have
no writable app API; never approve a command that writes to one unless you intend
to change the task scope. Agent execution has the current Windows user's powers
where a provider permits it or you approve an unsandboxed command.

All three agents have a shared `run_command` tool for foreground commands in the
chat's working directory. It uses the selected permission mode and runs on the
host, so authorized builds can read linked dependencies and Git can update its
metadata outside a worktree. Ask mode cannot use it. Native tools still handle
interactive and background sessions. A command has a ten-minute maximum, streams
output, and keeps its exit code. Stopping the turn stops the command.

On Windows, the tool offers explicit PowerShell, Command Prompt and Git Bash
shells. Agents receive the installed PowerShell version and instructions for
choosing a shell: Windows PowerShell 5.1 cannot parse `&&`, and Bash heredocs need
Bash. PowerShell scripts are passed as encoded text to preserve quotes, dollar
signs and multiline content. Child processes get the bundled search tool and a
standalone Claude installation on PATH when available. The process execution
policy permits npm/npx wrappers unless an explicit policy was already supplied;
this does not change the user's or machine's policy.

The host tool also provides a route around native sandbox access failures and
native runner startup failures. It does not disable a provider's sandbox or
automatically replay a command whose outcome is uncertain. For package installs
inside compound scripts, the agent sets `isolateDependencies: true` to detach a
shared `node_modules` link before execution. A declined request leaves the link
intact. Real test failures, missing files and search exit codes remain visible.

## Background watchers

In Default and Goal modes, use `pause_until` when the next useful action
has a known earliest time. Give `until` as an ISO 8601 date and time with
an explicit UTC offset, or give a positive whole number of `delaySeconds`.
The required `checkpoint` tells the agent where to pick up. The tool parks
the turn, and Harness resumes it after the deadline without using model
calls during the wait. A confirmed timer survives restarts. If Harness is
offline at the deadline, it catches up on startup. The timer appears in
the chat with its scheduled time and a cancel control. Timer wakes count
toward the same three automatic continuations per request as other watches.

Harness can keep watching after an agent turn ends: GitHub CI, one pull request's
review and merge state, a command the host started, and a file or log inside
the worktree. The host polls without a model call. A native background task,
notification flag, open shell, sleep, promise, arbitrary process id, remote
process, URL, or browser page does not arrange follow-up. For anything that is
not a registered watch, agents must keep the turn active and explicitly wait or
poll, checking the result before concluding. If they must stop first, they must
say the job is unmonitored and further agent work needs an explicit resume. An
active Goal is not a watcher for those unregistered processes, and
`pause_for_owner` is reserved for an owner action.

These instructions reach new and resumed provider invocations. An already
running invocation keeps its original prompt until the next invocation under
the updated host; installing an instruction change does not interrupt it.

Agents register `watch_github_ci` for a full commit SHA or a pull-request
snapshot, `watch_pull_request` for review and merge state, `watch_command` for
a host-started command, and `watch_file` for a worktree path. They inspect
watches with `list_watches` and stop them with `cancel_watch`. Ask mode may
register the read-only watches, not a command. Plan mode can register any of
them, but only as a notification. The Windows host uses the existing GitHub CLI
sign-in for GitHub watches. No model is called to poll, compare results or post
notifications. Monitoring requires the Harness host to be running; closing a
browser pane or ending an agent turn does not stop it. Saved watchers resume
after a host restart or sleep without replaying missed polls. Initial lookup or
access failures are visible in chat.

`watch_github_ci` declines a repository that has no GitHub Actions workflows
and no check runs or statuses on the watched revision. It returns `noCi` and
saves no watcher. If that lookup fails, the watcher is registered as usual. A
watch whose revision never reports a check, for example because no workflow
runs on that branch, ends as skipped after 30 minutes.

`watch_command` uses the same permission review as `run_command`. The host
records the runner's process id and operating-system start time. Cancel,
archive, and expiry kill the process tree only when both still match. A reused
process id is left alone. The agent must supply a positive timeout in hours
using `expiryHours`. That timeout is the command's runtime limit, and it can
exceed 24 hours. The card says whether the command was stopped or left
running without further monitoring. A command that ends while the host is not
running, with no saved exit code, is an error rather than a success. A detached
runner keeps going across a host restart.

Command runners publish an atomic heartbeat and the latest 8,000 characters of
output every two seconds. Cards and `list_watches` expose that preview, output
activity and runner heartbeat separately. A heartbeat only proves the runner is
alive. Shell exit allows up to two seconds to drain inherited output pipes;
background descendants cannot hold the result open indefinitely. Commands are
never automatically replayed when monitoring fails.

`watch_pull_request` remembers the comments, reviews, and head commit present
at the first read. Later it reports a merge, a close, a new approval, a request
for changes, a new comment, or a new commit. Comments already on the pull
request do not fire. Terminal observations settle for 60 seconds, like CI.

`watch_file` also requires a positive `expiryHours` timeout and accepts
durations longer than 24 hours. It waits until a relative path appears, stays
the same size and modification time for 60 seconds, or its last 8KB contains a
literal pattern.
The target does not need to exist yet. Each poll resolves the nearest existing
parent and requires that path, and every new component, to stay inside the
worktree. A symlink that escapes is an error and is not followed.
Registration saves the chat's worktree directory (or its project directory when
the chat has no worktree) as `root`, returned by `watch_file` and `list_watches`.
Polling keeps using that saved directory across restarts; it never falls back
to the shared project if the worktree disappears. Older pending file watches
without a saved directory recover it from their chat on startup, discarding
any observations made against the old directory.

Local watches poll every five seconds, independently of slow GitHub requests or
other local checks. Each local check has a 15-second deadline; three consecutive
check failures, retried five seconds apart, produce a monitoring error. Late
responses cannot overwrite a timeout, cancellation or terminal outcome. File
cards show whether the path exists, its size and last activity; pattern watches
also show a bounded log preview.

Armed command and file watches request an agent progress review after ten
minutes without observed output/file activity. Continuously active watches are
still reviewed hourly. The agent must inspect the actual producer, since noisy
logs do not establish real progress, then yield to the same watch again to keep
waiting. Reviews use separate durable receipts, do not consume the three result
continuations, and never extend the original expiry. Old records gain the new
timing without rearming revoked follow-up or replaying missed reviews.

Notification only is the default. When the existing task authorizes follow-up,
the agent sets `resumeOn` (`success`, `failure`, or `complete`) and a short
continuation, then calls `yield_to_watch` with a checkpoint after other useful
work ends. Only yielding arms the follow-up. A native Goal is interrupted and
confirmed stopped before its saved state becomes **waiting for CI**; its
objective is retained, and Codex resumes its native budget instead of setting
a new one. Confirmed waits do not block Harness updates. An unconfirmed stop
keeps the existing Goal hold and downgrades CI to notification only.

For command and file watches, `resumeOn: complete` includes monitoring errors
and expiry, so the agent can diagnose an unresolved task. Explicit cancellation
does not trigger a continuation. GitHub error/expiry semantics are unchanged.

The host reads check runs, commit statuses and workflow runs, including
pagination and current rerun attempts. Empty checks stay pending; completed
results need two matching observations at least a minute apart. A changed PR
revision supersedes its watcher. An armed Goal CI watcher with
`resumeOn: complete` resumes the Goal on supersession so the agent can verify
the intended revision and register a fresh watch if needed. Polls share
identical targets, use conditional requests and serialize GitHub access.
The interval starts at one minute, grows to two after ten minutes and five
after an hour, and respects GitHub rate-limit headers. Expiry defaults to six
hours, with a maximum of 24 hours.

A watcher can start one follow-up, with three automatic continuations allowed
per original user request and only one agent running in each chat at a
time. Different chats can resume independently. Further results offer
**Continue with agent**. No provider switch or paid
fallback occurs. Stop revokes wakeups; new user instructions or changed modes
downgrade them to notifications. Archiving or moving the chat cancels watchers.
Ask and Plan watchers only notify. Current permissions and provider usage gates
still apply when a continuation starts. An interrupted continuation is never
automatically replayed after a restart.

Watcher cards show the watched revision, result, check times, expiry and
follow-up state. While a watch is still running, its card carries a hollow
breathing ring and the sidebar marks the chat **Watching CI**. That mark is
activity, not a request for attention: an approval, a running turn, a usage
stop, or an unread failure takes its place. A model turn hides the card's ring
so the working indicator stays the one live pulse. Finished results still mark
the chat unread independently of model turns. **Cancel watch** stops
monitoring; **Continue with agent** explicitly starts a turn on the watcher's
provider and model in the chat's current mode.

Local cards refresh every five seconds without model calls and flag checks more
than 30 seconds overdue. Follow-up cards show whether work is queued in the chat,
waiting for its provider, running, completed, interrupted or failed. Failed
continuations retain their error and can be continued manually; they are never
automatically replayed after a restart.

## Browser for agents

Every Codex, Claude Code and Cursor chat can drive a browser through one
`browser` tool. Harness checks the action against Playwright's schemas and runs
one Chrome on the host PC. Chats share that Chrome, so a page stays open
between turns. It uses its own
profile in `%LOCALAPPDATA%\AgenticHarness\browser\profile`, separate from your
everyday Chrome: sign in to a site there once and the sign-in persists. Saved
snapshots and screenshots go to `browser\output` beside it. Chrome runs
headless: you watch and use its pages in the Browser panel in the sidebar, and
it never opens a window on your desktop.

Reading the page (snapshot, screenshot, find, console and network listings,
waiting) needs no prompt. Anything that can change a page or leave this PC
(navigating, clicking, typing, filling forms, running page script, uploading a
file, managing tabs) is decided by the automatic reviewer in **Auto-review**,
which asks you only for a managerial choice such as signing in, posting, or
paying. In **Manual**, each of those actions asks for **Allow once**, titled
with the action and its target. Playwright's tool for running arbitrary code on
the host is never offered. Chats share the browser, so their actions run one at
a time; Chrome must be installed. If the browser cannot start, the turn goes on
without it and the work log says why.

### Taking over your computer needs your approval, once per task

Agents browse only in that sidebar browser. They may not drive your own
browser session or desktop apps, send keyboard or mouse input, or capture your
screen unless you approve it. An agent that needs this calls
`request_computer_control`, which always shows **wants to control your
computer** with its reason and apps. Auto-review and Override never answer it.
**Allow for this task** restarts the turn with control enabled until the task
ends; the next message starts without it. **Keep it in the sidebar** declines. In
Goal, an unanswered request declines after 60 seconds. Ask mode cannot request
it.

Codex's own Computer Use, unified Computer Use and Chrome-backed Browser plugins
and its `node_repl` server are switched off for Harness chats unless that
approval is active. Your Codex desktop app and `~/.codex/config.toml` are
unchanged. For every agent, the automatic reviewer declines commands that open
a browser, URL or GUI app, send input, or capture the screen without the
approval. Override skips the reviewer, so there that rule is only an instruction
to the agent; the Codex plugin switch still applies.

## History and changing agents

All chat text, run outcomes, tool activity, review comments, artifacts and decisions
are recorded in SQLite. Search conversations by words, filenames or decisions.
Search results link to the source conversation and retain provider attribution.
Agents can call `history_search`, `history_read`, and `workspace_activity` on demand.
Conversation search retains source links and provider attribution and respects the
conversation's history scope. `history_read` returns four messages at a time,
each capped at 2,000 characters; pass a query for short windows around matches.
Older text remains in the archive.

Project decisions and the former Project Log agent tools/context are retired.
Legacy saved-decision SQLite records remain intact but are not exposed through
APIs, exports, tools, or prompts. The separate Project Log app is Joshua's personal
to-do list; Harness does not read it or append work summaries. Memory Web supplies
agent knowledge through its own tools and context block.

`workspace_activity` lists the other chats working in the same folder.

Memory Web is shared cross-project knowledge that agents read and write. Harness
loads its library from `%USERPROFILE%\Projects\Memory Web` (or `MEMORY_WEB_PATH`)
and offers `memory_search`, `memory_read` and `memory_write` to every provider;
Ask mode allows the first two. Each request also gets a Memory Web block, capped at
about 2,000 characters: the current project's hub note (or a prompt to create one)
and up to three relevant notes. Writes record the provider, model, conversation and
project, and Memory Web commits and pushes its own notes. Harness runs Memory Web's
safe maintenance at startup and daily. If the library is missing, the tools report
it and no block is added.
On a chat's first message the agent is asked to call `rename_chat` with a short
summary title. It works once and never replaces a title you set yourself; you can
still rename any chat from its menu.

In **Connections & usage → Conversation history**, choose **This conversation**,
**This project**, or **All projects** as the history access for new conversations.
The default is **All projects** and is saved in the host's SQLite settings across
browser refreshes and host restarts. Each conversation keeps the scope it was
created with; its footer shows that scope without a selector. Changing the default
does not change existing conversations, reset their native sessions, or delete
their transcripts. Conversations created before this setting retain their scope.

Switching agent in the same chat creates an attributed, bounded text handoff with
recent messages, saved decisions and review comments. Earlier messages remain
searchable. Switching back can resume that provider's own native session and add
the intervening handoff. Codex/Claude/Cursor session IDs are never interchanged.
Very long handoffs are bounded, so ask an agent to read linked older sources when
needed. **Import local conversations** in Connections & usage copies Cursor,
Codex, and Claude transcripts already stored on this PC. A chat lands in the
matching project when its original folder is known, and otherwise under
Imported history. Imported chats keep their provider label and are not resumed
as native sessions. Running the import again skips transcripts already copied.

## Review, files, decisions and terminal

Review shows primary or reference repository Git changes. Select a file, click a
line and save a comment. **Ask for revisions** submits the saved comments to the
selected agent; it waits for a comment save to finish. Comments carry a diff hash,
and saving against a changed diff is rejected so you can refresh it first.

Files lets you search file paths, inspect text and pin artifacts to a conversation.
Artifacts point to current files; they are not immutable file snapshots. Binary
previews and files larger than 2 MiB are not supported. Private configuration
paths, traversal and junction escapes are rejected by the file browser.

Save a project decision with its source conversation. **Flag stale** keeps the
evidence while excluding the note from automatic handoffs. Refresh a decision by
saving a new evidence-backed note; the old flagged note remains inspectable.

**New terminal** in the sidebar opens PowerShell in the selected project as its
own pane, the way a conversation opens. Ctrl-click opens it beside the current
pane. Open terminals are listed under **Terminals** in the sidebar; closing a
pane keeps the shell running, and the **End** button or the sidebar close button
stops it. The Terminal tab in the work panel starts shells in the focused
chat's worktree.

A terminal pane has tabs. **+** in the tab bar adds a PowerShell, Command
Prompt or Git Bash tab to that terminal, in the same folder. The arrow beside
**New terminal** starts a new terminal window with any of those shells. Git Bash
is found the same way as for agent commands (`HARNESS_BASH_PATH`, then the usual
Git for Windows install folders) and starts as a login shell in the project
folder. Each tab is its own
shell and keeps running while hidden or while the pane is closed. Ending a
terminal stops all of its tabs. Up to sixteen tabs can be open in total.
The **Terminals** section of the sidebar folds away, and stays folded after a
reload. A terminal that nobody has run a command in is removed, not kept, when
its pane is closed or replaced; once any tab has had a line submitted, it stays
in the list until you end it.

Select terminal text and use **Ctrl+C** or **Ctrl+Shift+C** to copy it. With no
selection, **Ctrl+C** interrupts the running command. Paste with **Ctrl+V**,
**Ctrl+Shift+V**, **Shift+Insert**, or the terminal's **Paste** button; **Copy**
copies the selection. Input and output use a live connection so typing does
not wait for a separate HTTP response for every key. Reconnecting restores the
saved terminal output; input entered while disconnected is not replayed.

Terminal starts PowerShell in the selected primary project. It continues when
you change panels or disconnect the browser. Close terminals when finished. A
host restart ends terminals; reopen one afterward. Live terminal streams and work
events can contain local code and command output, so treat backups as private.
The terminal library can log `AttachConsole failed` while closing a Windows
console. Its bounded cleanup fallback still exits successfully; this has been
verified. Allow about five seconds for that fallback when stopping the host.

## Private laptop and iPhone access

The host remains bound to loopback. A Cloudflare Tunnel, started and stopped with
the host, publishes it at an HTTPS hostname on the owner's domain. Cloudflare
Access requires the owner to sign in before any request reaches this PC. The app
then verifies the signed Access token on every remote request (issuer, application
audience, expiry and owner email). That verified sign-in is all a remote browser
needs; there is no pairing code. No app is needed on the remote device.

One-time setup on the delivery PC:

1. Install the connector: `winget install Cloudflare.cloudflared`.
2. Run `cloudflared tunnel login` and choose the domain in the browser.
3. In the Cloudflare Zero Trust dashboard, add a self-hosted Access application
   for the chosen hostname, with one Allow policy that includes only the owner's
   email. Copy its **Application Audience (AUD) Tag**.
4. Run `node scripts/remote-setup.mjs --hostname <hostname> --team <team name>
--audience <AUD tag> --email <owner email>`, then restart the host.

Setup creates the tunnel and its DNS record, and refuses to replace an existing
record. Only a hash of the owner email is stored.

The address is shown in **Connections & usage → Remote access** on the delivery
PC. Open that address in any browser (Chrome, laptop, iPhone Safari) and sign in
through Cloudflare Access. The sign-in lasts for the Access application's session
duration, set in the Zero Trust dashboard. Because that sign-in is the only gate,
use an identity provider with two-step verification rather than one-time email
codes. On iPhone, optionally add the page to the Home Screen using Safari's Share
menu.

On the host PC itself, any browser can open `http://127.0.0.1:47831` (or
`localhost`) directly. Requests from this computer need no pairing; tunnel traffic,
which also arrives over loopback, is told apart by its host name and Cloudflare
headers.

The Windows host must remain awake, connected, and running Harness. Browser
disconnects do not cancel work. Event IDs replay missed updates. Retrying the
same submission after a lost response uses its original action ID to avoid a
second turn. An unconfirmed submission is saved in the browser tab's session
storage. After a reload the app checks whether its action was accepted; it either
shows the accepted run or restores the draft with the original action ID. Nothing
is automatically resubmitted. An interrupted turn is never automatically re-executed.

After losing a device, revoke its sessions in the Cloudflare Zero Trust dashboard
and sign it out of the identity provider. Provider account logins are not affected.

The only recurring cost is the owner's domain registration; the Cloudflare
Tunnel and Access plans used are free. The Cloudflare endpoint has not yet been
verified end to end from this host, and physical Windows-laptop and iPhone checks
remain pending. Automated tests cover token validation with locally generated keys;
those results do not substitute for real endpoint or device tests.

## Back up and restore

Choose **Back up workspace** in Connections & usage. It takes a consistent SQLite
snapshot while the host is running, under `%LOCALAPPDATA%\AgenticHarness\backups`.
The saved path appears in the app. Browser pairing capabilities are excluded.
Copy that snapshot and `config.json` to your chosen backup location. This backs
up app history and metadata, not project code or provider-owned native session
files. Continue using Git and your normal file backups for those.

**Export conversation history** downloads readable JSON including messages,
run outcomes, work events, comments, notes and artifact references. Restoring
that JSON file is not implemented; use a SQLite snapshot for a full workspace
restore. Local provider transcripts are copied with **Import local conversations**.

To restore: stop active work and the host, preserve the existing data folder as a
rollback copy, then put the chosen SQLite snapshot at
`%LOCALAPPDATA%\AgenticHarness\workspace.sqlite`. Do not mix it with WAL/SHM files
from another database, then relaunch. Native session resumption
also requires the provider's own saved session to still exist; otherwise use a new
conversation and consult the restored history.

## Codex startup diagnostics

Codex connection attempts write local JSONL records to
`%LOCALAPPDATA%\AgenticHarness\diagnostics\codex-startup.jsonl` (or
`diagnostics/codex-startup.jsonl` inside a custom `HARNESS_DATA_DIR`). A failed
startup includes the log path in its error. Use the attempt ID, UTC time, chat/run
ID when present, launch purpose, executable, working directory and child PID to
find the attempt. Connection checks and permission reviewers are logged too.

Records show spawn and initialize milestones, elapsed time, the configured
timeout, exit status, stdout/stderr byte counts, recent protocol method names,
and a filtered stderr tail. Capture ends at initialization, before any thread
or user prompt is submitted. RPC parameters/results and the child environment
are excluded. Credential/payload lines, HTTP headers and URL details are omitted
from diagnostic text; individual lines and histories are capped.

On failure, Harness also tries a read-only snapshot of that PID's native Codex
startup records in `CODEX_HOME/logs_2.sqlite` (default `~/.codex/logs_2.sqlite`).
It searches at most the latest 20,000 rows and retains at most 40 matching rows
from the startup window, using the same filtering. The snapshot status records
when the native database is absent, incompatible, busy or has no matching rows.
These diagnostics can identify the last startup operation; a silent internal
stall may still need investigation in Codex itself.

The log rotates at 2 MiB with three backups (`.1` through `.3`). Logging failures
report a brief message in `host-errors.log` and do not prevent a connection. This
adds observation only: the 30-second initialization deadline and no-retry behavior
are unchanged. Restart Harness after updating to enable logging in the host.

## Update or stop the host

When Harness runs from a clean Git checkout, changes delivered to its own source
through `land_changes` automatically queue a self restart. An agent working on
that source in Default or Goal mode can also call `restart_harness`. The tool
returns a queued status immediately; finish the turn normally. The update banner
shows preparation, blockers, completion and failures.
During the restart, a modal with an animated progress bar stays visible through
reconnection and any client reload. It closes automatically after the host is
accepting work and the workspace has loaded. Your saved drafts remain in place.

Harness exports the committed revision into a separate runtime, installs its
locked dependencies, builds it and runs the tests without inference. Test files
run one at a time to avoid Windows process contention and intermittent
restart-fixture file locks. The startup supervisor
test allows for cold PowerShell startup while still requiring all retry checks.
After the checks pass, it waits for all chats, queued messages, approvals, live
terminals and host jobs to finish,
then checks five seconds of idle time before switching. Close terminal tabs to
allow an update; waiting never stops work for you. Uncommitted source changes or
a changed source branch also postpone the switch.

An unfinished or unconfirmed Goal blocks the switch even between native turns,
after a provider disconnect, or when its chat is archived or changes modes.
Harness never stops a Goal to apply an update; a continuing Goal can delay it
indefinitely. Confirmed completion, pause, blocking, or usage/budget limits allow
the update after all work settles and a fresh idle interval passes. Saved Goal
sessions from older versions have unconfirmed status until resumed or explicitly
stopped. For an unconfirmed Goal with no live run, send a message to continue or
use **Stop work** to release its hold.

A hidden helper keeps the same Windows session, port and configuration, takes a
private SQLite recovery copy and starts the replacement. Startup must pass its
readiness and revision checks before new work is admitted. A failed startup
restores the previous runtime and database, including browser pairings. Failed
revisions do not retry automatically; an agent can explicitly request another
attempt after fixing the problem. Prepared runtimes, recovery copies and the
helper log are under the data folder (`self-runtimes`, `self-restart-*.sqlite`,
and `self-restart.log`). Keep them private. The launcher preserves the selected
runtime across later starts and waits for an active restart helper.

Self delivery is enabled on the next clean host launch after this feature is
installed. It does not interrupt existing chats to activate itself. Portable and
installed release updates without a source checkout still follow the release
installation procedure below.

Release zips contain a complete runtime and dependencies. Back up first, stop
active work, close terminals and double-click **Stop Harness.vbs**. Extract the
new release and run **Install Harness.vbs**. Data stays in its separate folder.
Then launch the desktop shortcut. Provider CLIs are updated through their own
official distribution; refresh connections afterward.

Advanced commands are optional: `node scripts/launch.mjs --stop` and
`node scripts/launch.mjs --restart` provide graceful host control. Startup errors
are under the data folder in `host-errors.log` and `launcher-errors.log`.
The app does not fetch release updates or include an offline executor,
or cross-machine copy of provider credentials.

## Automatic startup

After building the source checkout or extracting a complete release, open
PowerShell as Administrator in the permanent app folder and run:

```powershell
.\scripts\install-boot-task.ps1
```

This registers and starts **Agentic Harness** in Task Scheduler. It uses the
current Windows account with no stored password, starts 30 seconds after boot,
and also triggers 15 seconds after that account signs in. Concurrent starts
are ignored. The supervisor runs with normal user permissions, permits battery
operation, has no execution time limit, and retries every 30 seconds if the
launcher exits. Task Scheduler also retries a failed supervisor three times.
The task opens no browser window; use the normal shortcut to open Harness.

Harness's coding agents require an interactive Windows desktop. Before sign-in,
the supervisor waits and retries the existing desktop handoff. The host and
agents become available after you sign in, and stay on that desktop session.
The task reuses a healthy host and follows Harness's safe self-restarts.
It reads the existing configuration and data under
`%LOCALAPPDATA%\AgenticHarness`; supervisor output is in `startup.log` there,
alongside the host and launcher logs.

Use a permanent folder, not a chat worktree or a temporary release folder.
Optional `-Root`, `-NodePath`, and `-DataDir` arguments select explicit locations;
the installer prefers the bundled Node runtime and otherwise resolves `node.exe`.
`-NoStart` registers the task without starting it. Reinstalling updates only this
task and saves its previous XML in the data folder. After moving the app or
installing a release in a new version folder, rerun the installer there.

To stop automatic startup and its supervisor, run these in an administrator
PowerShell:

```powershell
Disable-ScheduledTask -TaskName 'Agentic Harness'
Stop-ScheduledTask -TaskName 'Agentic Harness'
```

Stopping the task leaves its detached desktop host running. Once all chats and
terminals are finished, use **Stop Harness.vbs** or
`node scripts/launch.mjs --stop` to stop that host. To remove the startup task,
run `Unregister-ScheduledTask -TaskName 'Agentic Harness' -Confirm:$false`.

# Context and reliability

Open the context meter beneath the composer for context history, continuity
notices, recorded checks, and conversation timing. The 75% and 90% colors describe
capacity; session age and occupancy do not estimate hallucination probability.
At 75% the meter says the conversation costs more included usage because each
turn rereads it, including cached tokens. At 90% it says compaction has not run.
When the provider reports where it compacts, as Claude does, both marks and the
colors are measured against that point, and the meter's details show
**Compacts at**. That warning is about subscription usage, not correctness.
Compaction itself stays the provider's action; this meter does not start it.

Claude Code compacts at a 600k-token window (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`)
instead of near the whole 1M window of its larger models. Codex keeps its own
threshold. Before Claude compacts, Harness asks the summary to keep the
objective, decisions and why, changed files, check results, blockers and the
next step. After either agent compacts a Goal, Harness hands back a checkpoint
built from its own records, with no model call: Goal ID, phases, recent checks,
active watches, any owner wait, branch, HEAD and uncommitted files, and the last
few user messages. Claude receives it as session-start context; Codex receives
it through `thread/inject_items`, and if Codex refuses, the next turn re-sends the
phase block. Claude's own summary is attached to the compaction notice under
**What the compaction kept**.
Task requirements and source correctness remain **Not assessed** in this release.

Compaction, model-session handoffs, and interruptions produce nonblocking notices.
**Mark reviewed** records your acknowledgment; it does not certify retained facts.
Dismissals apply to that occurrence, so a new transition can produce a new notice.

Harness automatically records its direct executions of the project's configured
check command in the chat's working directory. Other completed commands can be
tracked from their step's **Actions** menu or the context panel. A successful exit
is execution evidence, not a judgment of test quality. Native-provider outcomes
remain explicitly provider-reported, and unavailable exit codes stay unknown.

Configured checks capture read-only Git/workspace fingerprints before and after
execution. Freshness refreshes at turn completion, conversation resume, and panel
opening, with concurrent reads coalesced. Comparisons cover HEAD, the index,
working files and nonignored untracked files; ignored configuration, dependencies,
external services, submodules and incomplete reads cannot establish a match.
Landing checks stay attached to their checked commit. Pinning an old command
never associates it with the workspace state at the time it was pinned.

Use **Flag reliability issue** from an assistant message’s hover menu, or from a
work step’s Actions menu, to retain an explicit user report with its source. Resolve or dismiss reports in the panel.
Records and acknowledgments survive reloads and are included in history exports.
They stay local; no analytics, model review calls, automatic test executions,
compaction, or session resets are added by this feature. Active run time includes
provider, tool and approval waits. Imported or interrupted timing is incomplete.

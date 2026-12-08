# Roadmap

What we are building next, in order. Git history holds what was built and how it was verified; the detailed records and known limits up to M2 are in this file at commit `5325ca5`.

## Done

- **M0, foundation.** Secure Electron shell, real PTY terminals that survive renderer reloads, isolated preview, environment and agent lifecycles.
- **M1, runnable workspace.** Import a repository, approve a recipe, create a worktree with leased ports and copied files, run setup, start terminals, agents and the service, see the right preview, stop and archive safely.
- **M2, parallel work and attention.** Status in every row, fixed slots (`Alt 1`–`9`), attention that survives a relaunch, Next. Back, Peek and Later shipped and were removed on 2026-12-08: with Full access agents, seen-on-view and Previous workspace cover them.
- **Usability pass.** Row actions, rename and reorder, outside tools, previous workspace, start from an existing branch.
- **M3, review loop** (2026-12-08). Start, review, send back and ship without leaving Disnodo:
  - Delete a workspace safely.
  - Changes pane with live diffs and counts on the row.
  - One-step new task: a prompt and an agent make the workspace and start it.
  - Line comments sent to the agent as a review; mark reviewed; discard a file.
  - Commit, push and open a PR through `gh`; PR state on the row; archive or delete after merge.
  - **Multi-provider agents:** 13 CLIs from one registry (`src/shared/agents.ts`). Claude Code and Codex report status natively; the rest launch, take a prompt and get basic status. Adding one is a table entry.
  - **Console look:** floating panels, five theme families that colour the UI, terminal and diff syntax together, accent, fonts and density. Every palette is contrast-checked in a test. The Graphite and Timetable looks are gone.
  - Not done: the same prompt to two agents. It moves to M4.
- **After M3** (2026-12-08). Agents delegate to other agents with the `disnodo` command (#43). Projects from a folder, a Git URL, GitHub or a new repository. Attention simplified: a result clears once seen, Later, Back, Peek, claims and the quiet indicator went, and Previous workspace is the one way back. The side panel inspects the agent's work in Changes, Files and Preview, and Preview became a small local browser.

## M4: daily driver

Goal: the owner does a full week of real work in Disnodo instead of T3, and stays. The order below is a bet; the friction log from that week reorders it.

Disnodo keeps each agent's real TUI as the session, for any of 13 CLIs, and ties review to the running app. M4 builds on that rather than copying a chat UI. It closes the gaps that make the owner leave: starting work without watching it, picking a session up again after a quit, and providers that misbehave.

1. **Daily use.** Run the owner's week in Disnodo and keep a friction log. Each entry names the task, what got in the way and what the owner did instead. The log, not this list, decides what comes next.
2. **Agent delegation.** Shipped in #43: an agent runs `disnodo new`, `list`, `show`, `send` and `wait` to start agents in new workspaces and follow them, and a terminal reaches only what it delegated. Still to do:
   - Validated on 2026-12-08 with real Claude Code 2.1.339 and Codex 0.174 through the e2e harness: `new`, `wait`, a follow-up `send` and a second `wait`. Folder-trust prompts need the developer, in the delegate's terminal. Untested in the packaged app.
   - Keep `disnodo list` across a restart. Today the delegates stay in the sidebar, but the command forgets them.
   - Start a task in the background from the UI and stay where you are.
   - Send one prompt to several agents, each in its own workspace, compare them in Changes, keep one and archive the rest.
   - A failing check's log or a PR review comment goes to the agent in one action, through the existing review pipe.
3. **Session resumption.** Claude Code and Codex sessions from an earlier run resume in one action, in their workspace, through the provider's own resume ([docs](docs/terminal-sessions.md#what-a-session-leaves-when-the-app-ends)). Still to do: other providers' resume where they have one, and a handoff where they have none (item 5).
4. **Provider reliability.**
   - Native status through hooks for the providers that offer them: Gemini, OpenCode and Cursor first.
   - A provider line in Settings: found, version, and the command it runs.
   - A by-hand smoke script against the real CLIs, run with consent.
5. **Lightweight handoff, when needed.** Hand a task to another agent, of the same provider or another one, with a short note: the objective, what is done, what is left and open questions. The developer reads and edits it before the receiving agent sees it, and it travels as a plain prompt, so every provider takes it. Disnodo extracts nothing automatically yet. `PRODUCT.md` keeps the wider ambition and its limits.
6. **UX refinement.** Fix what the week trips over first. Known candidates: optional desktop notifications when an agent waits or finishes while the window is in the background, which never take focus or change the view; follow-ups typed under the agent's terminal, queued until it is idle; prompts recalled with Up; speed budgets for cold start, workspace switch and terminal echo; importing VS Code and Ghostty themes through the same contrast checks.
7. **Distribution.** Signed builds on GitHub Releases with in-app updates. Publishing needs the owner's go-ahead.

Not in M4: a chat UI that replaces the terminal; approve or deny cards that answer the TUI (the row and Next already name the request, and the agent's own prompt answers it); automatic checkpoints at each turn; context extracted automatically from a session; remote or mobile access; plugins and UI templates; a lead agent that plans for workers.

## Later

Driven by friction met in daily use, not by this list: approval cards, turn checkpoints, richer context portability, remote execution, a live session brief, persistent runtimes, the polish list in `PRODUCT.md`.

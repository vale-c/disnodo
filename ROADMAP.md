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

## M4: daily driver

Goal: the owner does a full week of real work in Disnodo instead of T3, and stays. The order below is a bet; the friction log from that week reorders it.

What T3 does better today: a composer that queues and steers follow-ups, approvals you answer with a button, per-turn diffs you can undo, and an app that updates itself. What Disnodo can do that T3, Orca and Zeron cannot: keep the agent's real TUI as the session for any of 13 CLIs, tie review to the running app and its checks, and stay fast. M4 closes the gaps on those terms rather than by copying a chat UI.

1. **Projects in one step.** Add a local folder or clone a GitHub URL from the same picker.
2. **Composer over the live session.** A composer under each agent terminal that types into the TUI:
   - Queue a follow-up until the agent is idle, or send it now.
   - Up-arrow recalls earlier prompts.
   - Attach a file, a diff selection or a terminal selection as a reference.
   - Ctrl+Enter starts a task in the background and leaves you where you are.
3. **Approvals and notifications.** When an agent waits on you, show a desktop notification and an approve or deny card that answers the TUI. Native for Claude Code and Codex; other agents fall back to idle detection, labelled as a guess.
4. **Fan-out.** Send one prompt to several agents, each in its own workspace, and compare them in the Changes pane. Promote one and archive the rest.
5. **Turn checkpoints.** Snapshot the worktree at each turn boundary an agent reports. The Changes pane shows "this turn", and a turn can be reverted.
6. **Checks back to the agent.** A failing check's log or a PR review comment goes to the agent in one action, through the existing review pipe.
7. **Real-provider reliability.**
   - Native status through hooks for each provider that offers them: Gemini, OpenCode and Cursor first.
   - A provider line in Settings: found, version, and the command it runs.
   - A by-hand smoke script against the real CLIs, run with consent.
8. **Speed budgets.** Cold start, workspace switch and terminal echo are measured in CI against written budgets. A regression fails the build.
9. **Distribution.** Signed builds on GitHub Releases with in-app updates. Publishing needs the owner's go-ahead.
10. **Customization, next.** Import VS Code and Ghostty themes through the same contrast checks. Keybindings come only if the week asks for them.

Not in M4: a chat UI that replaces the terminal, remote or mobile access, plugins and UI templates, mid-task provider handoff, a lead agent that plans for workers.

## Later

Driven by friction met in daily use, not by this list: remote execution, a live session brief, handing a task from one agent to another, persistent runtimes, the polish list in `PRODUCT.md`.

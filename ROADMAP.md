# Roadmap

What we build next, in order. Git history and pull requests record what shipped.

## Now: a daily driver

The goal is for the owner to do a full week of real work in Disnodo and keep using it. The order below is a bet. The friction log from that week reorders it.

Disnodo keeps each agent's own interactive program as the session and ties review to the running app. The next work closes the gaps that make a developer leave: starting work without watching it, picking a session up again after a quit, and providers that misbehave.

1. **Daily use.** Run the owner's week in Disnodo and keep a friction log. Each entry names the task, what got in the way and what the owner did instead. The log decides what comes next, not this list.
2. **Visual feedback from the running app.** Point at an element in Preview and tell the agent what is wrong with it. The agent gets the element, its context and the developer's words in one action, through the same path as review comments. This is the shortest path from a problem noticed in the running app to the agent, so it must be excellent.
3. **Delegation.**
	- `disnodo list` remembers delegates across a restart. Each delegate stays owned by the session that started it, and a resumed session reaches its delegates only when the provider's resume identifies that exact session.
	- Send one prompt to several agents, each in its own workspace. Compare them in Changes, keep one and archive the rest.
	- Send a failing check's log or a pull request review comment to the agent in one action, through the existing review path.
4. **Session resumption for more providers.** Claude Code and Codex resume after a quit. Add the provider's own resume for other agents that have one, and a handoff (item 6) for those that do not.
5. **Provider reliability.**
	- Native status through hooks for the providers that offer them: Gemini CLI, OpenCode and Cursor Agent first.
	- A line for each provider in Settings: found or not, its version and the command it runs.
	- A smoke script against the real CLIs, run by hand with consent.
6. **Lightweight handoff.** Hand a task to another agent, of the same provider or another one, with a short note: the objective, what is done, what is left and the open questions. The developer reads and edits the note before the receiving agent sees it. It travels as a plain prompt, so every provider takes it. Disnodo extracts nothing from the session. `PRODUCT.md` describes the wider idea and its limits.
7. **Refinement.** Fix what the week trips over first. Known candidates:
	- Follow-ups typed under the agent's terminal, queued until the agent is idle.
	- Earlier prompts recalled with the Up key.
	- Speed budgets for cold start, workspace switch and terminal echo.
	- VS Code and Ghostty themes imported through the same contrast checks.
8. **Distribution.** Signed builds for Linux, macOS and Windows on GitHub Releases, with in-app updates. A release needs the owner's go-ahead.

Not planned for this stage:

- A chat UI that replaces the terminal.
- Approve and deny cards that answer the agent's prompt. The row and Next already name the request, and the agent's own prompt answers it.
- Automatic checkpoints at each turn.
- Context extracted automatically from a session.
- Remote or mobile access. The next architectural direction covers remote execution.
- Plugins and UI templates.
- A lead agent that plans for worker agents.

## Next architectural direction: a persistent runtime, then SSH

This is a proposal, pending a feasibility check. It starts once the work above is stable.

1. **A persistent local runtime.** Terminals and agents keep running through a quit, a crash or an update. The local runtime must be worth having on its own before anything builds on it. First check whether the terminal host can be extracted step by step, with little change to the renderer and IPC. Compare that with simpler alternatives and with how other ADEs do it. No broad rewrite.
2. **Remote execution over SSH.** Workspaces run on another machine through the system `ssh`, with strict host verification and no stored credentials.

## Later

Friction met in daily use decides this list: approval cards, turn checkpoints, richer context portability, a live session brief and the polish list in `PRODUCT.md`.

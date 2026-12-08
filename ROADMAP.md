# Roadmap

What we build next, in order. Git history and pull requests record what shipped.

## Now: a daily driver

The goal is for the owner to do a full week of real work in Disnodo and keep using it. The order below is a bet. The friction log from that week reorders it.

Disnodo keeps each agent's own interactive program as the session and ties review to the running app. The next work closes the gaps that make a developer leave: starting work without watching it, picking a session up again after a quit, and providers that misbehave.

1. **Daily use.** Run the owner's week in Disnodo and keep a friction log. Each entry names the task, what got in the way and what the owner did instead. The log decides what comes next, not this list.
2. **Delegation.**
	- `disnodo list` remembers delegates across a restart. Today the delegates stay in the sidebar, but the command forgets them.
	- Start a task in the background from the UI and stay where you are.
	- Send one prompt to several agents, each in its own workspace. Compare them in Changes, keep one and archive the rest.
	- Send a failing check's log or a pull request review comment to the agent in one action, through the existing review path.
3. **Session resumption for more providers.** Claude Code and Codex resume after a quit. Add the provider's own resume for other agents that have one, and a handoff (item 5) for those that do not.
4. **Provider reliability.**
	- Native status through hooks for the providers that offer them: Gemini CLI, OpenCode and Cursor Agent first.
	- A line for each provider in Settings: found or not, its version and the command it runs.
	- A smoke script against the real CLIs, run by hand with consent.
5. **Lightweight handoff.** Hand a task to another agent, of the same provider or another one, with a short note: the objective, what is done, what is left and the open questions. The developer reads and edits the note before the receiving agent sees it. It travels as a plain prompt, so every provider takes it. Disnodo extracts nothing from the session. `PRODUCT.md` describes the wider idea and its limits.
6. **Refinement.** Fix what the week trips over first. Known candidates:
	- Follow-ups typed under the agent's terminal, queued until the agent is idle.
	- Earlier prompts recalled with the Up key.
	- Speed budgets for cold start, workspace switch and terminal echo.
	- VS Code and Ghostty themes imported through the same contrast checks.
7. **Distribution.** Signed builds for Linux, macOS and Windows on GitHub Releases, with in-app updates. A release needs the owner's go-ahead.

Not planned for this stage:

- A chat UI that replaces the terminal.
- Approve and deny cards that answer the agent's prompt. The row and Next already name the request, and the agent's own prompt answers it.
- Automatic checkpoints at each turn.
- Context extracted automatically from a session.
- Remote or mobile access.
- Plugins and UI templates.
- A lead agent that plans for worker agents.

## Later

Friction met in daily use decides this list: approval cards, turn checkpoints, richer context portability, remote execution, a live session brief, runtimes that outlive the app and the polish list in `PRODUCT.md`.

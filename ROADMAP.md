# Roadmap

What we build next, in order. Git history and pull requests record what shipped.

## Now: a daily driver

The goal is for the owner to do a full week of real work in Disnodo and keep using it. The order below is a bet. The friction log from that week reorders it.

Disnodo keeps each agent's own interactive program as the session and ties review to the running app. The next work comes from real use: reliability of the integrations that exist and refinement of what the week trips over, before more breadth.

Shipped in this stage, for orientation: visual element inspection with screenshot and DOM context, page console errors, failed checks and pull request reviews sent to the agent, best-of-N attempts, an editable cross-provider handoff, a follow-up queue with prompt history, provider diagnostics in Settings, a package-manager diagnostic, Codex resumption by its own id, and Linux x64 and arm64 packages built and smoke-tested in CI. Every message Disnodo types into an agent passes one guard in main that refuses an ended or blocked agent.

1. **Daily use.** Run the owner's week in Disnodo, from the Linux arm64 AppImage, and keep a friction log. Each entry names the task, what got in the way and what the owner did instead. The log decides what comes next, not this list.
2. **Integration reliability.** Real usage over breadth:
	- A smoke script against the real CLIs, run by hand with consent: launch, status, resume, delegation, handoff and the follow-up queue.
	- macOS arm64: the manual validation workflow passes most specs; issue #63 lists what remains before any support claim.
3. **UX refinement.** Fix what the week trips over first. Known candidates:
	- Speed budgets for cold start, workspace switch and terminal echo.
	- The agent list in the handoff composer wraps when many agents are installed.
	- VS Code and Ghostty themes imported through the same contrast checks.
4. **Provider coverage.** Native status through hooks for Gemini CLI, OpenCode and Cursor Agent, and their own resume where they have one. After reliability, not before.
5. **Distribution.** Signed and notarized builds for Linux, macOS and Windows on GitHub Releases, with in-app updates. Tags already build a draft release; publishing needs the owner's go-ahead.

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

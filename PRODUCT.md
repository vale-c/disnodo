# Product

Disnodo is for developers who start, run and review work with coding agents throughout the day. The core loop is to start a task, inspect what changed, try the result and send feedback in context. That loop should work as well for one agent and one task as it does for several in parallel.

## Principles

- **Surface what needs judgment.** Show when an agent needs input or has work ready to inspect. Keep task order and keyboard focus stable.
- **Organize around tasks.** A task keeps its files and conversations when an agent stops or changes. Project tasks use Git worktrees. A task can also start in an empty folder.
- **Keep verification close.** Put the running app, its logs and the diff beside the terminal. Let the developer send feedback from the evidence they are already looking at.
- **Use the developer’s tools.** Launch agents in real terminals, keep the files portable, and offer a way into the developer’s own editor.
- **Make daily use comfortable.** Keep switching and typing responsive, make controls accessible, and apply appearance choices consistently across the interface, terminal and code.

Improve this loop where daily use shows friction. Each addition should earn its upkeep.

## Scope

Disnodo is a local desktop app with a terminal for each conversation and a file editor for quick fixes. Its core workflow runs without a Disnodo account or cloud service. The developer directs and verifies the work, and each agent CLI controls its own permissions. Task isolation keeps working directories apart.

Agent delegation, agent comparison, queued follow-ups and sending pull request review or checks to an agent remain retired. Revisit them only with evidence from daily use and the maintainer’s approval.

Remote tasks are a future direction. They would use the system SSH client with strict host verification and keep credentials with the client.

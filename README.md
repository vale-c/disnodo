<p align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="Disnodo logo">
</p>

<h1 align="center">Disnodo</h1>

<p align="center">
  An open-source, local-first agentic development environment.
</p>

Disnodo is a desktop app for software work with coding agents. Its goal is one window where you start a task, let an agent work in a real terminal, check the running app, and send feedback, without losing your place. You choose the agent. Your files, Git history, and tools stay on your machine.

> [!NOTE]
> Disnodo is at its first milestone. It has no releases, so you run it from source. It is tested on Linux only.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a terminal list on the left, a bash session showing the project's Git log in the middle, and a local preview of a web app on the right">
  </picture>
</p>

## What works today

The desktop shell is complete. It has these parts:

- **Terminals.** Each terminal runs a real shell in a PTY. Shells keep running when the window reloads or its renderer crashes. Disnodo asks before it closes a terminal or quits while a job is still running.
- **Preview.** A browser pane shows a local web app served by Vite, with hot reload and developer tools. The preview can load only loopback addresses. It has no access to Node, the app, popups, or device permissions.
- **Command palette.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> to search every command and its shortcut.
- **Layout.** You can resize the sidebar, the terminal, and the preview, or hide the sidebar and the preview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/palette-dark.png">
    <img src=".github/readme/palette-light.png" width="80%" alt="The Disnodo command palette open over the workspace, listing terminal, sidebar, and preview commands with their keyboard shortcuts">
  </picture>
</p>

The preview shows a bundled fixture app for now. Previews of your own projects arrive with workspaces.

## What comes next

The next milestones add these features, in this order:

1. Workspaces. Each task gets its own Git worktree, ports, setup commands, and dev server.
2. Agent sessions. Claude Code, Codex, and other terminal agents run inside a workspace. Disnodo shows whether each agent is working, waiting for you, or done.
3. Parallel work. You switch between workspaces and see which ones need you.
4. Review. You see changed files, diffs, the right preview, and check results next to the agent that made them.

[`ROADMAP.md`](ROADMAP.md) has the acceptance gates for each milestone and the current checkpoint.

## Run from source

You need Node.js 22.12 or later and pnpm 10. On Linux, `pnpm install` compiles `node-pty`, so you also need Python, `make`, and a C++ compiler.

1. Clone the repository and install dependencies:

	```sh
	git clone https://github.com/vale-c/disnodo.git
	cd disnodo
	pnpm install
	```

2. Start the app in development mode:

	```sh
	pnpm dev
	```

The terminal opens in your home directory. To open it in another directory, set `DISNODO_WORKSPACE` to that path before you run `pnpm dev`.

## Development

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the app with hot reload. |
| `pnpm check` | Runs type-check, lint, format check, and unit tests. |
| `pnpm test:e2e` | Builds the app and runs the Playwright end-to-end tests in headless Electron. |
| `pnpm package` | Builds an installable app into `release/`. |
| `pnpm screenshots` | Regenerates the images in this README. |

Read [`AGENTS.md`](AGENTS.md) before you contribute. It covers how work is planned, tested, and reviewed in this repository.

## Design documents

- [`VISION.md`](VISION.md) explains why Disnodo exists and the principles behind it.
- [`PRODUCT.md`](PRODUCT.md) describes the target workflows and what is out of scope.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) records the technical decisions and the security rules.
- [`DESIGN.md`](DESIGN.md) describes the interaction model and the visual standards.

## License

[MIT](LICENSE)

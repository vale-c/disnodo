<p align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="Disnodo logo">
</p>

<h1 align="center">Disnodo</h1>

<p align="center">
  An open-source, local-first agentic development environment.
</p>

Disnodo is a desktop app for software work with coding agents. Its goal is one window where you start a task, let an agent work in a real terminal, check the running app, and send feedback, without losing your place. You choose the agent. Your files, Git history, and tools stay on your machine.

> [!NOTE]
> Disnodo is early. It has no releases, so you run it from source. It is tested on Linux only.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a project and its running workspace in the sidebar, a bash session in the workspace showing the Git log in the middle, and the workspace's web app previewed on the right">
  </picture>
</p>

## What works today

- **Workspaces.** Add any Git repository. Each workspace gets its own worktree and branch, a new branch or a local one you already have, a block of ports, copies of the untracked files you choose, such as `.env.local`, and its own dev server. Disnodo suggests how the project installs and runs, and nothing runs until you approve that recipe.
- **Changes, files and preview.** The panel beside the terminal opens on what the agent changed, with its files a tab away and the running app in Preview. It remembers the view you chose last. Preview is a small local browser, with back, forward, reload and an address field: type `5173` or `localhost:3000/settings` to look at any server running on your machine, recipe or not. By default it shows the page that the workspace's own server serves, even when the server ignores `PORT`. Each workspace has its own cookies and storage. The preview can load only loopback addresses, and it has no access to Node, the app, popups, or device permissions.
- **Terminals and agents.** Terminals, Claude Code, and Codex start in the workspace with the tools your login shell finds. Shells keep running when the window reloads. What an agent finished, and whether it was still working or waiting, outlives a quit or a crash until you close it. Each workspace row in the sidebar says whether an agent is working, waiting for you, or has a result, and names what it wants, such as approve or answer. A status report from a program you started by hand shows nothing. A result clears once you look at its terminal. The header above the terminal counts the requests that wait. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> goes to the next one, and <kbd>Alt</kbd>+<kbd>0</kbd> returns to the workspace you left.
- **Delegation.** An agent in a Disnodo terminal can hand work to other agents with the `disnodo` command: `disnodo new "Login fix" fix the login form` creates a workspace and starts an agent on the task, and `list`, `show`, `send` and `wait` follow it and answer it. Tell your agent to run `disnodo help`. Each delegate is an ordinary workspace in the sidebar, with its own agent's terminal, so you watch and answer it as you would any other. A terminal reaches only the work it delegated.
- **Safe stop and archive.** Stop ends everything the server started. Archive asks before it ends a running job and keeps the worktree, the branch, and every file. After a crash or a relaunch, nothing starts by itself.
- **Command palette.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> to search every command and its shortcut.
- **Actions at the row.** Right-click a project, a workspace, or a session for what you can do to it, such as copying a workspace's path or its branch name. The palette offers the same actions under the same names. After an archive, a notice offers to restore the workspace.
- **Names and order.** Rename a workspace or a terminal in its row: <kbd>Enter</kbd> keeps the new name and <kbd>Esc</kbd> keeps the old one. A workspace's branch and folder keep theirs. Move a workspace up or down in its project, and its number key follows. A project with no workspaces, or whose folder is gone, can be forgotten, which changes no file.
- **Outside tools.** <kbd>Ctrl</kbd>+click a link in a terminal to open it in your browser (<kbd>Cmd</kbd>+click on macOS). Hover first to see where it leads. Open a running workspace's page in your browser, or its folder in your editor, from its row's menu or the palette. Disnodo offers the editors it finds on your PATH and remembers the one you use.
- **Getting around.** <kbd>Alt</kbd>+<kbd>1</kbd> to <kbd>9</kbd> go to the workspaces in sidebar order, and <kbd>Alt</kbd>+<kbd>0</kbd> returns to the workspace you were in before (<kbd>Cmd</kbd> on macOS). The window reopens with the size and place it had.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/palette-dark.png">
    <img src=".github/readme/palette-light.png" width="80%" alt="The Disnodo command palette open over a workspace, listing workspace, terminal, run pane, and agent commands with their keyboard shortcuts">
  </picture>
</p>

## What comes next

The next milestones add these features, in this order:

1. Review. You see changed files, diffs, the right preview, and check results next to the agent that made them.
2. Daily-use hardening, guided by measured friction in real projects.

[`ROADMAP.md`](ROADMAP.md) has what we are building next.

## Run from source

You need Node.js 22.12 or later and pnpm 10. On Linux, `pnpm install` compiles `node-pty`, so you also need Python, `make`, and a C++ compiler.

1. Clone the repository and install dependencies:

	```sh
	git clone https://github.com/vale-c/disnodo.git
	cd disnodo
	pnpm install
	```

2. Build the app and start it:

	```sh
	pnpm start
	```

	This is the app to use day to day. It runs the production build from `out/`, without a dev server or hot reload. `pnpm dev`, `pnpm build` and the test scripts all rewrite `out/`, so run the daily app from one checkout and work on Disnodo in another, such as a Git worktree.

To work on Disnodo itself, run `pnpm dev`. It keeps its own state and worktrees, apart from `pnpm start`, so both can run at once and a development build never changes the state of the app you use. On Linux, `pnpm start` keeps its state in `~/.config/Disnodo` and `pnpm dev` in `~/.config/Disnodo Dev`.

To add a project, choose any folder in a Git repository, from the first screen or with the **Add project** button in the sidebar. Disnodo creates workspaces in `~/.disnodo/workspaces/<project>/<branch>` (`~/.disnodo/dev-workspaces` under `pnpm dev`) and keeps the project's recipe in `.disnodo/environment.json` in the repository's main folder. [`docs/workspaces.md`](docs/workspaces.md) explains what each step does and what survives a quit or a crash.

## Development

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the app with hot reload, on its own state. |
| `pnpm start` | Builds the app and runs the production build. |
| `pnpm check` | Runs type-check, lint, format check, and unit tests. |
| `pnpm test:smoke` | Builds the app and runs the end-to-end tests tagged `@smoke`: a project through a worktree, its terminal and service, stop, archive and restore, a relaunch after a crash, and a clean quit. It takes about 15 seconds. |
| `pnpm test:e2e` | Builds the app and runs every Playwright end-to-end test in headless Electron. |
| `pnpm package` | Builds an installable app into `release/`. |
| `pnpm test:package` | Builds the unpacked app and checks that it runs a real shell. |
| `pnpm screenshots` | Regenerates the images in this README. |

Read [`AGENTS.md`](AGENTS.md) before you contribute. It covers how work is planned, tested, and reviewed in this repository.

## Design documents

- [`VISION.md`](VISION.md) explains why Disnodo exists and the principles behind it.
- [`PRODUCT.md`](PRODUCT.md) describes the target workflows and what is out of scope.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) records the technical decisions and the security rules.
- [`DESIGN.md`](DESIGN.md) describes the interaction model and the visual standards.

## License

[MIT](LICENSE)

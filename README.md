<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

<p align="center">
  An open-source, local-first agentic development environment.
</p>

Disnodo is a desktop app for software work with coding agents. Its goal is one window where you start a task, let an agent work in a real terminal, check the running app, and send feedback, without losing your place. You choose the agent. Your files, Git history, and tools stay on your machine.

> [!NOTE]
> Disnodo is early. It has no releases, so you run it from source. It is tested on Linux only.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a project and its running workspace in the sidebar, a bash session showing the Git log, and the workspace's web app in the Preview tab of the side panel">
  </picture>
</p>

## What works today

- **Projects and workspaces.** Add a project from a local folder, a Git URL, a GitHub `owner/repo` or a new repository. Each workspace gets its own worktree and branch, a new branch or a local one you already have, a block of ports, copies of the untracked files you choose, such as `.env.local`, and its own dev server. Disnodo suggests how the project installs and runs, and nothing runs until you approve that recipe.
- **A task in one step.** Write a prompt, pick an agent and a branch, and Start makes the workspace and starts the agent on it.
- **Thirteen agents, one terminal.** Claude Code, Codex, Gemini CLI, Cursor Agent, OpenCode, GitHub Copilot and seven more run as their own interactive programs in a real terminal, with the tools your login shell finds. Disnodo offers the ones on your PATH. Shells keep running when the window reloads.
- **Attention.** Claude Code and Codex report their status, so each workspace row says whether its agent is working, waiting for you or has a result, and names what it wants, such as approve or answer. A status report from a program you started by hand shows nothing. A result clears once you look at its terminal, and what an agent finished outlives a quit or a crash until you close it. The header above the terminal counts the requests that wait. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> goes to the next one.
- **Delegation.** An agent in a Disnodo terminal can hand work to other agents with the `disnodo` command: `disnodo new "Login fix" fix the login form` creates a workspace and starts an agent on the task, and `list`, `show`, `send` and `wait` follow it and answer it. Tell your agent to run `disnodo help`. Each delegate is an ordinary workspace in the sidebar, with its own agent's terminal, so you watch and answer it as you would any other. A terminal reaches only the work it delegated. It is off on Windows.
- **Changes, files and preview.** The panel beside the terminal opens on what the agent changed, with the workspace's files a tab away and the running app in Preview. It remembers the view you chose last.
  - **Changes** shows live diffs. Comment on lines and send the comments to the agent as a review, mark a file reviewed, or discard one file's changes. Commit, push and open a pull request through `gh`. The row shows the pull request's state, and once it merges Disnodo offers to archive or delete the workspace.
  - **Files** is a read-only tree of the checkout with a reader for each file.
  - **Preview** is a small local browser, with back, forward, reload and an address field: type `5173` or `localhost:3000/settings` to look at any server running on your machine, recipe or not. By default it shows the page that the workspace's own server serves, even when the server ignores `PORT`. Each workspace has its own cookies and storage. The preview can load only loopback addresses, and it has no access to Node, the app, popups, or device permissions.
- **Safe stop, archive and delete.** Stop ends everything the server started. Archive asks before it ends a running job and keeps the worktree, the branch, and every file. Delete removes the worktree only after it names any work that would be lost. After a crash or a relaunch, nothing starts by itself.
- **Your look.** Five theme families colour the interface, the terminal and diff syntax together, with an accent, fonts and density to taste. Every palette is contrast-checked. Settings also hold the default agent, each agent's arguments and your editor.
- **Command palette and row actions.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> to search every command and its shortcut. Right-click a project, a workspace, or a session for what you can do to it, such as renaming, reordering, or copying a path or branch name. The palette offers the same actions under the same names.
- **Outside tools.** <kbd>Ctrl</kbd>+click a link in a terminal to open it in your browser (<kbd>Cmd</kbd>+click on macOS). Open a workspace's page in your browser, or its folder in an editor Disnodo found on your PATH, from its row's menu or the palette.
- **Getting around.** <kbd>Alt</kbd>+<kbd>1</kbd> to <kbd>9</kbd> go to the workspaces in sidebar order, and <kbd>Alt</kbd>+<kbd>0</kbd> returns to the workspace you were in before (<kbd>Cmd</kbd> on macOS). The window reopens with the size and place it had.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/changes-dark.png">
    <img src=".github/readme/changes-light.png" width="100%" alt="A workspace's Changes view beside its terminal, showing two changed files with their diffs, Discard and Reviewed on each, and Commit and push above them">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/palette-dark.png">
    <img src=".github/readme/palette-light.png" width="80%" alt="The Disnodo command palette open over a workspace, listing workspace, terminal, preview and agent commands with their keyboard shortcuts">
  </picture>
</p>

## What comes next

M4 makes Disnodo a daily driver: a week of real work in it, delegating to agents in the background, resuming sessions after a quit, dependable providers, and the refinements that week asks for. [`ROADMAP.md`](ROADMAP.md) has the order.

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

To add a project, use the first screen or the **Add project** button in the sidebar. Disnodo creates workspaces in `~/.disnodo/workspaces/<project>/<branch>` (`~/.disnodo/dev-workspaces` under `pnpm dev`) and keeps the project's recipe in `.disnodo/environment.json` in the repository's main folder. [`docs/workspaces.md`](docs/workspaces.md) explains what each step does and what survives a quit or a crash.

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

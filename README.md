<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

<p align="center">
  An open-source, local-first agentic development environment.
</p>

Disnodo is a desktop app for software work with coding agents. In one window you start a task, let an agent work in a real terminal, check the running app and send feedback. You choose the agent. Your files, Git history and tools stay on your machine.

> [!NOTE]
> Disnodo is early and has no published release, so you run it from source. It is tested on Linux, the only supported platform. A workflow run by hand builds and tests it on macOS arm64, but that does not make macOS supported. Windows is untested.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a project and its running workspace in the sidebar, a bash session showing the Git log, and the workspace's web app in the Browser tab of the dock">
  </picture>
</p>

## Features

- **Projects and workspaces.** Add a project from a local folder, a Git URL, a GitHub `owner/repo` or a new repository. Each workspace gets its own worktree and branch, a new branch or a local one you already have, a block of ports, copies of the untracked files you choose, such as `.env.local`, and its own dev server. **Run**, in the terminal's header, starts the workspace's dev server and then shows where it runs, with **Stop** beside it. The first time, Disnodo suggests how the project installs and runs, or your agent writes it, and nothing runs until you approve that recipe.
- **A task in one step.** Write a prompt, pick an agent and a branch, and Start makes the workspace and starts the agent on it. <kbd>Alt</kbd>+<kbd>Enter</kbd> (<kbd>⌥</kbd>+<kbd>Enter</kbd> on macOS), or **Start in background** in the palette, does the same and leaves you where you were, with a notice that opens the new workspace.
- **Thirteen agents, one terminal.** Claude Code, Codex, Gemini CLI, Cursor Agent, OpenCode, GitHub Copilot and seven more run as their own interactive programs in a real terminal, with the tools your login shell finds. Disnodo offers the ones on your PATH. Shells keep running when the window reloads. After a quit, a Claude Code or Codex session offers **Resume**, which continues the conversation through the provider's own resume.
- **Attention.** Claude Code and Codex report their status, so each workspace row says whether its agent is working, waiting for you or has a result, and names what it wants, such as approve or answer. A status report from a program you started by hand shows nothing. A result clears once you look at its terminal, and what an agent finished outlives a quit or a crash until you close it. The header above the terminal counts the requests that wait. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> goes to the next one. Optional desktop notifications tell you when an agent waits or finishes while the window is in the background. They never take focus.
- **Delegation.** An agent in a Disnodo terminal can hand work to other agents with the `disnodo` command. `disnodo new "Login fix" fix the login form` creates a workspace and starts an agent on the task, and `list`, `show`, `send` and `wait` follow and answer it. Tell your agent to run `disnodo help`. Each delegate is an ordinary workspace in the sidebar, so you watch and answer it as you would any other. A terminal reaches only the work its own session delegated, and after a restart, resuming that Claude Code session reaches it again. Delegation is off on Windows.
- **Changes, files and a browser.** The dock beside the terminal has four tools: **Changes**, **Files**, **Browser** and **Terminal**. It appears beside a workspace, not beside the form for a new task. A workspace's dock first lists its tools with what each would show, and then remembers the one you chose.
  - **Changes** shows live diffs. Comment on lines and send the comments to the agent as a review, mark a file reviewed, or discard one file's changes. Commit, push and open a pull request through `gh`. The row shows the pull request's state, and once it merges Disnodo offers to archive or delete the workspace.
  - **Files** is a tree of the checkout. Open a file to read it or make a quick edit by hand, with highlighting, search and undo, and save it with Ctrl+S (⌘S on macOS). While you have unsaved edits, a write by an agent never gets overwritten: Disnodo shows that the file changed on disk and lets you keep the disk version or your own. Unsaved edits survive leaving the file, and quitting asks before it loses them. For more than a quick fix, open the workspace in your own editor.
  - **Browser** is a small local browser, with back, forward, reload and an address field: type `5173` or `localhost:3000/settings` to look at any server running on your machine, recipe or not. While it has no page, it lists the servers you or an agent started in the workspace's terminals, so a click opens one. By default it shows the page that the workspace's own server serves, even when the server ignores `PORT`. A width menu shows the page at mobile, tablet or desktop width. Its row counts the page's console errors, uncaught exceptions and failed loads. Open the count to read them, clear them or send them to the agent. Each workspace has its own cookies and storage. The preview can load only loopback addresses, and it has no access to Node, the app, popups, or device permissions.
  - **Terminal** is a second shell in the workspace, beside the agent, for a dev server or a quick command. Opening the tab starts it, and it keeps running while you look at another tool. The sidebar lists it as in the dock.
- **Safe stop, archive and delete.** Stop ends everything the service started. Archive asks before it ends a running job and keeps the worktree, the branch, and every file. Delete removes the worktree only after it names any work that would be lost. After a crash or a relaunch, nothing starts by itself.
- **Your look.** Five theme families colour the interface, the terminal and diff syntax together. Choose an accent, fonts and density to taste. A test checks the contrast of every palette. Settings also hold the default agent, each agent's arguments, notifications and your editor.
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

### Builds and releases

The **Release** workflow builds the Linux AppImage on GitHub Actions and starts it through a real shell before it keeps the file. Settings › About shows the version and commit of the build you run.

**A local build.** On Linux, `scripts/install-appimage.sh` builds the latest master for this machine's architecture and installs it as `~/Applications/Disnodo.AppImage`. It does nothing when that commit is already installed. It builds in a clone of its own (`~/.local/share/disnodo/build`), costs no CI minutes, and a Disnodo already running keeps its build until you relaunch it. Settings › About shows the commit. To build your own checkout instead:

```sh
pnpm electron-vite build && pnpm electron-builder --linux AppImage --publish never   # writes release/*.AppImage
```

**A development build.** Build any branch for `arm64`, `x64` or `both` on GitHub Actions, then replace your copy. Quit Disnodo first. Your state in `~/.config/Disnodo` and your workspaces stay where they are, because every build of Disnodo uses them.

```sh
gh workflow run release.yml --ref master -f arch=arm64   # prints the run's URL; its last number is the run ID
run=<run ID>
gh run watch "$run" --exit-status
gh run download "$run" -n disnodo-linux-arm64 -D ~/Downloads/disnodo-"$run"
mkdir -p ~/Applications && install -m 755 ~/Downloads/disnodo-"$run"/*.AppImage ~/Applications/Disnodo.AppImage
```

`gh run list -w release.yml -e workflow_dispatch` lists earlier builds with their run IDs. The file name carries the commit, as in `Disnodo-0.0.0-dev.1a2b3c4-linux-arm64.AppImage`. GitHub deletes the build after two days. The AppImage needs FUSE 2 (`libfuse2` or `fuse2` on most distributions). A build that saves state in a newer format leaves an older build unable to open it. The older build then says so and leaves the file as it was.

**A release.** Tag a commit on master with its semantic version, such as `v0.1.0`, `v0.2.0-alpha.1` or `v0.2.0-beta.2`, and push the tag:

```sh
git tag v0.1.0 origin/master && git push origin v0.1.0
```

The workflow runs every check and end-to-end test, builds the AppImage and `tar.gz` for x64 and arm64, runs each AppImage, writes `SHA256SUMS.txt`, and creates a draft GitHub release with generated notes. A tag with `-alpha`, `-beta` or `-rc` makes a prerelease. Read the draft, then publish it on GitHub. Nothing is published without that step. A published version is final: never move, delete or reuse its tag, and fix a problem in a new version. Only a tag whose release was never published may be redone: delete the draft and the tag, fix master, and tag again.

**CI.** While the repository is private, CI minutes are limited, so no workflow runs on pull requests or pushes. Check a change locally before you merge it: `pnpm check`, plus the end-to-end spec files it touches (`pnpm test:e2e e2e/<spec>.ts`). Every workflow can be started by hand: `gh workflow run CI --ref <branch>` runs every check, end-to-end test and the packaged app; the Release workflow builds AppImages; the macOS workflow validates macOS.

Read [`AGENTS.md`](AGENTS.md) before you contribute. It covers how work is planned, tested and reviewed in this repository.

## Documentation

- [`VISION.md`](VISION.md) explains why Disnodo exists and the principles behind it.
- [`PRODUCT.md`](PRODUCT.md) describes the target workflows and what is out of scope.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) records the technical decisions and the security rules.
- [`DESIGN.md`](DESIGN.md) describes the interaction model and the visual standards.
- [`ROADMAP.md`](ROADMAP.md) lists what comes next.
- [`docs/workspaces.md`](docs/workspaces.md) explains recipes, worktrees, ports, the preview and what survives an interruption.
- [`docs/terminal-sessions.md`](docs/terminal-sessions.md) explains how terminals survive, how sessions resume and how Disnodo learns an agent's status.

## License

[MIT](LICENSE)

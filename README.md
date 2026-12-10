<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

<p align="center">
  An open-source, local-first development environment for working with coding agents.
</p>

Start a task, let any agent work on it in a real terminal, look at the running app and send feedback, all in one window. Each task gets its own worktree, ports and dev server, so parallel work never collides. Your files, Git history, tools and agent accounts stay on your machine.

> [!NOTE]
> Disnodo is early, runs from source and supports Linux only.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a project and its running workspace in the sidebar, a bash session showing the Git log, and the workspace's web app in the Browser tab of the dock">
  </picture>
</p>

## What it does

- **A task in one step.** Write a prompt, pick an agent and a branch, and Disnodo creates the workspace and starts the agent. Workspaces come from a local folder, a Git URL, `owner/repo` or a new repository.
- **Any agent, natively.** Claude Code, Codex, Antigravity, Grok Build, OpenCode, Copilot and more run as their own programs in a real terminal. Claude Code and Codex sessions resume after a quit.
- **Attention without watching.** Each workspace says whether its agent is working, waiting for you or done, and names what it wants. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> jumps to the next request.
- **Review beside the work.** The dock shows live diffs you can comment on and send back as a review, a file tree with a quick editor, a local browser with element inspection and console errors, and a second shell. Commit, push and open a pull request without leaving.
- **Run the app.** Disnodo suggests how a project installs and runs, runs nothing until you approve it, and previews the page the workspace's own server serves.
- **Delegation.** An agent can hand work to other agents with the `disnodo` command. Delegates are ordinary workspaces you can watch and answer.
- **Nothing lost.** Archive keeps every file and conversation. Delete names any uncommitted work before it removes anything. Disnodo never stops a process it did not start.
- **Yours.** Themes colour the interface, terminal and diffs together. Every command is in the palette (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>) and on the right-click menu of what it acts on.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/changes-dark.png">
    <img src=".github/readme/changes-light.png" width="100%" alt="A workspace's Changes view beside its terminal, showing two changed files with their diffs, Discard and Reviewed on each, and Commit and push above them">
  </picture>
</p>

## Run from source

You need Node.js 22.12+, pnpm 10, and Python, `make` and a C++ compiler for `node-pty`.

```sh
git clone https://github.com/vale-c/disnodo.git && cd disnodo
pnpm install
pnpm start
```

To install the latest master instead, run `scripts/install.sh`. It keeps each version in a folder of its own under `~/.local/share/disnodo`, so an update never pulls files from under the copy that is open, and adds a desktop launcher.

`pnpm start` keeps its state in `~/.config/Disnodo` and its workspaces in `~/.disnodo/workspaces`. `pnpm dev` uses separate state, so you can work on Disnodo while using it. Builds rewrite `out/`, so run your daily copy from a different checkout.

## Develop

| Command | What it does |
| --- | --- |
| `pnpm check` | Type-check, lint, format check and unit tests. |
| `pnpm test:e2e [spec]` | Builds the app and runs the Playwright tests in headless Electron. |
| `pnpm test:smoke` | The end-to-end tests tagged `@smoke`, in about 15 seconds. |
| `pnpm package` | Builds an installable app into `release/`. |
| `pnpm screenshots` | Regenerates the images in this README. |

Read [`AGENTS.md`](AGENTS.md) before contributing. [`PRODUCT.md`](PRODUCT.md), [`ARCHITECTURE.md`](ARCHITECTURE.md) and [`DESIGN.md`](DESIGN.md) hold the product direction, technical decisions and interaction rules.

## License

[MIT](LICENSE)

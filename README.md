<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

<p align="center">
  An open-source, local-first development environment for working with coding agents.
</p>

Start a task, let any agent work on it in a real terminal, look at the running app and send feedback, all in one window. Each task gets its own worktree, ports and dev server, so tasks that run at the same time never collide. Your files, Git history, tools and agent accounts stay on your machine.

> [!NOTE]
> Disnodo is early, runs from source and supports Linux only.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/workspace-dark.png">
    <img src=".github/readme/workspace-light.png" width="100%" alt="Disnodo with a project and its running task in the sidebar, a bash terminal showing the Git log, and the task's web app in the Browser tab of the dock">
  </picture>
</p>

## What it does

- **A task in one step.** Write a prompt, pick an agent and a branch, and Disnodo creates the task and starts the agent. A project can come from a local folder, a Git URL, `owner/repo` or a new repository.
- **Built-in agents.** Launch Claude Code, Codex, Antigravity (`agy`) and Grok Build from Disnodo. Conversations with Claude Code, Codex and Grok Build reopen after a quit. Run any other CLI from the task terminal.
- **Attention without watching.** Claude Code and Codex report whether they are working, waiting for you or done, and the task names what the agent wants. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> jumps to the next request.
- **Review beside the work.** The dock has live diffs that you can comment on and send back as a review, a file tree with a quick editor, and a local browser with element inspection, console errors and service logs. You can commit, push and open a pull request without leaving the window.
- **Run the app.** Disnodo suggests how a project installs and runs, runs nothing until you approve it, and previews the page the task's own server serves.
- **Nothing lost.** Archive keeps every file and conversation. Delete names any uncommitted work before it removes anything. Disnodo never stops a process it did not start.
- **Yours.** Themes colour the interface, terminal and diffs together. Every command is in the palette (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>) and on the right-click menu of what it acts on.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/changes-dark.png">
    <img src=".github/readme/changes-light.png" width="100%" alt="A task's Changes view beside its terminal, showing two changed files with their diffs, Discard and Reviewed on each, and Commit and push above them">
  </picture>
</p>

## Install a release

On Linux, download the AppImage for your architecture, make it executable, and open it. Keep it in a writable folder. On macOS, open the DMG and drag Disnodo to Applications. Use **Settings → About** to check for updates, download a release, and restart when your work is saved and your jobs have finished.

If you use the Linux source installer, switch to an AppImage once to get in-app updates. Open the AppImage after quitting the source build. It uses the same saved state and workspaces.

## Run from source

You need Node.js 22.12 or later, pnpm 10, and Python, `make` and a C++ compiler for `node-pty`.

```sh
git clone https://github.com/vale-c/disnodo.git && cd disnodo
pnpm install
pnpm start
```

To install the latest master instead, run `scripts/install.sh`. The script builds in a clone of its own and adds a desktop launcher. It keeps each version in its own folder under `~/.local/share/disnodo`, so an update never replaces the files of the copy that is open.

`pnpm start` keeps its state in `~/.config/Disnodo` and its task folders in `~/.disnodo/workspaces`. `pnpm dev` uses separate state, so you can work on Disnodo while you use it. Builds rewrite `out/`, so run your daily copy from a different checkout or from `scripts/install.sh`.

## Develop

| Command | What it does |
| --- | --- |
| `pnpm check` | Type-check, lint, format check and unit tests. |
| `pnpm test:e2e [spec]` | Builds the app and runs the Playwright tests in headless Electron. |
| `pnpm test:smoke` | The end-to-end tests tagged `@smoke`, in about 15 seconds. |
| `pnpm package` | Builds an installable app into `release/`. |
| `pnpm test:updates` | Builds two Linux AppImages and tests the update against a local release feed. Requires FUSE. |
| `pnpm screenshots` | Regenerates the images in this README. |

Read [`AGENTS.md`](AGENTS.md) before you contribute. [`PRODUCT.md`](PRODUCT.md) holds the product direction, [`ARCHITECTURE.md`](ARCHITECTURE.md) the technical decisions and [`DESIGN.md`](DESIGN.md) the interaction rules.

## Cut a release

Push a new `vX.Y.Z` tag on `master`. The release workflow sets that version before building, checks both Linux AppImages and the universal macOS package, and stages the packages, update manifests, blockmaps, and checksums in a GitHub draft. Publish the draft after checking its assets. Stable installs follow stable releases. An update needs a newer version, so ship fixes under a new tag.

The configured GitHub release repository must be public before installed apps can fetch updates. electron-updater checks downloaded bytes against the SHA-512 digest from the HTTPS release feed. macOS also checks the app's signature through Squirrel.Mac. Keep the same Developer ID signing identity and bundle identifier across releases.

For macOS, set `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD` for a Developer ID Application certificate. Set `APPLE_API_KEY` to the base64-encoded App Store Connect team API key and configure `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. The workflow requires signing and notarization and checks the app's signature and stapled ticket before the draft can be created.

## License

[MIT](LICENSE)

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

Disnodo is a desktop app for working with coding agents. Each task gets its own Git worktree, a real terminal running the agent of your choice, its own dev server on its own ports, a preview of the running app and the diff, all in one window. You can run several tasks side by side without them stepping on each other, and review each one before you ship it.

Agent CLIs are good at writing code. The work around them, such as keeping parallel changes apart, starting each branch's app, checking the result and sending feedback, still happens across terminals, editors and browser tabs. Disnodo keeps that loop in one place and leaves the agents as they are.

![Disnodo’s new-task composer for an audio project, with a draft about waveform scrubbing and a braid of threads below it, one bright thread for each open task.](.github/readme/hero.png)

## What it does

- **Tasks in their own worktree.** A project task gets a branch and a Git worktree. A task with **No project** starts in an empty folder.
- **Your agents, unchanged.** Disnodo launches [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex), Antigravity and Grok Build through the CLIs you already have installed and signed in to. It shows when Claude Code or Codex waits for you or has finished, and it reopens Claude Code, Codex and Grok Build conversations after a restart. The task terminal runs any other tool too.
- **Several accounts.** Add more Claude Code, Codex and Grok Build accounts in **Settings → Agents**, and pick one when you start a task. New sessions use it, and running ones keep theirs. Antigravity has one sign-in for the whole computer.
- **Usage in one place.** Open **Usage** from the sidebar to see how much of each plan’s limits is left, as each agent’s own CLI reports it.
- **The running app beside the code.** Describe how a project sets up and runs in `.disnodo/environment.json`. Each task's service gets its own block of ports, and its app shows in a preview next to the terminal.
- **Review and ship.** Read the diff, make quick fixes in the file editor, then commit, push and open a pull request with the GitHub CLI, or open the task in your own editor.
- **Made to be lived in.** Search and commands from the keyboard, themes for the interface, terminal and code together, including VS Code themes from Open VSX, and a choice of fonts.

Disnodo runs locally. It has no account, no cloud service and no telemetry. Disnodo, or a tool it runs for you, goes online when you clone a project, browse community themes, check for updates, install an agent, sign in to one, open **Usage** or ship your work. While its window is visible, it also asks GitHub about the pull requests of projects with open tasks, once a minute, through your own GitHub CLI. Agents and your project’s own commands use the network as they always do. Disnodo keeps its state in a local SQLite file and leaves agent credentials and transcripts with each agent.

> [!IMPORTANT]
> By default Disnodo starts agents with their own full-access switch, such as `--dangerously-skip-permissions`, so they don't stop to ask. Choose **Ask first** for an agent in **Settings → Agents** to keep each agent's approval prompts. Worktrees keep tasks apart, but they are not a sandbox: agents run as you. See [SECURITY.md](SECURITY.md).

## Install

Disnodo runs on Linux (x64 and ARM64) and macOS (Apple silicon and Intel). It needs Git, and at least one supported agent CLI on your `PATH` for agent tasks. Shipping a pull request also needs the [GitHub CLI](https://cli.github.com).

### Linux

Download the AppImage for your architecture from [GitHub Releases](https://github.com/vale-c/disnodo/releases), make it executable and run it. Check it first against `SHA256SUMS.txt` from the same release:

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
chmod +x Disnodo-*.AppImage
./Disnodo-*.AppImage
```

**Settings → About** checks for and installs updates to an AppImage.

To build from source and get a desktop launcher instead, run [`scripts/install.sh`](scripts/install.sh). It builds the latest `master` for your machine in a separate clone, under `~/.local/share/disnodo`. Run it again to update.

### macOS

The universal DMG works on Apple silicon and Intel Macs. It is ad hoc signed and not notarized by Apple, so Gatekeeper may block the first launch.

1. Download the DMG and `SHA256SUMS.txt` from the same [release](https://github.com/vale-c/disnodo/releases).
2. Run `shasum -a 256 ~/Downloads/Disnodo-*.dmg` and check that the hash matches the DMG's line in `SHA256SUMS.txt`. Continue only if it does.
3. Open the DMG, drag Disnodo to **Applications** and open it from there.
4. If macOS blocks it because it cannot verify the developer, open **System Settings → Privacy & Security**, click **Open Anyway** for Disnodo and confirm. If macOS says the app is damaged or contains malware, stop. See [Apple's Gatekeeper guide](https://support.apple.com/en-us/102445).

To update, quit Disnodo and repeat these steps with the new DMG. **Settings → About** links to the releases page.

### From source

You need Node.js 22.12 or later, pnpm 10, and Python, `make` and a C++ toolchain in case `node-pty` has to build from source.

```sh
git clone https://github.com/vale-c/disnodo.git
cd disnodo
pnpm install
pnpm dev
```

## Getting started

1. Choose **Add project** at the top of the sidebar and pick a local Git repository. Or skip this and start with **No project**.
2. Type what you want in **New task**, pick an agent and press **Enter**. Disnodo creates the branch and worktree and starts the agent.
3. Choose **Set up how it runs** to tell Disnodo how the project sets up and starts. It saves this in `.disnodo/environment.json` and asks you to approve the exact commands before it runs them.
4. Review the changes and the running app, reply to the agent in its terminal, and ship when you are happy.

Press **⌘K** on macOS or **Ctrl+Shift+P** on Linux to search tasks and commands. Right-click a task or terminal, or press **Shift+F10**, for its actions. Themes and the theme file format are described in [docs/themes.md](docs/themes.md).

## Contributing

Disnodo is a small project with one maintainer, built for daily use. Bug reports and focused pull requests are welcome. For a larger change, open an issue first.

`pnpm check` runs types, lint, formatting and unit tests, and `pnpm test:e2e` runs the Electron tests. The [engineering guide](AGENTS.md), [product principles](PRODUCT.md), [architecture](ARCHITECTURE.md) and [design guide](DESIGN.md) explain how the project works. Report security issues as described in [SECURITY.md](SECURITY.md).

## License

Disnodo is [MIT licensed](LICENSE). Bundled fonts, theme palettes and other third-party work keep their own licenses, listed in [`assets/licenses`](assets/licenses). Product names and logos are trademarks of their owners. Disnodo is not affiliated with them.

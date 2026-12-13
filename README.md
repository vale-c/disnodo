<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img src="assets/brand/lockup.svg" height="48" alt="Disnodo">
  </picture>
</h1>

Disnodo is a local desktop workspace for coding with agents. Start a task in a real terminal, review the diff, and try the running app in the same window. Project tasks can have their own Git worktree and dev server, so you can switch tasks without disturbing the work in progress.

![Disnodo’s new-task composer for an audio project, with a draft about waveform scrubbing and the Orrery artwork below it.](.github/readme/hero.png)

## Try it

Run from source on Linux or macOS with Git, Node.js 22.12 or later and pnpm 10. Building `node-pty` from source also needs Python, `make` and a C++ toolchain.

```sh
git clone https://github.com/vale-c/disnodo.git
cd disnodo
pnpm install
pnpm dev
```

On Linux, [`scripts/install.sh`](scripts/install.sh) builds the latest `master` in a separate checkout and adds a desktop launcher.

Use a local repository for a project task, or choose **No project** to start in an empty folder. Disnodo launches Claude Code, Codex, Antigravity and Grok Build through their installed CLIs. You can also use the task terminal with your own tools.

Click **Search** or press **⌘K** on macOS and **Ctrl+Shift+P** on Linux and Windows to find a task or command. Search can match a task by name and project. Use **↑ / ↓** to move, **Enter** to run the selected command, and **Esc** to return to your work. In the terminal, **Ctrl+K** still goes to the shell or agent. Right-click a task or terminal row, or press **Shift+F10** while the row has focus, to see its actions.

Run **Change theme** from Search to browse themes for the current colour mode. Moving through the results previews the theme across Disnodo. **Enter** applies it and **Esc** restores the saved theme.

Open **Settings → Appearance → Browse themes** to find and preview VS Code themes from Open VSX. Save a theme to use it offline, or import, edit, and export your own theme JSON from Appearance. See the [theme format and sharing guide](docs/themes.md).

## Install on macOS

The universal DMG works on both Apple silicon and Intel Macs. Disnodo uses ad hoc signing and ships without Apple notarization. Gatekeeper may block the first launch because macOS cannot verify the developer.

1. Download the DMG and `SHA256SUMS.txt` from the same [Disnodo GitHub release](https://github.com/vale-c/disnodo/releases).
2. In Terminal, run `shasum -a 256` followed by a space and the path to the downloaded DMG. Compare the output with the entry for that DMG in `SHA256SUMS.txt`. Continue only if the hashes match.
3. Open the DMG, drag Disnodo to **Applications**, and open Disnodo from there.
4. If Gatekeeper blocks Disnodo because Apple cannot verify it, go to **System Settings → Privacy & Security**. Click **Open Anyway** for Disnodo, then confirm **Open**. This exception applies only to Disnodo. If macOS reports damage or malware, or your Mac's policy disallows an exception, stop. [Apple's Gatekeeper instructions](https://support.apple.com/en-us/102445)

To update on macOS, quit Disnodo, repeat these steps with the new DMG, and replace the old app in **Applications**. **Settings → About** links to GitHub Releases. Automatic updates are available for release AppImages on Linux.

## Contribute

Run `pnpm check` for types, lint, formatting and unit tests, and `pnpm test:e2e` for Electron tests. Regenerate the hero on Linux with `pnpm screenshots`.

See the [engineering guide](AGENTS.md), [product principles](PRODUCT.md), [architecture](ARCHITECTURE.md) and [design guide](DESIGN.md).

[MIT License](LICENSE)

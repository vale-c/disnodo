# Security

## Reporting a vulnerability

Report vulnerabilities privately through [GitHub's private vulnerability reporting](https://github.com/vale-c/disnodo/security/advisories/new), not in a public issue. Include what an attacker controls, what they gain and the steps to reproduce. Disnodo is maintained by one person in their own time, so expect an answer within a week or two. Fixes land on `master` and in the next release. Only the latest release is supported.

## What Disnodo protects, and what it doesn't

Disnodo runs coding agents on your machine, as you. Read this before you point an agent at code or content you don't trust.

### Agents run with your full access

- By default Disnodo starts each agent with its own switch for skipping approval prompts: `--dangerously-skip-permissions` for Claude Code and Antigravity, `--dangerously-bypass-approvals-and-sandbox` for Codex and `--always-approve` for Grok Build. Choose **Ask first** in **Settings → Agents** to leave that switch out, so the agent asks before it acts and uses its own sandbox, if it has one. Disnodo adds no restriction of its own in either mode.
- Agents, their commands and the project's setup and run commands run as your user, with your login shell's environment. API keys and tokens in that environment reach them.
- An agent can be steered by what it reads: repository files, web pages, issue text or page text you send it from a preview. With full access, that text can run commands as you.
- A Git worktree gives each task its own working directory. It is not a sandbox. Worktrees share the repository's `.git` folder, including its config and hooks, and an agent with full access can write anywhere your user can.

### Projects

- Disnodo reads a project's setup and run commands from `.disnodo/environment.json` in the main checkout, never from a task's worktree. It runs them only after you approve the exact commands and file list. Approval covers that text, not what it starts: if `package.json` changes, an approved `pnpm dev` runs the new code.
- Files the recipe lists, such as `.env`, are copied into each task's worktree, where its agents can read them.

### The app

- The window runs sandboxed, with context isolation, no Node.js integration and a strict content security policy. It loads only Disnodo's own files and cannot navigate elsewhere or open new windows.
- Every IPC call is checked for its sender and validated against a schema. The window is trusted: it types into terminals and approves commands for you, so a bug that ran script in the window would run commands as you. Disnodo renders no untrusted HTML in it.
- File reads and saves in Files stay inside the task's folder after symlinks resolve. A process that already runs in the task can race these checks.
- Links open in your browser only for `http` and `https` addresses.

### Previews

- Previews load `http` and `https` pages on `localhost`, `127.0.0.1` or `[::1]` only. Navigations and redirects stay on the page's origin.
- Each task's previews get their own browser storage. They run sandboxed, without Node.js or a preload script, and their requests for permissions, devices and downloads are denied.
- A local page can still load frames, scripts and images from the internet, as it would in any browser.

### Themes

- Themes are data. Disnodo reads colours and syntax rules from theme JSON and never runs code from a theme or an extension.
- Community themes download over HTTPS from Open VSX. Disnodo reads the theme files from the package in memory, without extracting it to disk, with limits on size, file count and paths.

### Updates and releases

- Releases are built by the public [release workflow](.github/workflows/release.yml) from tags on `master`, with `SHA256SUMS.txt`.
- On Linux, **Settings → About** updates a release AppImage only when you ask, and checks the download against the SHA-512 digest in the release's update metadata. The digest comes from the same GitHub release as the file, so it protects against corrupted downloads, not a compromised release.
- macOS builds are ad hoc signed and not notarized. They update by hand. Check the DMG against `SHA256SUMS.txt` as described in the [README](README.md#macos).

### Credentials

Disnodo doesn't open the files in which agents keep their sign-ins, and doesn't store, log or proxy credentials. Before it starts an added account, it checks the agent's settings for the name of a setting that would replace the account's sign-in, and it never shows or keeps the value. Agents keep their own logins and transcripts. An account that you add in **Settings → Agents** gets its own folder in Disnodo's data folder, where the agent's CLI keeps that login. Only your user can read it, but it isn't encrypted by Disnodo, and every agent runs as your user, so an agent can read the logins of your other accounts. Accounts keep sign-ins apart; they don't protect one from another. A code that you paste to finish a sign-in goes straight to the CLI and is never logged. Removing an account signs it out with the CLI and deletes its folder. Shipping a pull request uses your own `git` and `gh` setup. Usage figures come from running each agent's own CLI. Installing an agent from Settings runs that vendor's install script in a terminal.

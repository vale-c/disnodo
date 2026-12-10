# Architecture

Electron, React, strict TypeScript, Vite and pnpm. xterm.js and node-pty run real terminals, `WebContentsView` shows previews, the Git CLI does repository work and SQLite holds durable state. Reuse mature tools: no custom agent harness, terminal emulator, Git implementation, browser engine or event framework. Third-party notices, such as the OFL for bundled fonts, ship with every release.

## Layers

`renderer → preload (typed, validated IPC) → src/main (desktop integration) → src/core → OS and storage`

- The renderer owns presentation and UI preferences. It mirrors no domain state: it sends commands and receives coarse invalidations. Terminal data streams outside React state.
- `src/main` owns windows, preview views and platform facilities, and keeps IPC handlers thin.
- `src/core` owns projects, workspaces, leases, processes, sessions and durable state. It never imports Electron or React.

Identity is a stable ID, never a path or a name. A workspace is today a Git worktree and branch, but the worktree is not its identity.

## Invariants

These never bend. A change to one needs a test at a real boundary that fails without it.

- **User data.** The state file has ordered migrations with a backup per step. Damaged or newer data is never silently reset. A save in Files names the digest it was edited from, and main writes only while the file still holds it.
- **Git integrity.** Removal acts only on a folder Git lists as the workspace's worktree, refuses staged, unstaged, untracked, unmerged and locked work unless the developer discards exactly what the question named, and never forces. Shipping pushes with plain `git push`.
- **Process ownership.** Processes are tracked by process group, never by PID alone. Stop sends `SIGTERM`, then `SIGKILL` after 5 seconds, and confirms the group is gone. Every supervised group holds a lifeline pipe, so it ends when its owner dies. Disnodo never stops a listener or process it did not start. The editor it opens is the one process it starts and does not own.
- **Security.** Previews get a partition per workspace, load only `http(s)` on loopback, and run sandboxed with no Node and no preload. IPC validates sender and payload, and there is no arbitrary shell endpoint. Recipes are read from the main checkout, never a workspace, and run only after the developer approves their exact fingerprint. File copies and Files reads stay inside the checkout after resolving symlinks. Credentials are never read, proxied or stored.

## Workspaces

Creating a workspace claims the folder and branch atomically, adds the worktree, leases a contiguous block of ports, copies the approved untracked files, runs setup and starts the service. A failed creation removes only what it can prove is its own. Port allocation is serialized and probes availability, but a probe cannot reserve a port.

The preview shows a listener that answers HTTP among the ports the service's own process group holds, `PORT` first. A page therefore never belongs to another program, and a service that ignores `PORT` still previews. Probing only the leased port or parsing the URL a server prints were rejected: both can show another program's page.

Accepted races: Node has no directory-relative file lookups, so a workspace process that swaps a checked directory for a symlink during a copy can redirect it (`src/core/environment/files.ts`); a write that lands between Files' last check and its replace is lost.

## Terminals and sessions

Every terminal and recipe service runs in the session runtime, a detached process in its own process group and systemd scope that the app starts on first use and reconnects to. It owns each terminal through node-pty. A headless xterm.js mirror in `TerminalSession` keeps screen, scrollback and modes, so a window reload restores everything, and answers terminal queries while no window is attached. tmux was evaluated and rejected: it drops OSC sequences and delays Esc, and it changes `TERM` for agents.

**Keep running after quit** decides only whether they outlive the app. The app tells the runtime on connecting and on every change; when an app that keeps nothing disconnects, by quitting or crashing, the runtime ends everything and exits. A runtime that cannot start fails that terminal or service with the reason, and the next one tries again. A runtime of another build is replaced once it holds nothing; one of another protocol is reported, and stopped only on the developer's word.

The app and runtime speak plain JSON lines over a `0600` socket in a `0700` folder, and the app connects only once it has checked that both are the developer's. Whoever reaches the socket can run commands as the developer. Other users cannot reach it. A sandboxed agent cannot either, as long as its sandbox blocks Unix sockets, as Codex's does. An agent with full access runs as the developer anyway. The runtime runs from its version's folder, which `scripts/install.sh` keeps until nothing runs from it. An AppImage's files end with the app, so the runtime refuses to start from one.

What a session still owes the developer (a finished turn, an error, a resumable Claude Code or Codex id) is stored in `kept_sessions` and shown after a restart as a session from an earlier run. Nothing resumes by itself.

## Agents

`src/shared/agents.ts` is the one table of agent CLIs: adding a provider is one entry, and IPC schemas and settings derive from it. Disnodo runs each CLI natively, never bypasses its permissions and stores only the reference it needs to resume.

Agent status comes from OSC 7501, the Program Status Protocol, which Claude Code and Codex write. Any program can write a report, so a report counts only while the launch shell (`<shell> -i -c '<agent>; exec <shell>' disnodo-agent`) still has its original command line, checked through `/proc` or `ps`. Other reports are kept as unverified and show nothing. Silence never counts as done. Screen scraping, titles and idle guesses were rejected: they read presentation, not intent.

## Delegation

Delegation is a command, not a protocol. `disnodo` (`src/main/cli.ts`) sends one JSON request over a `0600` Unix socket. Each terminal gets a random token in `DISNODO_SESSION`; the database keeps only its SHA-256, and a token reaches only the work its own session delegated. That keeps cooperating agents apart, not hostile ones, which can read another terminal's environment. A delegate counts as finished only on its agent's word. Text is typed only into the agent Disnodo launched. There is no hierarchy, queue or workflow engine.

# Architecture

Electron, React, strict TypeScript, Vite and pnpm. xterm.js and node-pty run real terminals, `WebContentsView` shows previews, the Git CLI does repository work and SQLite holds durable state. Reuse mature tools: no custom agent harness, terminal emulator, Git implementation, browser engine or event framework. Third-party notices, such as the OFL for bundled fonts, ship with every release.

## Layers

`renderer → preload (typed, validated IPC) → src/main (desktop integration) → src/core → OS and storage`

- The renderer owns presentation and UI preferences. It mirrors no domain state: it sends commands and receives coarse invalidations. Terminal data streams outside React state.
- `src/main` owns windows, preview views and platform facilities, and keeps IPC handlers thin.
- `src/core` owns projects, workspaces, ports, processes, sessions and durable state. It never imports Electron or React.

Identity is a stable ID, never a path or a name. A workspace (a task in the interface) is today a Git worktree and branch, but the worktree is not its identity.

## Invariants

These never bend. A change to one needs a test at a real boundary that fails without it.

- **User data.** The state file has ordered migrations with a backup per step. Damaged or newer data is never silently reset. A save in Files names the digest it was edited from, and main writes only while the file still holds it.
- **Git integrity.** Removal acts only on a folder Git lists as the workspace's worktree, refuses staged, unstaged, untracked, unmerged and locked work unless the developer discards exactly what the question named, and never forces. Shipping pushes with plain `git push`.
- **Process ownership.** Processes are tracked by process group, never by PID alone. Stop sends `SIGTERM`, then `SIGKILL` after 5 seconds, and confirms the group is gone. Every supervised group holds a lifeline pipe, so it ends when its owner dies. Disnodo never stops a listener or process it did not start. The editor it opens is the one process it starts and does not own.
- **Security.** Previews get a partition per workspace, load only `http(s)` on loopback, and run sandboxed with no Node and no preload. IPC validates sender and payload, and there is no arbitrary shell endpoint. Recipes are read from the main checkout, never a workspace, and run only after the developer approves their exact fingerprint. File copies and Files reads stay inside the checkout after resolving symlinks. Credentials are never read, proxied or stored.

## Workspaces

Creating a workspace claims the folder and branch atomically, adds the worktree, copies the approved untracked files, runs setup and starts the service. A failed creation removes only what it can prove is its own.

A service gets a block of 10 ports, `PORT` first, from a hash of the workspace's ID, so nothing is stored and the ports stay the same across launches. Run walks upward from that block, wrapping, past a block another service of this app holds or with a port in use. If something still holds a port of its block after the last run ended, most likely what that run left behind, Run reports the ports as still held instead of walking on, and stops nothing. A probe cannot reserve a port.

The preview shows a listener that answers HTTP among the ports the service's own process group holds, `PORT` first. A page therefore never belongs to another program, and a service that ignores `PORT` still previews. Probing only `PORT` or parsing the URL a server prints were rejected: both can show another program's page.

Accepted races: Node has no directory-relative file lookups, so a workspace process that swaps a checked directory for a symlink during a copy can redirect it (`src/core/environment/files.ts`); a write that lands between Files' last check and its replace is lost.

## Terminals and sessions

Every terminal runs in the main process through node-pty. A headless xterm.js mirror in `TerminalSession` keeps screen, scrollback and modes, so a window reload restores everything, and answers terminal queries while no window is attached. tmux was evaluated and rejected: it drops OSC sequences and delays Esc, and it changes `TERM` for agents.

Quitting ends everything Disnodo started; the work is kept, not the processes. Closing a terminal, archiving its workspace or quitting hangs up the shell and sends SIGTERM to everything it started, even what a shell that already exited left behind: its session, and the descendants that left it, as agents' commands do. Whatever remains after two seconds is killed, and a quit waits for closes still under way. A program that daemonized out of both, with `setsid -f` or a double fork, is no longer the terminal's and keeps running. Codex runs with `--no-daemon` and OpenCode with `--standalone`, so their commands are their own children rather than those of a shared server that outlives them. A recipe service runs in its own process group under a supervisor that ends the group when Disnodo exits, however it exits.

If Disnodo is killed outright, nothing in it runs, but the kernel hangs up each terminal. Shells, agents and agents' commands end (checked with Claude Code 2.1.341 and Codex 0.175.0 on Linux), so no agent survives to be resumed twice. Jobs that ignore the hangup (`nohup`, `disown`, a trap) and processes in a group of their own can outlive it. On macOS, `ps` shows no session ids, so the process tree and its groups stand in for the session; that path is untested.

What a session still owes the developer (a finished turn, an error, the id its agent resumes by) is stored in `kept_sessions`. When Disnodo ends a session, by quitting, by archiving its workspace or by being killed, the session stays listed as not running, under its id, name and place. Reopen runs the agent's own resume in that same session and sends nothing; nothing reopens by itself. A reopened agent runs `<agent> --resume …; exit`, so a resume that fails ends the session with the agent's error on screen rather than leaving a shell in its place. Close and delete drop the session; the agent's own transcript stays where the agent keeps it.

## Agents

`src/shared/agents.ts` is the one table of agent CLIs: adding a provider is one entry, and IPC schemas and settings derive from it. Disnodo runs each CLI natively, never bypasses its permissions and stores only the reference it needs to resume. Text is typed only into the agent Disnodo launched.

An agent reopens only when it can resume exactly one conversation by id and fails visibly when that conversation is gone. Claude Code, Grok Build, Qwen Code and Copilot start under an id Disnodo gives them. Codex takes none, so its id is read back from its own session files once it begins. OpenCode resumes by id but starts a new, empty conversation when the old one is gone, so it does not reopen. Antigravity, Kiro, Crush, Hermes, Amp and Droid resume by id but take none at start, and Aider keeps no conversation ids (checked on 2026-12-10).

Agent status comes from OSC 7501, the Program Status Protocol, which Claude Code and Codex write. Any program can write a report, so a report counts only while the launch shell (`<shell> -i -c '<agent>; exec <shell>' disnodo-agent`, with `exit` in place of `exec <shell>` when it reopens a conversation) still has its original command line, checked through `/proc` or `ps`. Other reports are kept as unverified and show nothing. Silence never counts as done. Screen scraping, titles and idle guesses were rejected: they read presentation, not intent.

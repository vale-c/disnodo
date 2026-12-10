# Architecture

Disnodo uses Electron, React, strict TypeScript, Vite and pnpm. xterm.js and node-pty run real terminals, `WebContentsView` shows previews, the Git CLI does repository work, and SQLite holds durable state. Disnodo builds no agent framework, terminal emulator, Git implementation, browser engine or event framework of its own. Every release must ship the third-party notices, such as the OFL for the bundled fonts.

## Layers

`renderer → preload (typed, validated IPC) → src/main (desktop integration) → src/core → OS and storage`

- The renderer owns presentation and UI preferences. It mirrors no domain state. It sends commands and receives coarse invalidations. Terminal data streams outside React state.
- `src/main` owns windows, preview views and platform facilities. Its IPC handlers stay thin.
- `src/core` owns projects, workspaces, ports, processes, sessions and durable state. It never imports Electron or React.

The code calls a task a workspace. Identity is a stable ID, never a path or a name. A workspace is a Git worktree and branch today, but the worktree is not its identity.

## Invariants

These rules never bend. A change to one needs a test at a real boundary that fails without the change.

- **User data.** The state file has ordered migrations. Before it migrates, Disnodo copies the file to `state.db.schema-<version>.bak`. Disnodo never silently resets damaged or newer data. A save in Files names the digest that the file was edited from, and main writes only while the file still has that digest.
- **Git integrity.** Removal acts only on a folder that Git lists as the workspace's worktree. It refuses staged, unstaged, untracked, unmerged and locked work, unless the developer discards exactly what the question named. It never forces. Shipping pushes with plain `git push`.
- **Process ownership.** Disnodo tracks processes by process group, never by PID alone. Stop sends `SIGTERM`, sends `SIGKILL` after 5 seconds, and confirms that the group is gone. Every supervised group, such as a recipe service, holds a lifeline pipe, so the group ends when its owner dies. Disnodo never stops a listener or a process that it did not start. The editor it opens is the one process that it starts and does not own.
- **Security.** Each workspace's previews get their own partition. They load only `http` and `https` on loopback, and they run sandboxed with no Node and no preload. IPC validates the sender and the payload, and no endpoint runs arbitrary shell commands. Disnodo reads recipes from the main checkout, never from a workspace, and runs a recipe only after the developer approves its exact fingerprint. File copies and Files reads stay inside the checkout after symlinks resolve. Disnodo never reads, proxies or stores credentials.

## Workspaces

Creating a workspace claims the folder and the branch atomically, adds the worktree, copies the approved untracked files, runs setup and starts the service. A failed creation removes only what it can prove that it made.

Each service gets a block of 10 ports, with `PORT` first. A hash of the workspace's ID picks the first block to try, so nothing is stored and the ports stay the same across launches. When the task has no block, Run walks upward from that one, and wraps around, past each block that another service of this app holds or that has a port in use. The task keeps the block it claims until a Stop finds the block's ports free. A probe cannot reserve a port.

The chart shows the lifecycle of one task's service. A TLA+ model of `src/core/environment/environment.ts` and `src/core/environment/ports.ts` was checked with TLC on 2026-12-10.

```mermaid
stateDiagram-v2
  idle: Not running
  setup: Setting up
  failed: Setup failed
  running: Running
  exited: Exited
  held: Ports still in use
  [*] --> idle
  idle --> setup: you press Run [setup has not succeeded yet]
  idle --> running: you press Run
  setup --> running: setup succeeds
  setup --> failed: setup fails
  setup --> idle: you press Stop
  failed --> setup: you press Run
  running --> exited: the service exits
  running --> idle: you press Stop
  running --> held: you press Stop [something still listens on its ports]
  exited --> running: you press Run
  exited --> held: you press Run [something still listens on its ports]
  held --> running: you press Run [the ports are free]
  held --> idle: you press Check again [the ports are free]
```

**Ports still in use** means that a port in the task's block is still in use after its service ended. Disnodo assumes that the holder is what the service left behind, reports the ports, and stops nothing. Archive, forget and delete refuse until the ports are free. Disnodo cannot yet tell such a leftover from an unrelated program that started listening on a port in the block later, so it blames that program on the service too (issue #120). The task's block is held in memory only. After a relaunch, Run walks past what an earlier run left behind instead of reporting it.

The preview shows a listener that answers HTTP among the ports that the service's own process group holds, `PORT` first. So a page never belongs to another program, and a service that ignores `PORT` still has a preview. Two alternatives were rejected because both can show another program's page: probing only `PORT`, and parsing the URL that a server prints.

Two races are accepted. Node has no directory-relative file lookups. So a workspace process that swaps a checked directory for a symlink during a copy can redirect the copy (`src/core/environment/files.ts`). A write that lands between the last check in Files and its replace is lost.

## Terminals and sessions

Every terminal runs in the main process through node-pty. A headless xterm.js mirror in `TerminalSession` keeps the screen, the scrollback and the modes. The mirror restores everything after a window reload, and it answers terminal queries while no window is attached. tmux was evaluated and rejected, because it drops OSC sequences, delays Esc and changes `TERM` for agents.

Quitting ends everything that Disnodo started. Disnodo keeps the work, not the processes. Closing a terminal, archiving its workspace or quitting hangs up the shell. Disnodo then sends `SIGTERM` to everything that the shell started, including what an exited shell left behind. That means the shell's session, and the descendants that left the session, as agents' commands do. Disnodo kills whatever remains after 2 seconds, and a quit waits for closes that are still under way. A program that daemonized out of both, with `setsid -f` or a double fork, no longer belongs to the terminal and keeps running. Codex runs with `--no-daemon` and OpenCode with `--standalone`, so their commands are their own children, not children of a shared server that outlives them.

If Disnodo is killed outright, nothing in it runs, but the kernel hangs up each terminal. Shells, agents and agents' commands end, so no agent survives to be resumed twice. This was checked with Claude Code 2.1.341 and Codex 0.175.0 on Linux. Jobs that ignore the hangup, through `nohup`, `disown` or a trap, can outlive Disnodo. So can processes in a process group of their own. On macOS, `ps` shows no session IDs, so the process tree and its groups stand in for the session. That path is untested.

The `kept_sessions` table stores what a session still owes the developer: a finished turn, an error, and the ID that its agent resumes by. When Disnodo ends a session, by quitting, by archiving its workspace or by being killed, the session stays listed as not running, under its ID, name and place. **Reopen** runs the agent's own resume command in that same session and sends nothing. Nothing reopens by itself. A reopened agent's launch shell exits with the agent. So a failed resume ends the session with the agent's error on screen, not with a shell in its place. Close and delete drop the session. The agent's own transcript stays where the agent keeps it.

## Agents

`src/shared/agents.ts` is the one table of agent CLIs. Adding a provider is one entry, and the IPC schemas and the settings derive from the table. Disnodo runs each CLI natively. It passes the CLI's own full-access switch unless the developer chooses **Ask first**, and it stores only the reference that it needs to resume. Disnodo types text only into an agent that it launched.

An agent reopens only when it can resume exactly one conversation by ID and fails visibly if that conversation is gone. Claude Code, Grok Build, Qwen Code and Copilot start under an ID that Disnodo gives them. Codex takes no ID at start, so Disnodo reads the ID back from Codex's session files once the conversation begins. OpenCode resumes by ID, but it starts a new, empty conversation when the old one is gone, so it does not reopen. Antigravity, Kiro, Crush, Hermes, Amp and Droid resume by ID but take no ID at start. Aider keeps no conversation IDs. These behaviours were checked on 2026-12-10.

Agent status comes from OSC 7501, the Program Status Protocol, which Claude Code and Codex write. Any program can write a report. So a report counts only while the launch shell still has its original command line, which Disnodo checks through `/proc` or `ps`. The launch shell is `<shell> -i -c '<agent>; exec <shell>' disnodo-agent`, with `exit` in place of `exec <shell>` when it reopens a conversation. Disnodo keeps other reports as unverified and shows nothing for them. Screen scraping, window titles and idle guesses were rejected, because they read presentation, not intent.

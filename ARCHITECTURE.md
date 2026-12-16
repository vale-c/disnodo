# Architecture

Disnodo uses Electron, React, strict TypeScript, Vite and pnpm. xterm.js and node-pty run real terminals, `WebContentsView` shows previews, the Git CLI does repository work, and SQLite holds durable state. Disnodo builds no agent framework, terminal emulator, Git implementation, browser engine or event framework of its own. Every release must ship the third-party notices, such as the OFL for the bundled fonts.

## Layers

`renderer → preload (typed, validated IPC) → src/main (desktop integration) → src/core → OS and storage`

- The renderer owns presentation and UI preferences. It mirrors no domain state. It sends commands and receives coarse invalidations. Terminal data streams outside React state.
- `src/main` owns windows, preview views and platform facilities. Its IPC handlers stay thin.
- `src/core` owns projects, workspaces, ports, processes, sessions and durable state. It never imports Electron or React.

The code calls a task a workspace. A stable workspace ID identifies a working directory and its sessions. The task's working directory and project membership are fixed at creation.

## Invariants

These rules never bend. A change to one needs a test at a real boundary that fails without the change.

- **User data.** The state file has ordered migrations. Before it migrates, Disnodo copies the file to `state.db.schema-<version>.bak`. Disnodo never silently resets damaged or newer data. A save in Files names the digest that the file was edited from, and main writes only while the file still has that digest.
- **Git integrity.** Removal acts only on a folder that Git lists as the workspace's worktree. It refuses staged, unstaged, untracked, unmerged and locked work, unless the developer discards exactly what the question named. It never forces. Shipping pushes with plain `git push`.
- **Process ownership.** Disnodo tracks processes by process group, never by PID alone. Stop sends `SIGTERM`, sends `SIGKILL` after 5 seconds, and confirms that the group is gone. Every supervised group, such as a recipe service, holds a lifeline pipe, so the group ends when its owner dies. Disnodo never stops a listener or a process that it did not start. The editor it opens is the one process that it starts and does not own.
- **Security.** Each workspace's previews get their own partition. Their pages load only `http` and `https` on loopback, though a page may embed remote content, and they run sandboxed with no Node and no preload. IPC validates the sender and the payload. The window is trusted: terminal input and recipe approval reach a shell, and no other endpoint takes a command to run. Disnodo reads recipes from the main checkout, never from a workspace, and runs a recipe only after the developer approves its exact fingerprint. File copies and Files reads stay inside the checkout after symlinks resolve. Disnodo never opens the files in which agents keep their sign-ins, and never proxies, stores or logs a credential, though agents and recipes inherit the developer's environment. Each agent's own CLI writes and removes them, and Disnodo deletes an added account's home only when the developer removes that account. [SECURITY.md](SECURITY.md) states what this does and does not isolate.
- **Accounts.** A session's account is fixed when the developer starts it, and stays the same until the session closes, through every reopen. Switching changes only which account new sessions get. A session whose account is gone fails to reopen; it never runs as another one.

## Workspaces

Creating a project workspace claims the folder and branch atomically and adds the worktree. If the project has an approved recipe, Disnodo copies the recipe’s untracked files, runs setup and starts the service. A failed creation removes only what it can prove that it made.

A workspace without a project starts in an empty directory under `tasks/<workspace-id>` in Electron’s user-data folder. Disnodo creates it with owner-only permissions on POSIX and refuses to launch there if it has been replaced by a symlink. The same agent permissions apply in either kind of task. Archive and restore keep the directory. Forget removes the task and its saved sessions from Disnodo and leaves the directory and its files on disk.

Each service gets a block of 10 ports, with `PORT` first. A hash of the workspace's ID picks the first block to try. Run walks upward from there and wraps around, skipping blocks that another service of this app holds or that have a port in use. Stop releases the block after the process group ends. Run after an exit cleans up the old group and chooses a block again. A probe cannot reserve a port.

The chart shows the lifecycle of one task's service.

```mermaid
stateDiagram-v2
  idle: Not running
  setup: Setting up
  failed: Setup failed
  running: Running
  exited: Exited
  [*] --> idle
  idle --> setup: you press Run [setup has not succeeded yet]
  idle --> running: you press Run
  setup --> running: setup succeeds
  setup --> failed: setup fails
  setup --> idle: you press Stop
  failed --> setup: you press Run
  running --> exited: the service exits
  running --> idle: you press Stop
  exited --> running: you press Run
  exited --> idle: you press Stop
```

An occupied port only affects which block Run chooses. A process that leaves the service's group can keep listening. Stop signals the service's group, and the next Run skips any block that is still in use.

The preview shows a listener that answers HTTP among the ports that the service's own process group holds, `PORT` first. Process group ownership keeps the preview tied to the task’s service, even when it listens somewhere other than `PORT`.

Some races are accepted. Node has no directory-relative file lookups. So a workspace process that swaps a checked directory for a symlink between a check and an open can redirect a recipe's copy (`src/core/environment/files.ts`) or a read or save in Files (`src/core/git/files.ts`). A write that lands between the last check in Files and its replace is lost.

## Terminals and sessions

Every terminal runs in the main process through node-pty. A headless xterm.js mirror in `TerminalSession` keeps the screen, the scrollback and the modes. The mirror restores everything after a window reload, and it answers terminal queries while no window is attached. tmux was evaluated and rejected, because it drops OSC sequences, delays Esc and changes `TERM` for agents.

Quitting stops managed sessions and services and preserves the work on disk. Closing a terminal, archiving its workspace or quitting hangs up the shell. Disnodo then sends `SIGTERM` to everything that the shell started, including what an exited shell left behind. That means the shell's session, and the descendants that left the session, as agents' commands do. Disnodo kills whatever remains after 2 seconds, and a quit waits for closes that are still under way. A program that daemonized out of both, with `setsid -f` or a double fork, no longer belongs to the terminal and keeps running. Codex runs with `--no-daemon` so its commands run as its own children and end with the session.

If Disnodo is killed outright, the kernel hangs up each terminal. Jobs that ignore the hangup or run in a separate process group can survive. On macOS, `ps` shows no session IDs, so the process tree and its groups stand in for the session.

The `kept_sessions` table stores what a session still owes the developer: a finished turn, an error, and the ID that its agent resumes by. When Disnodo ends a session, by quitting, by archiving its workspace or by being killed, the session stays listed as not running, under its ID, name and place. **Reopen** runs the agent's own resume command in that same session and sends nothing. Nothing reopens by itself. A reopened agent's launch shell exits with the agent. So a failed resume ends the session with the agent's error on screen, not with a shell in its place. Close and delete drop the session. The agent's own transcript stays where the agent keeps it.

## Agents

`src/shared/agents.ts` is the one table of agent CLIs. It lists Claude Code, Codex, Antigravity (`agy`) and Grok Build. The IPC schemas and settings derive from the table. The task terminal can run any CLI. Disnodo runs each CLI natively. It passes the CLI's own full-access switch unless the developer chooses **Ask first**, and it stores only the reference that it needs to resume. Disnodo types text only into an agent that it launched.

The new-task composer and agent terminal use the same local attachment preparation. Main checks file references before delivery. Only clipboard images and transient screenshots need an app-owned copy, outside the worktree. Draft copies are removed when discarded. Copies used by an agent stay available to that conversation while it can reopen. Closing the conversation removes those copies after its process ends. The terminal inserts paths through bracketed paste and leaves submission to the developer.

**Hand off to…** reads saved messages from the selected Claude Code, Codex, or Grok Build session by its provider ID. The developer can edit the excerpt before sending it as the first prompt of a new agent session in the same task and worktree.

An agent reopens only when it can resume exactly one conversation by ID and fails visibly if that conversation is gone. Claude Code and Grok Build start under an ID that Disnodo gives them. Codex takes no ID at start, so Disnodo reads the ID back from Codex's session files once the conversation begins. Antigravity currently has launch support. Saved sessions from removed providers remain visible as stopped records with their titles and results. Their original rows, preferences and provider-owned transcripts stay on disk.

### Accounts

An added account is a separate home for the agent's own CLI, under `accounts/<agent>/<id>` in Electron's user-data folder, readable only by its owner. `src/core/agents/account-support.ts` holds what differs between the CLIs. Claude Code, Codex and Grok Build each take a variable that names their home: `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GROK_HOME`. The **default** account is the home that the CLI uses in any terminal. Disnodo starts it with nothing changed, so one account works as it did before accounts existed. A developer who signs in again elsewhere, or uses another tool that switches it, changes who it is for later launches and reopens.

- The launch line of an added account starts with `env`, which sets the home and unsets the variables whose credentials would win over the sign-in, such as `ANTHROPIC_API_KEY`. The session's environment says the same. Both are needed, because the shell's startup files can export those variables again. `env` also bypasses the developer's shell aliases for the agent, which could name another home.
- An added home links to the default home's settings, instructions, skills and conversations, so accounts differ only in their sign-in. Conversations therefore outlive an account. The links never include the file in which the CLI keeps its sign-in. Shared settings can still carry a credential that wins over it: `apiKeyHelper` or an `env` token in Claude Code, another `model_provider` in Codex, `auth_provider_command` in Grok Build. Disnodo looks for those names, and an added account then refuses to start and says which setting to remove, because it would run as someone else. It does not look at a repository's own settings, managed settings, a Codex profile, or a key that Grok Build's config gives to one model: those apply to every account. Claude Code keeps user-level MCP servers and folder trust beside its sign-in, so those are per account.
- The CLI signs itself in and out, and says who is signed in. Disnodo runs it over pipes, shows what it prints, and passes back a code that the developer pastes. One sign-in runs at a time, because Codex listens on a fixed port. A new account stays pending, and nothing can choose it, until its sign-in succeeds; a pending one left by a crash is removed at the next start. What a CLI says about a sign-in is local: only a request to the provider shows that it was revoked.
- Antigravity has one sign-in for the whole computer, in the system keyring, and no documented way to keep two. Disnodo offers sign-in and sign-out only. Switching keyring entries was rejected, because it would change agents that are running.

Agent status comes from OSC 7501, the Program Status Protocol, which Claude Code and Codex write. Any program can write a report. So a report counts only while the launch shell still has its original command line, which Disnodo checks through `/proc` or `ps`. The launch shell is `<shell> -i -c '<agent>; exec <shell>' disnodo-agent`, with `exit` in place of `exec <shell>` when it reopens a conversation. Disnodo keeps other reports as unverified and shows nothing for them. Screen scraping, window titles and idle guesses were rejected, because they read presentation, not intent.

## Distribution

The [release workflow](.github/workflows/release.yml) accepts version tags on `master` and prepares a draft with Linux AppImages and their update metadata, a universal ad hoc signed macOS DMG, and SHA-256 checksums. A manual run builds Linux development artifacts. Review the draft assets before publishing.

**Settings → About** checks for updates in release AppImages. The GitHub update feed requires a public release repository. Disnodo verifies AppImage downloads against the feed's SHA-512 digest. On macOS, Squirrel requires a stable signing identity across versions. Ad hoc signatures lack that identity, so About links to GitHub Releases for manual installation. See the [macOS installation instructions](README.md#macos).

# Architecture

## Stack

Disnodo is an independent MIT-licensed codebase. It reuses established libraries instead of forking a complete ADE or rebuilding infrastructure. Third-party notices, such as the SIL Open Font License for the bundled Inter font, must ship with any release.

The app uses Electron, React, strict TypeScript, Vite and pnpm. The core is framework-independent Node and TypeScript. xterm.js with node-pty runs real terminals, `WebContentsView` shows Chromium previews, the Git CLI performs repository operations and SQLite holds durable state. The interface uses semantic CSS tokens and accessible component primitives. Add a dependency only when code uses it, and prefer stable versions pinned by the lockfile.

These are engineering choices, not product identity. Change one only for concrete evidence of a better outcome, and record consequential decisions with their migration cost. Do not build a custom agent harness, terminal emulator, Git implementation, browser engine, event-sourced framework or distributed architecture by default. A native component or a new protocol needs demonstrated value.

## Ownership and state

Requests flow in one direction:

`Renderer -> restricted preload and validated IPC -> desktop integration -> application core -> OS and storage`

- The renderer owns presentation, focus and UI preferences.
- Desktop integration owns windows, preview views and platform facilities.
- The core owns workspaces, leases, the lifecycle of processes and sessions, and durable domain state. It never imports Electron or React.

Keep IPC handlers thin. The runtime is the authority: the renderer sends typed commands and queries and receives coarse invalidation events, so it keeps no mirrored domain state. Terminal data streams separately, with bounded buffers and backpressure, outside React render state.

Identity is a stable ID, never a path or a name. The domain has these concepts:

- A project is a repository and its environment recipe.
- A workspace is a persistent development context in a project. Today it is a Git worktree and branch, but the worktree is an implementation choice, not the workspace's identity. Do not assume that every workspace owns a worktree, a host process or a running service.
- A session is an interaction with an agent or a shell.
- A resource is an execution dependency, such as a directory, a process or a port.
- An artifact is an inspectable result, such as a preview, a diff or a check.
- A signal is an observed fact or an explicitly labeled inference.

These are responsibilities, not a requirement for generic frameworks, separate tables or services.

Keep layout, filters and attention navigation apart from durable work. Activity, actionable signals, verification evidence and workspace lifecycle are independent. Derive Git state and liveness from their actual sources. Tie each signal to its source and to its workspace or session, and mark stale or unknown information as such. UI navigation is a projection of authoritative state. Do not build an event platform.

The main process owns every terminal directly through node-pty, so sessions survive a renderer reload but not a quit or a crash. With the experimental **Keep running after quit** setting, new sessions run instead in a detached session runtime owned by Disnodo, which the app reconnects to with a key it keeps in the system keychain. The runtime holds the same `TerminalSession`, and the renderer cannot tell the two apart. Recipe services started while it is on run there too, and end with it. Managed tmux was evaluated and rejected. Before building a separate supervisor, evaluate mature detach and reattach tools again. Document and test the guarantee for each supported interruption. `ROADMAP.md` proposes a persistent local runtime, then SSH, as the next architectural direction. [`docs/terminal-sessions.md`](docs/terminal-sessions.md) records the guarantees for each kind of interruption, the alternatives and when to reconsider them.

## Workspace lifecycle

Isolation is lightweight and built on worktrees: project-defined setup and run commands, explicitly included files, workspace-specific environment variables and persistent port leases that do not overlap. Each workspace leases a small contiguous block of ports. Allocation is serialized, probes availability, reconciles stale leases and reports bind failures. A probe cannot reserve a port. Never terminate a listener that Disnodo does not own. Confirm that a preview shows the intended service. [`docs/workspaces.md`](docs/workspaces.md) describes recipe approval, how a page is attributed to its service and what survives each interruption.

Resolve the correct working directory and the user's login shell environment. Read recipes from the trusted project root, and require approval for new or changed commands. Do not overwrite generic environment variables globally. Copy only explicitly approved relative files, and prevent path traversal, symlink escapes and unintended overwrites. One race is accepted: Node has no file lookups relative to a directory descriptor, so a workspace process that swaps a checked directory for a symlink during a copy can redirect the copy. `src/core/environment/files.ts` records it. Setup is explicit and can be retried. Shared databases, external services and fixed callback URLs stay shared unless the project isolates them.

Track process ownership by identity and by process group or session, not by PID alone. Stop owned processes gracefully before escalating, detect descendants that remain and reconcile at startup. Archive stops owned resources and keeps the worktree and the branch.

Permanent removal is separate and explicit. It acts only on a folder that Git lists as the workspace's worktree. By default it refuses staged, unstaged, untracked and unmerged work, and locked worktrees. Discarding that work is a separate destructive choice that names what it discards. A backup ref cannot protect uncommitted files.

An editor that Disnodo opens a workspace in is the one process it starts and does not own. The editor is the developer's program. It runs in its own process group, Disnodo never stops it and it outlives the app.

## Agents

Disnodo hosts native interactive agent CLIs with their own authentication and permission model. Never read, proxy or store provider credentials, and never silently bypass permissions. Verify provider policies and supported hooks before an integration. Distinguish confirmed activity, input requests, completed turns, failures and unknown states. Silence alone does not establish intent. Keep provider-specific behavior at the integration boundary, and do not design a universal protocol until concrete integrations need one. A structured adapter is optional and earns its place by improving the workflow. A native CLI and a structured session may coexist without changing who owns the workspace.

Agent status comes from the Program Status Protocol (OSC 7501), which the CLIs write to their terminal. [`docs/terminal-sessions.md`](docs/terminal-sessions.md) describes how Disnodo decides who wrote a report, and the limits of that decision.

`src/shared/agents.ts` lists the agent CLIs that Disnodo can start. Each entry has an id, a name, executables, fixed leading arguments and the way an interactive session takes its first prompt: as a positional argument, as a flag or not at all. For an agent that takes no prompt, Disnodo pastes the prompt once the program has drawn its screen and gone quiet. Adding an agent is one entry, and ids, IPC schemas and settings derive from the table. Disnodo offers only agents found on the login shell's PATH. A `native` agent reports its status to Disnodo, and today that means Claude Code and Codex. A `basic` agent only runs in a terminal. Resuming a session uses the provider's own resume command. Disnodo stores at most the reference it needs, never the conversation. Settings lists every agent in the table with whether the login shell finds it, its version and what Disnodo supports for it. The version comes from `<command> --version`, run without a shell or input in a process group that a five-second timeout ends whole, once per run and only when asked. An answer without a version reads as unknown.

## Delegation

Delegation is a command, not a protocol. An agent runs `disnodo` (`src/main/cli.ts`), which sends one JSON request over a Unix socket to `src/main/delegation.ts`. The socket lives in the user data directory with mode 600.

- Each terminal that Disnodo starts gets a random token in `DISNODO_SESSION`. The socket accepts only those tokens, and a token reaches only the work that its own terminal's session delegated. This keeps cooperating agents apart. It does not contain a hostile process running as the developer, which can read another terminal's environment; see [the threat model](docs/threat-model.md).
- The operations reuse the workspace manager and the terminal host. They create a workspace and start an agent in it, read a delegate's status and screen, and type into it.
- Delegates are ordinary workspaces, so the sidebar and attention show them without special cases.
- Typing goes only to the agent that Disnodo launched. It never goes to the shell left after the agent exits, or into a prompt that waits on the developer.
- A delegate counts as finished only on the agent's word: a turn it reported ending since its last instruction, work seen since then, a prompt for the developer, or its exit. Silence never counts, and `wait` refuses an agent that does not report.
- A token lasts as long as its terminal's session runs. The `delegation_tokens` table keeps only its SHA-256, so a session the persistent runtime kept through a restart still reaches its work. A token is revoked when its session ends or is closed, and at startup unless its session still runs. Which session delegated what is kept in the `delegations` table, keyed by the delegating session's record, and goes with either workspace. After a restart only that session, resumed by the exact id it started under, inherits its work. A shell, a fresh session or a resume that cannot be tied to that record gets nothing. A delegate whose agent ended with the earlier run reads as `past`, takes nothing typed and is never reported finished.
- There is no hierarchy, queue or workflow engine.
- Delegation is off on Windows, whose sockets are named pipes.

A delegate's folder-trust prompt needs the developer, in the delegate's terminal. Delegation with real agents has been run through the end-to-end harness, not yet in the packaged app.

## Previews and the renderer

Previews are created lazily, each with a separate browser session partition for its workspace, because ports alone do not isolate cookies. A preview loads only `http` or `https` on loopback. The address field and the main process check that with one shared rule, and navigation stays on the target's origin. Previews have Node integration disabled, context isolation and the sandbox enabled, no privileged preload, and enforced navigation, window and permission policies.

Element inspection drives Chromium's own inspect overlay through the preview's DevTools protocol connection, attached only while inspecting, and reads the picked element in an isolated world, so nothing is injected into the page and its scripts cannot see or alter the tool. Its screenshots go to `.disnodo/inspect/` in the checkout, a folder that ignores itself, newest 20 kept. What it sends to the agent goes through the same paste as everything else, which drops control characters, and the prompt also cleans every field taken from the page.

IPC validates the sender and the payload, exposes only scoped operations and runs under a content security policy. There is no arbitrary shell endpoint and no unauthenticated localhost control service.

- One function in the main process hands an address to the system, and only an `http` or `https` address, whatever the window sent.
- The window names an editor from a fixed list, never a file or a command. The launcher is found on the login shell's PATH and run without a shell.
- The window reads and saves a workspace's files only through a path that stays inside the checkout once every symlink is resolved. A save names the version it was edited from, a digest of the file's bytes, and main writes only while the file still holds that version, so a write the developer has not seen is never overwritten. The new bytes replace the file whole, with its mode kept. A file that is not UTF-8, mixes line endings or is read-only on disk opens read-only. One race is accepted: a write that lands between main's last check and the replacement is lost, a window of microseconds.
- Shipping commits and pushes the workspace's branch with plain `git push` and opens pull requests through `gh`. It never forces.

Repository scripts still run with the user's permissions. Neither worktrees nor browser partitions sandbox them.

## Persistence, performance and portability

Persist only what is needed: metadata, approvals, leases, preferences, session references and what a session still owes the developer when the app ends. Use ordered migrations, backups and explicit recovery. Never silently reset incompatible or damaged data. Never log secrets.

Lazy-load expensive resources, bound queues and caches, debounce filesystem and Git refreshes, and cancel stale work. Switching views never stops an active agent. Measure the whole application process tree apart from external workloads. Test supported platforms with real packaging and runtime checks, and never infer support from compilation alone.

For remote development, prefer established SSH tooling and host verification, and distinguish ports on the execution host from forwarded local ports. Build it only once the local workflow is sound. Keep user-facing operations separate from their presentation, so a proven operation can later be exposed through a CLI or another interface without duplicating domain logic. Extract an abstraction after real use cases justify it, not in anticipation.

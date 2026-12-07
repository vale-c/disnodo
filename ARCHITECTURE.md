# Architecture

## Current foundation

Independent codebase; reuse established libraries and licensed implementations rather than fork a complete ADE or reinvent infrastructure. Intended MIT project license, with third-party notices as required. Verify license and notice files before release.

Electron + React + strict TypeScript + Vite, pnpm. Framework-independent Node/TypeScript core. Use xterm.js with node-pty for real terminals, WebContentsView for Chromium previews, native Git CLI for repository operations and SQLite for durable state. Use semantic CSS tokens, accessible component primitives and an established split-pane/diff library as needed. Prefer stable compatible dependencies and a lockfile; add them only when used.

These are current engineering choices, not product identity. Change them only for concrete evidence of a better outcome; record consequential decisions and migration costs. Do not adopt a custom agent harness, terminal emulator, Git implementation, browser engine, event-sourced framework or distributed architecture by default. Native components or additional protocols require demonstrated value.

## Ownership and state

`Renderer -> restricted preload / validated IPC -> desktop integration -> application core -> OS and storage`

Renderer owns presentation, focus and UI preferences. Desktop integration owns windows, preview views and platform facilities. Core owns workspaces, leases, process/session lifecycle and durable domain state; it must not import Electron or React. Keep handlers thin. The runtime is authoritative: typed commands, queries and coarse invalidation events; avoid mirrored domain state. Stream terminal data separately with bounded buffers and backpressure, outside React render state.

Use stable IDs, not paths or names, as identity. A project is a repository and environment recipe. A workspace is a persistent development context associated with a project and execution environment. Initially use a Git worktree and branch; a worktree is an implementation choice, not workspace identity. Avoid assuming every future workspace must own a worktree, host process or running service. Sessions represent interactions with agents or shells; resources represent execution dependencies such as directories, processes and ports; artifacts are inspectable results such as previews, diffs and checks; signals are observed facts or explicitly labeled inferences. These are conceptual responsibilities, not a requirement for generic frameworks, separate tables or services.

Keep layout, filters and attention navigation separate from durable work. Activity, actionable signals, verification evidence and workspace lifecycle are independent. Derive Git state and liveness from their actual sources. Associate signals with their source and relevant workspace/session, distinguish stale or unknown information, and preserve unresolved actions across view changes where supported. Do not build an event platform. Keep UI navigation as a projection of authoritative state.

Start with the simplest runtime boundary that preserves sessions across renderer reloads. Evaluate mature detach/reattach infrastructure (including managed tmux) before building a separate supervisor. Keep runtime extraction feasible, not speculative. UI disconnection, application quit, runtime crash and reboot have different guarantees; document and test each supported case. M0 evaluated tmux and kept direct node-pty sessions owned by the main process; [docs/terminal-sessions.md](docs/terminal-sessions.md) records the guarantees, the rejected alternatives and when to reconsider.

## Workspace lifecycle

Use lightweight worktree-based isolation: project-defined setup/run/archive scripts, explicitly included files, workspace-specific environment variables and persistent nonoverlapping port leases. A small contiguous port block is the default approach; probe availability, serialize allocation, reconcile stale leases and surface bind failures. A probe cannot reserve a port. Never terminate unrelated listeners. Confirm previews correspond to the intended service. [docs/workspaces.md](docs/workspaces.md) records how M1 approves recipes, attributes a page to its service and what survives each interruption.

Resolve the correct working directory and user shell environment. Read automatic recipes from the trusted project root; require approval for new or changed commands. Do not overwrite generic environment variables globally. Copy only explicitly approved relative files; prevent traversal, symlink escapes and unintended overwrites. One race is accepted: Node lacks lookups relative to a directory descriptor, so a workspace process that swaps a checked directory for a symlink during a copy can redirect it, as `src/core/environment/files.ts` records. Setup is explicit and retryable. Shared databases, external services and fixed callbacks remain shared unless the project provides isolation.

Track process ownership, identity and groups/sessions, not merely PIDs. Stop owned processes gracefully before escalation; detect unresolved descendants and reconcile at startup. Archive stops owned resources and preserves the worktree and branch. Permanent removal is separate, explicit and safe against staged, unstaged, untracked, ignored or unmerged work and locks. No default force. A backup ref cannot protect uncommitted files. An editor that Disnodo opens a workspace in is the one process it starts and does not own: it is the developer's program, it runs in its own process group, Disnodo never stops it, and it outlives the app.

## Agents and previews

Host native interactive agent CLIs with their own authentication and permission model. Do not read, proxy or store provider credentials or silently bypass permissions. Verify provider policies and supported hooks before integration. Distinguish confirmed activity, input requests, completed turns, failures and unknown states; silence alone does not establish intent. Structured adapters are optional when they improve the workflow. Keep provider-specific behavior at the integration boundary; do not design a universal protocol until concrete integrations require it. A native CLI and a structured session may coexist without changing workspace ownership. Agent status currently comes from the Program Status Protocol (OSC 7501) that the CLIs write to their terminal; [docs/terminal-sessions.md](docs/terminal-sessions.md) records its caveats and the deferred alternatives.

Create previews lazily, with a separate browser session partition per workspace. Ports alone do not isolate cookies. Disable Node integration, enable context isolation and sandboxing, use no privileged preload, and enforce navigation, window and permission policies. Validate sender and payload for IPC, expose only scoped operations and enforce CSP. No arbitrary shell endpoint or unauthenticated localhost control service. One function in the main process hands an address to the system, and only an `http` or `https` one, whatever the window sent. The window names an editor from a fixed list, never a file or a command, and the launcher is found on the login shell's PATH and run without a shell. Repository scripts still execute with user permissions; neither worktrees nor browser partitions sandbox them.

## Persistence, performance and portability

Persist only necessary metadata, approvals, leases, preferences, session references and what a session still owes the developer when the app ends. Use ordered migrations, backups and explicit recovery; never silently reset incompatible or damaged data. Do not log secrets.

Lazy-load expensive resources, bound queues/caches, debounce filesystem/Git refreshes and cancel stale work. Switching views must not stop active agents. Measure the complete application process tree separately from external workloads. Test supported platforms with real packaging and runtime checks; do not infer support from compilation alone.

For remote development, prefer established SSH tooling and host verification; distinguish execution-host ports from local forwarded ports. Implement only when the local workflow is sound. Keep interfaces and deployment as simple as requirements allow. Separate user-facing operations from their presentation so proven operations can later be exposed through a CLI or other supported surface without duplicating domain logic. Extract abstractions after real use cases justify them, not in anticipation of every possible pivot.

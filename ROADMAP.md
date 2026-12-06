# Roadmap

Deliver working vertical slices. This is implementation order, not permission to build everything at once. Follow the requested task or explicitly authorized milestone sequence. Determine current progress from the repository and verification evidence; do not assume scaffolding means a milestone is complete.

## Foundation

**M0-A: Desktop shell.** Secure Electron/React/TypeScript/Vite scaffold; tasteful, minimal workspace-oriented layout, real PTY-backed terminal, isolated embedded preview loading a controlled local fixture and resizable panes. Establish semantic tokens and standard build, type-check, lint and test commands. No complete workspace manager, attention system or remote infrastructure yet. Establish a usable shell without locking in the final navigation model.

Gate: application builds; terminal executes commands and reports correct resize; renderer reload preserves the shell while its owner survives; preview renders the fixture and reloads/HMR works where supported; no privileged preview access; controlled fixture processes clean up. Inspect real Electron focus, shortcuts, overlays, resize and screenshots. Record basic resource measurements and platform limitations where runnable.

**M0-B: Environment lifecycle.** Disposable Git repository, two worktrees, distinct leases, approved file copying and setup/run commands. Verify distinct service responses, occupied ports, concurrent allocation, failed setup, repeated stop/start and preservation of dirty files. No orphaned owned processes or unsafe cleanup in supported fixtures.

**M0-C: Agent and session lifecycle.** Validate terminal fidelity, reconnect, resize, cancellation, bounded output and documented agent status signals. Evaluate direct PTY versus established persistence infrastructure. Use fixture CLIs in automated tests; authenticated provider tests are opt-in. Start with Claude Code, Codex and custom interactive commands; add provider awareness only where supported. Test packaging and runtime on intended platforms early.

## First usable product

**M1: Runnable workspace.** Import repository, configure environment recipe, create worktree, provision ports and files, run setup, launch shell/agent and development server, display correct preview, stop/archive safely.

Gate, verified through the UI on a disposable fixture and on a freshly scaffolded real project:

- Import resolves any folder inside a repository to its main worktree and refuses bare or commit-less repositories. Importing again selects the existing project.
- Without a recipe, Disnodo suggests one from the project's manifests. No command runs until the user approves the exact recipe, and a recipe changed on disk needs approval again before the next setup or start.
- Creating a workspace says what it will create (branch, base, location), then creates the worktree, leases ports, copies approved files, runs setup with live output and starts the service. A failed step shows its output and retries. A failed creation leaves nothing behind that it created.
- The preview opens only once a listener owned by the workspace's service answers HTTP, in a browser partition of the workspace's own. Two workspaces show their own services and do not share cookies. A service that ignores `PORT` still gets the right preview. A service that exits clears the preview at once.
- Terminals and agents (Claude Code, Codex) start in the worktree with tools resolved from the user's login shell. Agent status, close and quit confirmation work as in M0.
- Stop ends the service's process group, and repeating it is harmless. Archive asks before ending running jobs, cancels setup, stops the service, keeps the worktree, branch and every file, and restores without starting anything.
- After a relaunch or a crash, nothing starts by itself. Workspaces, leases and approvals persist. A worktree deleted outside Disnodo, or a creation interrupted by a crash, shows as such with a safe way out.
- Feedback for every action appears within 100 ms. Time from create to shell and from start to preview is measured.

**M2: Parallel development and attention.** Multiple workspaces and sessions, independently runnable services, fast switching and persistent context. Compare bounded navigation prototypes (project-first, attention-first or hybrid) using the same representative scenarios; select the simplest coherent design. Implement reliable attention signals and a direct route to actionable context, initially considering a Next Action command. Verify isolation, recovery, status accuracy, focus preservation and resource behavior under concurrency. Never equate agent completion with reviewed work.

**M3: Verification loop.** Git changed files and readable diff, correct preview, clear process/environment status and available check evidence, retry, external tool integration, safe archive and recovery. Test the inspect/refine loop without losing context; distinguish inspection, review and completion. Use real projects and begin building the ADE in itself as soon as practical.

**M4: Daily-use hardening.** Compare real workflows against relevant alternatives using PRODUCT.md; track workflow friction, cognitive load, latency, memory, reliability and reasons for switching tools. Fix high-impact issues before expanding scope. Prioritize remote execution, deeper review/preview capabilities and persistent runtimes based on evidence.

## Acceptance and progress

Each slice requires applicable automated checks, real integration evidence, proportionate independent review and visual verification for significant UI changes. Use disposable fixtures for destructive and OS-level scenarios. Keep untested claims open; resolve material correctness or safety issues before advancing.

Maintain a short current checkpoint here: active task, verified outcomes, unverified checks, blockers and next action. The roadmap is a revisable delivery plan, not a record of completed work. Replace stale status rather than accumulating transcripts. For autonomous sequences, continue only after the current gate is satisfied or the user explicitly accepts a documented limitation.

### Checkpoint

**Active:** M0 is complete on Linux. M0-A desktop shell, M0-B environment lifecycle and M0-C agent and session lifecycle each meet their gate, with the limits listed below. Next action: M1, a runnable workspace.

**Verified (automated, Linux aarch64, headless Electron):** build, type-check, lint, format and 91 unit tests (`pnpm check`); 32 end-to-end gates (`pnpm test:e2e`); a packaged build that runs a real shell (`pnpm test:package`). Every end-to-end teardown asserts a clean exit (code 0, no signal). They cover:

- Shell commands, PTY size before and after resize, and no resize feedback loop.
- Renderer reload keeps the same shell, screen and terminal modes, mouse encoding and cursor included. Quit or SIGKILL of the runtime ends the shell.
- A crashed window renderer reloads and reattaches to the same shell.
- Plain Ctrl+R reaches the shell, and Ctrl+C from the keyboard interrupts the running command.
- Text after an emoji lands in the right column, before and after a reload, because the renderer and the main-process mirror both use Unicode 11 widths.
- A shell holds only its terminal, none of the app's open files. Shells drop the identity of the terminal that launched Disnodo, such as `TMUX` (unit test, and one manual run of the real app).
- A fixture agent that asks for OSC 7501 support gets an answer, and its status reaches the sidebar and survives a reload. A fixture agent killed mid-turn stops looking busy once the shell is back. [docs/terminal-sessions.md](docs/terminal-sessions.md) records the status design and the decision against tmux.
- The preview renders the fixture with no bridge, Node, popups or permissions, and refuses navigation to other origins. Frames inside it may follow redirects.
- Preview reload and Vite HMR work, and application shortcuts work from inside the preview.
- A crashed preview shows its failure and loads again on request.
- The palette swaps the preview for a snapshot, and the native view stays aligned with its pane at 1x and 1.5x.
- The fixture server stops on quit and on SIGKILL.
- Keyboard shortcuts, the command palette, and confirmation before closing a busy terminal or quitting with running jobs.
- Closing the window with the preview open quits cleanly, and a refused navigation keeps terminal output streaming.

M0-B is verified by unit tests against disposable Git repositories, not yet through the UI. Two worktrees run their services on distinct leased ports. Port leases skip occupied ports and never overlap under concurrent allocation. A failed setup reports its output and succeeds when retried. Setup, cancelled setup and repeated stops leave none of their processes behind. A service that moves a process into a session of its own escapes stop, and Disnodo then reports its ports as still bound. Staged, unstaged, untracked and ignored files survive setup, start and stop. Approved file copying never overwrites and refuses paths outside the project. Of two overlapping worktree adds, one wins and the other never touches it. A failed add removes only what it can show is its own: never a worktree that is locked, has changes or has another branch checked out, never a branch that another worktree uses, and never a target through a symbolic ref.

**Opt-in live run** (`DISNODO_LIVE_AGENTS=1`, 2026-12-06): Claude Code 2.1.337 reported `working`, `blocked` at its approval prompt, then `idle` after the decline, and `done` at the end of a turn. Codex 0.174 stopped at its folder-trust prompt, which it reported as `blocked`.

**Independent review:** M0-A (thermo-nuclear, 61c0a15..8378ff5) found teardown crashes, frame redirects, stream loss, binary input, preview crash status and process-group ID reuse. All are fixed. de4d1b3 narrowed the fixture server check, but a server that answers every path could still pass in the moment before Vite exits. M0-B review findings are fixed: d03369a makes overlapping worktree adds claim the directory and the branch atomically. Three further reviews, two by Codex and one by Claude, reproduced more ways a failed add could remove work it did not create, and several ways agent status cleared too late or too early. Each fix has a regression test that fails on the code before it. Codex's second review was cut short twice by OpenAI's safety filter, and its partial findings are fixed too.

**Measured** (3 runs, headless and software-rendered, so indicative only):

- Launch to shell prompt: 0.41–0.49 s (0.69 s cold).
- Launch to preview loaded: 0.47–0.52 s.
- Working-set memory, which double-counts shared pages: main 125–192 MB, renderer 112–136 MB, preview page 90–106 MB, GPU 103–132 MB, network service 58–92 MB.
- Idle CPU: about 0.7% in total, mostly the renderer, probably the cursor blink.
- Electron core dumps per end-to-end run: 14 before the teardown fixes, 0 after.

**Unverified or limited:**

- Not run on macOS or Windows, and CI stays Linux-only for now. Owned processes are POSIX-only, and the macOS keymap, `foregroundJob` name fallback, and the mac and Windows installers are untested.
- A window renderer that crashes again within 10 seconds of a reload stays down. No test covers that guard.
- No GPU or real-display measurements.
- Terminal titles fall back to the program name, so several plain shells look alike.
- The sidebar shows what an agent reports, but a plain long-running command looks like an idle shell.
- OSC 8 links are lost on reload, and xterm.js 6 lacks the kitty keyboard protocol.
- `done` and `error` records, bells and OSC 9 or 777 notifications end with the app. Durable attention belongs to M2.
- Codex's approval flow has not been observed live, because the test never answers a trust prompt.
- node-pty is pinned to 1.2.0-beta.19, whose fork closes inherited file descriptors. Move to 1.2.0 once it is released.
- M0-B: stopping waits for a running setup to finish, so M1 must cancel setup before it stops. Two environment objects for one worktree are not serialized against each other. A failed worktree add leaves a checkout that is locked or has changes, a post-checkout hook's output included, and reports it, so a retry needs it removed first. Parent folders it created stay behind, empty. Its branch checks and the branch deletion are separate Git commands, so a checkout of the branch that lands between them goes unseen. Approved file copying accepts a race with a process that swaps a directory for a symlink, as `src/core/environment/files.ts` explains.

**Blockers:** none.

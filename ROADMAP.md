# Roadmap

Deliver working vertical slices. This is implementation order, not permission to build everything at once. Follow the requested task or explicitly authorized milestone sequence. Determine current progress from the repository and verification evidence; do not assume scaffolding means a milestone is complete.

## Foundation

**M0-A: Desktop shell.** Secure Electron/React/TypeScript/Vite scaffold; tasteful, minimal workspace-oriented layout, real PTY-backed terminal, isolated embedded preview loading a controlled local fixture and resizable panes. Establish semantic tokens and standard build, type-check, lint and test commands. No complete workspace manager, attention system or remote infrastructure yet. Establish a usable shell without locking in the final navigation model.

Gate: application builds; terminal executes commands and reports correct resize; renderer reload preserves the shell while its owner survives; preview renders the fixture and reloads/HMR works where supported; no privileged preview access; controlled fixture processes clean up. Inspect real Electron focus, shortcuts, overlays, resize and screenshots. Record basic resource measurements and platform limitations where runnable.

**M0-B: Environment lifecycle.** Disposable Git repository, two worktrees, distinct leases, approved file copying and setup/run commands. Verify distinct service responses, occupied ports, concurrent allocation, failed setup, repeated stop/start and preservation of dirty files. No orphaned owned processes or unsafe cleanup in supported fixtures.

**M0-C: Agent and session lifecycle.** Validate terminal fidelity, reconnect, resize, cancellation, bounded output and documented agent status signals. Evaluate direct PTY versus established persistence infrastructure. Use fixture CLIs in automated tests; authenticated provider tests are opt-in. Start with Claude Code, Codex and custom interactive commands; add provider awareness only where supported. Test packaging and runtime on intended platforms early.

## First usable product

**M1: Runnable workspace.** Import repository, configure environment recipe, create worktree, provision ports and files, run setup, launch shell/agent and development server, display correct preview, stop/archive safely.

**M2: Parallel development and attention.** Multiple workspaces and sessions, independently runnable services, fast switching and persistent context. Compare bounded navigation prototypes (project-first, attention-first or hybrid) using the same representative scenarios; select the simplest coherent design. Implement reliable attention signals and a direct route to actionable context, initially considering a Next Action command. Verify isolation, recovery, status accuracy, focus preservation and resource behavior under concurrency. Never equate agent completion with reviewed work.

**M3: Verification loop.** Git changed files and readable diff, correct preview, clear process/environment status and available check evidence, retry, external tool integration, safe archive and recovery. Test the inspect/refine loop without losing context; distinguish inspection, review and completion. Use real projects and begin building the ADE in itself as soon as practical.

**M4: Daily-use hardening.** Compare real workflows against relevant alternatives using PRODUCT.md; track workflow friction, cognitive load, latency, memory, reliability and reasons for switching tools. Fix high-impact issues before expanding scope. Prioritize remote execution, deeper review/preview capabilities and persistent runtimes based on evidence.

## Acceptance and progress

Each slice requires applicable automated checks, real integration evidence, proportionate independent review and visual verification for significant UI changes. Use disposable fixtures for destructive and OS-level scenarios. Keep untested claims open; resolve material correctness or safety issues before advancing.

Maintain a short current checkpoint here: active task, verified outcomes, unverified checks, blockers and next action. The roadmap is a revisable delivery plan, not a record of completed work. Replace stale status rather than accumulating transcripts. For autonomous sequences, continue only after the current gate is satisfied or the user explicitly accepts a documented limitation.

### Checkpoint

**Active:** M0-A desktop shell is complete, with CI green on Linux. M0-B environment lifecycle is drafted with unit tests in a side branch and is under independent review. M0-C research on agent status signals and on direct PTY versus tmux is in progress.

**Verified (automated, Linux aarch64, headless Electron):** build, type-check, lint, format and unit tests (`pnpm check`); 27 end-to-end gates (`pnpm test:e2e`); a packaged build that runs a real shell (`pnpm test:package`). Every end-to-end teardown asserts a clean exit (code 0, no signal). They cover:

- Shell commands, PTY size before and after resize, and no resize feedback loop.
- Renderer reload keeps the same shell, screen and terminal modes, mouse encoding and cursor included. Quit or SIGKILL of the runtime ends the shell.
- A crashed window renderer reloads and reattaches to the same shell.
- Plain Ctrl+R reaches the shell.
- The preview renders the fixture with no bridge, Node, popups or permissions, and refuses navigation to other origins. Frames inside it may follow redirects.
- Preview reload and Vite HMR work, and application shortcuts work from inside the preview.
- A crashed preview shows its failure and loads again on request.
- The palette swaps the preview for a snapshot, and the native view stays aligned with its pane at 1x and 1.5x.
- The fixture server stops on quit and on SIGKILL.
- Keyboard shortcuts, the command palette, and confirmation before closing a busy terminal or quitting with running jobs.
- Closing the window with the preview open quits cleanly, and a refused navigation keeps terminal output streaming.

**Independent review** (thermo-nuclear, 61c0a15..8378ff5): window close and quit crashed the main process at teardown, which earlier green runs hid in core dumps. Fixed, along with frame redirects, stream loss on refused navigations, binary terminal input, preview crash status and process-group ID reuse. A crashed app renderer now reloads. Open from the review: the fixture server check accepts any HTTP response on its port.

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
- The sidebar does not yet show whether a terminal is busy.

**Blockers:** none.

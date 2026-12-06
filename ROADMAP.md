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

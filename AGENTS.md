# Engineering guide

Build an open-source agentic development environment (ADE) that developers prefer to every alternative because it keeps them in flow. Optimize for product quality and velocity: build like a pragmatic solo founder, not an enterprise engineering organization. Be ambitious about functionality, UX and visual polish, and conservative about architecture and implementation complexity.

## Context

- `VISION.md`: purpose and product principles.
- `PRODUCT.md`: strategy, workflows and scope.
- `ARCHITECTURE.md`: technical decisions and safety invariants.
- `DESIGN.md`: interaction model and visual standards.
- `ROADMAP.md`: what we are building next.

Read what the task touches. Inspect the existing code before changing it. Code and running behavior are evidence; plans are not.

## How we work

- Ship functional, polished increments quickly. Each slice should be something you would want to use.
- Prefer the straightforward implementation and a mature library over custom infrastructure. Before solving a hard problem from scratch, look at how a good open-source project solved it.
- Apply pstack's poteto-mode in proportion to risk, not mechanically. Use Impeccable and Emil Kowalski's design-engineering guidance for significant UI work.
- Skip exhaustive planning, speculative edge cases, unnecessary abstractions and repeated reviews.
- Make reasonable, reversible decisions yourself and note the material ones in the PR. Ask only about consequential product direction, changes to the invariants below and irreversible operations.

## Invariants

These never bend for speed: user data and uncommitted work, Git integrity (no default force, act only on worktrees Git attributes to the workspace), security (renderer and preview isolation, secrets) and process ownership (never stop what Disnodo does not own, leave no orphans). A change to one of them gets a test at a real boundary that fails without the change. Everything else may ship with reasonable, reversible imperfections.

## Verification

Validate features by using them in the running application, launched through the end-to-end harness and never on the user's own state. A passing test suite is not a substitute for an experience you have actually looked at. Add tests only where a regression would be costly or hard to notice; keep them cheap and behavioral. Run the checks your change touches while iterating, and `pnpm check` plus the end-to-end specs it touches before a merge; CI does not run on pull requests. Report what you ran and saw, and what you did not.

## Delivery

Use strict TypeScript, idiomatic React and Node, and the repository's scripts and package manager. Commit coherent slices, open one PR per slice, and merge it once its local checks pass, noting in the PR what you ran. While the repository is private, CI runs only when started by hand, so do not start it unless asked. Fix a clash with master forward. Force-pushing a pull request's own branch is fine when needed, for example after a rebase; use `--force-with-lease`. Never force-push master or rewrite its history. Never discard work, expose secrets, bypass security controls or publish releases without explicit authorization. Do not run real authenticated agents in automated tests without consent.

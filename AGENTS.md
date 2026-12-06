# Engineering guide

Build an exceptionally crafted open-source agentic development environment (ADE) that keeps developers in flow. Optimize for the complete development loop, not feature count, agent throughput or architectural novelty.

## Context

- `VISION.md`: enduring purpose and product principles.
- `PRODUCT.md`: current strategy, workflows, capabilities and scope.
- `ARCHITECTURE.md`: technical decisions, ownership and safety invariants.
- `DESIGN.md`: interaction model, visual standards and usability validation.
- `ROADMAP.md`: implementation order, acceptance gates and current progress.

Read these when onboarding; consult the relevant sections thereafter. Vision governs strategy; strategy governs scope; design and architecture describe current solutions. Preserve the purpose while evolving reversible mechanisms when evidence warrants. Do not treat illustrative concepts as required features. Inspect the working tree, existing code and tests before changing anything. Treat code and verified results as evidence, not generated plans as proof.

## Working method

Use pstack's poteto-mode and its appropriate playbook when available for substantial tasks. Follow the installed skill rather than duplicating its workflow here. For significant UI changes, use Impeccable for product design and Emil Kowalski's design-engineering guidance for interaction craft. If skills are unavailable, apply equivalent engineering and design checks. Skills are development tools, not runtime dependencies.

- Define a small outcome and observable acceptance criteria. Investigate uncertainties that actually affect the result. Evaluate new scope against PRODUCT.md; do not implement opportunistic features without authorization.
- Prefer the simplest complete implementation, grounded in existing code and verified library behavior. Parallelize independent tasks only; avoid redundant investigation, competing implementations and review loops without purpose.
- Reproduce bugs before fixing them when practical. Add regression tests and exercise real integration boundaries. Independently review consequential changes; resolve material findings and reverify.
- Run relevant repository checks and inspect the actual UI for meaningful visual or interaction changes. Report what passed, what was not tested and why. Never claim simulated behavior is working functionality.
- Keep changes cohesive and resumable. Record material decisions, verified progress and the next step. Capture recurring failures in tests or tooling instead of growing instruction files.

## Quality bar

Use strict TypeScript, idiomatic React and Node, explicit resource ownership, narrow interfaces, meaningful types, cancellation and timeouts at external boundaries. Prefer mature, compatible dependencies and established primitives over custom infrastructure. Avoid speculative abstractions, unnecessary wrappers, duplicate state, unsafe casts, swallowed errors, suppressed checks and unbounded work. Preserve unrelated changes. Verify licenses and retain required notices for reused code.

Use the repository's package manager and existing scripts; establish standard development, build, type-check, lint, formatting and test commands if absent. Do not execute real authenticated agents in automated tests without consent.

## Autonomy

Own the complete engineering lifecycle: implementation, design execution, debugging, testing, documentation, commits, pushes and CI fixes. Do not ask for approval on reversible choices or wait between routine steps. When evidence warrants changing a significant design or architectural decision, record the problem, selected approach, meaningful rejected alternatives, trade-offs and conditions for reconsideration; escalate only consequential product decisions, significant changes to architectural or security guarantees, irreversible operations and unresolved blockers.

For bounded tasks, stop at the requested acceptance gate. For an explicitly authorized autonomous milestone sequence, continue through gates without asking routine questions. Commit verified slices as small, coherent commits, push them and keep CI green. Investigate and fix in-scope failures; stop on unresolved safety/correctness failures or decisions requiring product direction. Never silently discard work, expose secrets, bypass permissions or security controls, change unrelated global settings, rewrite published history, force-push, publish releases or deploy without explicit authorization.

# Engineering guide

Build an exceptionally crafted open-source agentic development environment (ADE) that keeps developers in flow. Optimize for the complete development loop, not feature count, agent throughput or architectural novelty.

Disnodo is not yet in daily use. Until it is, optimize the work for product learning, time to dogfooding and a pace that lasts, not for coverage or exhaustive verification. Every test, abstraction, instruction and review must earn its maintenance cost.

## Context

- `VISION.md`: enduring purpose and product principles.
- `PRODUCT.md`: current strategy, workflows, capabilities and scope.
- `ARCHITECTURE.md`: technical decisions, ownership and safety invariants.
- `DESIGN.md`: interaction model, visual standards and usability validation.
- `ROADMAP.md`: implementation order, acceptance gates and current progress.

Read these when onboarding; consult the relevant sections thereafter. Vision governs strategy; strategy governs scope; design and architecture describe current solutions. Preserve the purpose while evolving reversible mechanisms when evidence warrants. Do not treat illustrative concepts as required features. Inspect the working tree, existing code and tests before changing anything. Treat code and verified results as evidence, not generated plans as proof.

## Working method

Use pstack's poteto-mode and its appropriate playbook when available for substantial tasks, scaled to the change's risk. Follow the installed skill rather than duplicating its workflow here. For significant UI changes, use Impeccable for product design and Emil Kowalski's design-engineering guidance for interaction craft. If skills are unavailable, apply equivalent engineering and design checks. Skills are development tools, not runtime dependencies.

- Define a small outcome and observable acceptance criteria. Investigate uncertainties that actually affect the result. Evaluate new scope against PRODUCT.md; do not implement opportunistic features without authorization.
- Prefer the simplest complete implementation, grounded in existing code and verified library behavior. When a concrete problem is hard, read how a relevant open-source project solved it, in its source and history, before inventing a solution. Adopt what fits our maturity and architecture, never its complexity or product decisions, and do not assume it chose well. Parallelize independent tasks only; avoid redundant investigation, competing implementations and review loops without purpose.
- Prefer an executable constraint to a sentence: a type, a lint rule, a runtime check or a script. Once one holds a rule, delete the prose that repeated it.
- Keep changes cohesive and resumable. Record material decisions, verified progress and the next step.

## Verification

Match planning, tests, review and fault injection to what a regression would cost. Report what you ran and saw, what was not tested and why. Never claim simulated behavior is working functionality.

- **Guarantees.** Data preservation, security, persistence, concurrency, process ownership, terminal fidelity and the essential workflows of `PRODUCT.md` keep executable tests at real boundaries. For a change to one of them, reproduce a bug before fixing it, commit a test that fails when the change is reverted, and get one independent review. Plant a fault only to show that such a test can fail.
- **Everything else.** Verify ordinary UI, experimental interactions and low-risk behavior by using them in the running application, launched through the end-to-end harness and never on the user's own state. Committing no test is a valid outcome.
- **Tests.** Commit a test when a regression would be consequential, hard to notice or expensive to recover from. Put it at the cheapest layer that can catch the regression, call real code, and assert what a user or caller can observe. Do not commit redundant tests, heavy mocks, assertions on implementation details, or tests that make a reversible design decision expensive to change, such as exact wording, layout and styling. A flaky test is a broken test: fix its cause or delete it. When you touch code whose tests no longer earn their cost, merge or delete them.
- **Checks.** While iterating, run only the checks and specs your change touches. Run `pnpm check` before a push. The full end-to-end and packaged runs are CI's job on the pull request; run them locally only for a change that cuts across the application.

## Quality bar

Use strict TypeScript, idiomatic React and Node, explicit resource ownership, narrow interfaces, meaningful types, cancellation and timeouts at external boundaries. Prefer mature, compatible dependencies and established primitives over custom infrastructure. Avoid speculative abstractions, unnecessary wrappers, duplicate state, unsafe casts, swallowed errors, suppressed checks and unbounded work. Preserve unrelated changes. Verify licenses and retain required notices for reused code.

Use the repository's package manager and existing scripts. Do not execute real authenticated agents in automated tests without consent.

## Autonomy

Own the complete engineering lifecycle: implementation, design execution, debugging, testing, documentation, commits, pushes and CI fixes. Do not ask for approval on reversible choices or wait between routine steps. When evidence warrants changing a significant design or architectural decision, record the problem, selected approach, meaningful rejected alternatives, trade-offs and conditions for reconsideration; escalate only consequential product decisions, significant changes to architectural or security guarantees, irreversible operations and unresolved blockers.

For bounded tasks, stop at the requested acceptance gate. For an explicitly authorized autonomous milestone sequence, continue through gates without asking routine questions. Commit verified slices as small, coherent commits, push them and keep CI green. Investigate and fix in-scope failures; stop on unresolved safety/correctness failures or decisions requiring product direction. Never silently discard work, expose secrets, bypass permissions or security controls, change unrelated global settings, rewrite published history, force-push, publish releases or deploy without explicit authorization.

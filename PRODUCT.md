# Product direction

`VISION.md` defines our purpose. This document describes the current strategy for delivering it, not permanent implementation requirements.

## Strategy

Build an open-source, local-first agentic development environment (ADE) for developers using coding agents in real software projects. Start with intensive agent users, especially frontend and full-stack developers who frequently run, inspect and refine software. The experience must also be valuable with one agent and one task.

Our organizing principle is workspace-first ownership, attention-aware navigation and outcome-oriented interaction. A workspace is a persistent context for accomplishing work, independently runnable where applicable. Agents are interchangeable tools inside it. The developer can create, execute, inspect, review and iterate without losing context. An agent turn ending does not mean the work is finished.

Our initial bet is that dependable environments, trustworthy attention and a short implementation-to-verification loop will outperform fragmented workflows. This is a hypothesis, not a proven competitive advantage.

## Essential workflows

| Workflow | Desired outcome |
| --- | --- |
| Start work | Create or open a task context with minimal setup, reuse project recipes and preserve existing files. Start with Git worktrees for independent changes. |
| Execute | Use native coding agents and real terminals without provider lock-in. Run the application with appropriate environment configuration and ports. |
| Coordinate | Switch among tasks quickly, notice actionable events and reach the relevant context without monitoring every session. |
| Inspect | Open the correct running application, see changed files and diffs, and understand available check results. |
| Refine | Return feedback to the agent in context; evolve toward direct visual and diff feedback where useful. |
| Resume or finish | Restore working context, park or archive safely; distinguish reviewing a result from completing a task. |
| Compose | Open work in preferred external tools and preserve portable files, configurations and workflows. |

## Feature selection

Study maintained open-source ADEs and adjacent tools, their official product documents, recurring issues and actual workflows. Learn from integration, attention management, durable sessions, composability, resource efficiency and artifact-centered interaction. Do not copy interfaces or pursue feature parity for its own sake. Verify demand and competitor claims when they matter; do not treat popularity or a single issue as proof.

Before adding meaningful scope, ask whether it addresses observed friction in the development loop, complements existing capabilities, improves multiple workflows, remains understandable and reversible, and justifies its implementation, maintenance and resource costs. Prefer a small improvement to frequent interactions over a large disconnected feature. Record material product hypotheses and validate them through use.

## Scope and evolution

Start with frictionless local execution, then reliable attention and integrated verification. Evolve remote execution, richer session continuity, visual feedback, review annotations, delivery workflows, structured agent integrations and programmable operations according to observed needs. Strong defaults come first; progressive disclosure and composable operations provide room for advanced workflows.

Not initial goals: a proprietary agent, general-purpose IDE, mandatory cloud/accounts/telemetry, container orchestration, project management suite, autonomous workflow platform, marketplace, mobile client or distributed infrastructure. Reconsider adjacent capabilities only with evidence and explicit product approval. Cooperative development isolation is not a security sandbox.

## Open hypotheses

These are candidates beyond the current strategy. None is scope. A hypothesis becomes a milestone only with evidence from use and explicit product approval.

**Live session brief.** This is a working name, and "semantic observability" names the same idea. We suspect that a developer who supervises agents sees much activity and little of its purpose. Tool calls, commands, file edits and a working indicator show that an agent is busy, not what it is trying to do, so the developer leaves their own work to read the agent's terminal or its transcript. The hypothesis is that a brief for each session reduces those visits. The brief is short, current and in plain language. It says what the agent is doing, why, what it has found and what is still unresolved. It complements attention, which says when the developer is needed, and verification, which shows what the agent accomplished.

That fit with attention and verification makes the hypothesis promising. It is still unvalidated. Demand, achievable accuracy and cost are unknown, and the mechanism, name, placement and appearance are open. The brief earns a place only if those visits and their context switches go down in use, and if its statements hold when checked against the session. `ROADMAP.md` proposes an optional feasibility spike to test it. Any version keeps these limits:

- The developer reads the brief when they choose. It is not a chat or a notification stream, and it never raises attention.
- What Disnodo observed, what the agent reported and what was inferred stay visibly apart, as observed and reported status do today. Neither a reported intent nor an inference reads as verified progress.
- The brief is optional and never delays a terminal or an agent. It is provider-agnostic where practical. It needs no additional subscription and no heavy infrastructure, and it sends no session content anywhere unless the developer chooses that.

## Success

Compare real workflows against relevant alternatives on comparable workloads: task setup, response to an agent request, reaching the correct preview, reviewing and refining changes, resuming interrupted work and concurrent use. Measure time, manual interactions, context switches, errors, attention accuracy, perceived cognitive load, switching/input latency and whole-application resource consumption. For attention, measure what a glance at the sidebar can name, false alarms, how long a request waits and attention events per hour. Record reasons users prefer or leave the product. Establish baselines before making superiority claims. Never trade correctness or clarity for a faster demo. No silent data loss, incorrect previews or misleading status.

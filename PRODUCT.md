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
| Resume or finish | Restore working context and resume interrupted sessions; archive or delete safely; distinguish reviewing a result from completing a task. |
| Compose | Open work in preferred external tools and preserve portable files, configurations and workflows. |

## Feature selection

Study maintained open-source ADEs and adjacent tools, their official product documents, recurring issues and actual workflows. Learn from integration, attention management, durable sessions, composability, resource efficiency and artifact-centered interaction. Do not copy interfaces or pursue feature parity for its own sake. Verify demand and competitor claims when they matter; do not treat popularity or a single issue as proof.

Before adding meaningful scope, ask whether it addresses observed friction in the development loop, complements existing capabilities, improves multiple workflows, remains understandable and reversible, and justifies its implementation, maintenance and resource costs. Prefer a small improvement to frequent interactions over a large disconnected feature. Record material product hypotheses and validate them through use.

## Scope and evolution

Start with frictionless local execution, then reliable attention and integrated verification. Evolve remote execution, richer session continuity, visual feedback, review annotations, delivery workflows, structured agent integrations and programmable operations according to observed needs. Strong defaults come first; progressive disclosure and composable operations provide room for advanced workflows.

Customization is a product pillar, approved on 2026-12-08. One appearance colours the interface, the terminal and code together, and fonts, density and layout follow the developer's taste. Every theme stays legible: contrast is checked, not trusted. Agent providers are a cheap table entry; basic launch support comes first and native status integration follows where a CLI offers hooks.

Not initial goals: a proprietary agent, general-purpose IDE, mandatory cloud/accounts/telemetry, container orchestration, project management suite, autonomous workflow platform, marketplace, mobile client or distributed infrastructure. Reconsider adjacent capabilities only with evidence and explicit product approval. Cooperative development isolation is not a security sandbox.

## Everyday operations

The user approved the usability pass in `ROADMAP.md` on 2026-12-07. This section is its scope.

A tool for daily use needs the plain operations on its own objects: rename, remove, reorder and open elsewhere. A developer who cannot rename or remove a thing works around the tool many times a day. These operations add no workflow. They serve the workflows above, mostly Coordinate, Resume or finish, and Compose. Sort each candidate into one of three groups.

- **Essential.** Established developer tools offer the operation for the same kind of object. Without it, the developer leaves Disnodo to finish an ordinary task or lives with a mistake, such as a misspelt name.
- **Polish.** The operation already has a route, and the candidate is a faster or more comfortable one.
- **Not scope.** The candidate needs a new screen or new stored machinery, or it conflicts with a rule in these documents.

The essential operations are the five slices of the pass: row actions, names and order, outside tools, getting around, and starting a workspace from an existing branch. Permanent removal of a workspace is essential too. It shipped in M3, under the safety rules of `ARCHITECTURE.md`.

Polish, for later, each with the reason it waits:

- Drag to reorder, and reordering projects. The menu and the palette move a workspace first.
- Find in a terminal's scrollback. It helps in a shell and does little in an agent's full-screen interface.
- Reopen a closed session. The process is gone, so reopening could only start a new session in the same workspace, and a new session is one action away already. Resuming a session from an earlier run through its provider is different, and is M4 scope.
- A sheet of every shortcut. The palette lists every command with its key, and tooltips show keys.
- Dropping a file on a terminal to type its path. Other tools let a developer drop files and images on an agent, and use has not shown the need here.
- Collapsing a project's rows, renaming a project and duplicating a workspace. Nothing suggests a need yet.

Not scope, each with the reason:

- Key rebinding. Strong defaults come first. The chords that shadow a program's keys stay recorded limits. Settings for the look, the agents and the editor shipped in M3.
- A trash or a retention period for removed worktrees. Archive is the state that can be restored, and retention is new stored machinery.
- Pinning, sort modes and any list that sorts itself. A row's place is its address.
- Acting on several rows at once. Nothing suggests a need with a handful of workspaces.
- An editor in the app. Disnodo is not a general-purpose IDE. The Files view reads a checkout so a change can be understood, and never edits it.
- Layout presets and rearranging panes. One default layout is the current choice.

None of these lists rests on observed use. They come from the code, from what established tools offer and from faults that users of other ADEs reported. Once Disnodo is in daily use, record each friction met and let that record reorder the polish list. A request seen in another tool's tracker is a lead, not proof.

## Open hypotheses

These are candidates beyond the current strategy. None is scope. A hypothesis becomes a milestone only with evidence from use and explicit product approval.

**Live session brief.** This is a working name, and "semantic observability" names the same idea. We suspect that a developer who supervises agents sees much activity and little of its purpose. Tool calls, commands, file edits and a working indicator show that an agent is busy, not what it is trying to do, so the developer leaves their own work to read the agent's terminal or its transcript. The hypothesis is that a brief for each session reduces those visits. The brief is short, current and in plain language. It says what the agent is doing, why, what it has found and what is still unresolved. It complements attention, which says when the developer is needed, and verification, which shows what the agent accomplished.

That fit with attention and verification makes the hypothesis promising. It is still unvalidated. Demand, achievable accuracy and cost are unknown, and the mechanism, name, placement and appearance are open. The brief earns a place only if those visits and their context switches go down in use, and if its statements hold when checked against the session. Any version keeps these limits:

- The developer reads the brief when they choose. It is not a chat or a notification stream, and it never raises attention.
- What Disnodo observed, what the agent reported and what was inferred stay visibly apart, as observed and reported status do today. Neither a reported intent nor an inference reads as verified progress.
- The brief is optional and never delays a terminal or an agent. It is provider-agnostic where practical. It needs no additional subscription and no heavy infrastructure, and it sends no session content anywhere unless the developer chooses that.

**Context portability and cross-provider handoffs.** We suspect that work is still tied to the agent that started it. A developer who reaches Claude Code's usage limit, or who prefers Codex for the next stage of a task, can already start Codex in the same workspace. The files carry over and the context does not. The developer then rebuilds the objective, constraints, decisions, discoveries, progress and unresolved issues by hand, or the new agent finds them again at a cost. The hypothesis is that an explicit handoff lets the receiving agent resume meaningful work sooner and with fewer mistakes than a fresh start or a retelling. This applies "Work outlives tools": interoperability means more than launching a different agent.

Seamless switching is an experience to validate, not a promise of lossless transfer. Task context can travel: what the work is for, the constraints, the decisions and their reasons, what was found, what is done and verified and what is not. Provider runtime state cannot travel reliably: the conversation itself, cached and reasoning state, tool state, approvals, permission modes, background jobs and credentials. Workspace facts such as the branch, the diff, commits, checks and the service travel already, because they live in the workspace. Disnodo hosts native CLIs in real terminals and does not hold the conversation, so it cannot assume the structured access that tools which own the session have. The live session brief needs much of the same: the session's objective, findings and open issues, drawn from the same sources, with observed, reported and inferred kept apart. The brief serves a person now, and a handoff serves another agent later. A shared mechanism must earn its place in both before either generalizes it. Any version keeps these limits:

- A transfer happens only when the developer asks. They can read and edit everything that will transfer before the receiving agent sees it, including the provider it goes to.
- The transfer adds and never takes away. The original session, its provider's records and the workspace stay as they were.
- Credentials, provider tokens, approvals and permissions never transfer. The receiving agent asks for its own under its provider's rules. Nothing sensitive transfers without the developer seeing it.
- The handoff says where each part came from and when, and whether Disnodo observed it, an agent reported it or a model inferred it. The receiving agent gets it as context, not as verified fact.

The first step is deliberately small. M4 offers a lightweight handoff when a developer needs one: a short note the developer reads and edits, sent to the receiving agent as a plain prompt, so it works with every provider. Extracting context automatically from a session, and any structured format, waits until handoffs in use show what a note leaves out.

## Success

Compare real workflows against relevant alternatives on comparable workloads: task setup, response to an agent request, reaching the correct preview, reviewing and refining changes, resuming interrupted work and concurrent use. Measure time, manual interactions, context switches, errors, attention accuracy, perceived cognitive load, switching/input latency and whole-application resource consumption. For attention, measure what a glance at the sidebar can name, false alarms, how long a request waits and attention events per hour. Record reasons users prefer or leave the product. Establish baselines before making superiority claims. Never trade correctness or clarity for a faster demo. No silent data loss, incorrect previews or misleading status.

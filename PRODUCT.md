# Product direction

`VISION.md` defines the purpose. This document describes the current strategy for reaching it. It is not a list of permanent requirements.

## Strategy

Disnodo is an open-source, local-first agentic development environment (ADE) for developers who use coding agents in real software projects. It serves heavy agent users first, especially frontend and full-stack developers who often run, inspect and refine software. It must also be useful with one agent and one task.

The workspace owns the work. A workspace is a persistent context for one piece of work, and it can run on its own where the project allows. Agents are interchangeable tools inside it. Navigation follows what needs attention, and interaction aims at the outcome, not at the conversation. The developer creates, runs, inspects, reviews and iterates without losing context. The end of an agent's turn does not mean the work is finished.

The bet is that dependable environments, trustworthy attention and a short loop from change to verification beat fragmented workflows. This is a hypothesis, not a proven advantage.

## Essential workflows

| Workflow | Desired outcome |
| --- | --- |
| Start work | Create or open a task context with minimal setup, reuse project recipes and preserve existing files. Start with Git worktrees for independent changes. |
| Execute | Use native coding agents and real terminals without provider lock-in. Run the application with appropriate environment configuration and ports. |
| Coordinate | Switch among tasks quickly, notice actionable events and reach the relevant context without monitoring every session. |
| Inspect | Open the correct running application, see changed files and diffs, and understand available check results. |
| Refine | Return feedback to the agent in context, as diff comments today and as direct visual feedback where useful. |
| Resume or finish | Restore the working context and resume interrupted sessions. Archive or delete safely. Keep reviewing a result distinct from completing a task. |
| Compose | Open work in preferred external tools and preserve portable files, configurations and workflows. |

## Feature selection

Study maintained open-source ADEs and adjacent tools: their product documents, recurring issues and actual workflows. Learn from how they handle integration, attention, durable sessions, composability, resource use and artifact-centered interaction. Do not copy interfaces or chase feature parity. Verify demand and competitor claims when they matter. Popularity or a single issue is not proof.

Before adding meaningful scope, ask whether it addresses observed friction in the development loop, complements existing capabilities, improves multiple workflows, remains understandable and reversible, and justifies its implementation, maintenance and resource costs. Prefer a small improvement to frequent interactions over a large disconnected feature. Record material product hypotheses and validate them through use.

## Scope and evolution

Local execution, attention and integrated verification come first. Remote execution, richer session continuity, visual feedback, delivery workflows, structured agent integrations and programmable operations follow observed needs. Strong defaults come first. Progressive disclosure and composable operations leave room for advanced workflows.

Customization is a product pillar. One appearance colours the interface, the terminal and code together, and fonts, density and layout follow the developer's taste. Every theme stays legible because a test checks its contrast. Adding an agent provider is one table entry. Basic launch support comes first, and native status follows where a CLI offers hooks.

Out of scope: a proprietary agent, a general-purpose IDE, required cloud services, accounts or telemetry, container orchestration, project management, an autonomous workflow platform, a marketplace, a mobile client and distributed infrastructure. Reconsider an adjacent capability only with evidence and explicit product approval. Workspace isolation keeps work apart. It is not a security sandbox.

## Everyday operations

A tool for daily use needs the plain operations on its own objects: rename, remove, reorder and open elsewhere. A developer who cannot rename or remove a thing works around the tool many times a day. These operations add no workflow. They serve the workflows above, mostly Coordinate, Resume or finish, and Compose. `DESIGN.md` sets how they behave. Sort each candidate operation into one of three groups.

- **Essential.** Established developer tools offer the operation for the same kind of object. Without it, the developer leaves Disnodo to finish an ordinary task or lives with a mistake, such as a misspelt name.
- **Polish.** The operation already has a route, and the candidate is a faster or more comfortable one.
- **Not scope.** The candidate needs a new screen or new stored machinery, or it conflicts with a rule in these documents.

The essential operations are built: row actions, rename and reorder, opening in outside tools, keys to get around, starting a workspace from an existing branch, and permanent removal under the safety rules of `ARCHITECTURE.md`.

Polish waits. Each item has the reason it waits:

- Drag to reorder, and reordering projects. The menu and the palette move a workspace first.
- Find in a terminal's scrollback. It helps in a shell and does little in an agent's full-screen interface.
- Reopen a closed session. The process is gone, so reopening could only start a new session in the same workspace, and a new session is already one action away. Resuming a session through its provider is different, and `ROADMAP.md` covers it.
- A sheet of every shortcut. The palette lists every command with its key, and tooltips show keys.
- Dropping a file on a terminal to type its path. Other tools let a developer drop files and images on an agent, and use has not shown the need here.
- Collapsing a project's rows, renaming a project and duplicating a workspace. Nothing suggests a need yet.

These are not scope, each for the reason given:

- Key rebinding. Strong defaults come first. Chords that hide a key from the program in a terminal stay documented limits.
- A trash or a retention period for removed worktrees. Archive is the state that can be restored, and retention is new stored machinery.
- Pinning, sort modes and any list that sorts itself. A row's place is its address.
- Acting on several rows at once. Nothing suggests a need with a handful of workspaces.
- A full editor in the app. Disnodo is not a general-purpose IDE. Files edits one file at a time by hand, for the small fix that is quicker to type than to ask an agent for: highlighting, search, undo and an explicit save. Tabs, language servers, completion, extensions and creating, renaming or deleting files stay out. Real editing work belongs in the developer's own editor, which Disnodo opens a workspace in.
- Layout presets and rearranging panes. One default layout is the current choice.

None of these lists rests on observed use. They come from the code, from what established tools offer and from faults that users of other ADEs reported. Record each friction met in daily use and let that record reorder the polish list. A request in another tool's tracker is a lead, not proof.

## Open hypotheses

These are candidates beyond the current strategy. None is scope. A hypothesis enters the roadmap only with evidence from use and explicit product approval.

**Live session brief.** This is a working name. A developer who supervises agents sees much activity and little of its purpose. Tool calls, commands, file edits and a working indicator show that an agent is busy, not what it is trying to do, so the developer leaves their own work to read the agent's terminal or its transcript. The hypothesis is that a brief for each session reduces those visits. The brief is short, current and in plain language. It says what the agent is doing, why, what it has found and what is still unresolved. It complements attention, which says when the developer is needed, and verification, which shows what the agent accomplished.

The brief fits beside attention and verification, but it is unvalidated. Demand, achievable accuracy and cost are unknown, and the mechanism, name, placement and appearance are open. The brief earns a place only if those visits and their context switches go down in use, and if its statements hold when checked against the session. Any version keeps these limits:

- The developer reads the brief when they choose. It is not a chat or a notification stream, and it never raises attention.
- What Disnodo observed, what the agent reported and what was inferred stay visibly apart, as observed and reported status do today. Neither a reported intent nor an inference reads as verified progress.
- The brief is optional and never delays a terminal or an agent. It is provider-agnostic where practical. It needs no additional subscription and no heavy infrastructure, and it sends no session content anywhere unless the developer chooses that.

**Context portability and cross-provider handoffs.** Work is still tied to the agent that started it. A developer who reaches Claude Code's usage limit, or who prefers Codex for the next stage of a task, can already start Codex in the same workspace. The files carry over and the context does not. The developer then rebuilds the objective, constraints, decisions, discoveries, progress and unresolved issues by hand, or the new agent finds them again at a cost. The hypothesis is that an explicit handoff lets the receiving agent resume useful work sooner, and with fewer mistakes, than a fresh start or a retelling. This applies the principle "Work outlives tools". Interoperability means more than launching a different agent.

A smooth switch is an experience to validate, not a promise of lossless transfer. Task context can travel: what the work is for, the constraints, the decisions and their reasons, what was found, what is done and verified and what is not. Provider runtime state cannot travel reliably: the conversation itself, cached and reasoning state, tool state, approvals, permission modes, background jobs and credentials. Workspace facts such as the branch, the diff, commits, checks and the service travel already, because they live in the workspace. Disnodo hosts native CLIs in real terminals and does not hold the conversation, so it cannot assume the structured access that tools which own the session have. The live session brief needs much of the same: the session's objective, findings and open issues, drawn from the same sources, with observed, reported and inferred kept apart. The brief serves a person now, and a handoff serves another agent later. A shared mechanism must earn its place in both before either generalizes it. Any version keeps these limits:

- A transfer happens only when the developer asks. They can read and edit everything that will transfer before the receiving agent sees it, including the provider it goes to.
- The transfer adds and never takes away. The original session, its provider's records and the workspace stay as they were.
- Credentials, provider tokens, approvals and permissions never transfer. The receiving agent asks for its own under its provider's rules. Nothing sensitive transfers without the developer seeing it.
- The handoff says where each part came from and when, and whether Disnodo observed it, an agent reported it or a model inferred it. The receiving agent gets it as context, not as verified fact.

The first step is small. `ROADMAP.md` plans a lightweight handoff: a short note the developer reads and edits, sent to the receiving agent as a plain prompt, so it works with every provider. Automatic extraction from a session, and any structured format, wait until handoffs in use show what a note leaves out.

## Success

Compare real workflows against relevant alternatives on comparable workloads: task setup, response to an agent request, reaching the correct preview, reviewing and refining changes, resuming interrupted work and concurrent use. Measure time, manual interactions, context switches, errors, attention accuracy, perceived cognitive load, switching and input latency, and the resource use of the whole application. For attention, measure what a glance at the sidebar can name, false alarms, how long a request waits and attention events per hour. Record reasons users prefer or leave the product. Establish baselines before claiming to be better. Never trade correctness or clarity for a faster demo. Silent data loss, a wrong preview and a misleading status are never acceptable.

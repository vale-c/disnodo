# Product

Disnodo keeps developers in flow however many agents, tools or tasks they work with. Coding agents produce more software. Disnodo makes that output useful by shortening the loop from an intention to a verified result: run the work, inspect it, refine it. The goal is to get more done while managing less.

## Principles

- **Human attention is scarce.** Surface what needs judgment and keep everything else reachable without asking for attention.
- **Work outlives tools.** Organize around persistent workspaces, not agents, conversations, terminals or providers. Agents are interchangeable tools inside a workspace.
- **Creation and verification belong together.** Inspecting and refining a result is as close as starting the work.
- **Strong defaults, open composition.** A coherent experience out of the box, a few building blocks that compose, existing tools kept.
- **Craft is functional.** Speed, responsiveness, accessibility and visual refinement change how well people work.
- **Ownership stays with the developer.** Local control, portable files and free choice of provider.

## Who and what

Heavy agent users first, especially frontend and full-stack developers who run, inspect and refine software often. It must also be good with one agent and one task.

| Workflow | Outcome |
| --- | --- |
| Start | A task context with minimal setup, project recipes reused, existing files preserved. |
| Execute | Native agents in real terminals, the app running with its own environment and ports. |
| Coordinate | Switch tasks fast and notice what needs you without watching every session. |
| Inspect | The right running app, the diff and the checks, within reach. |
| Refine | Feedback to the agent in context: diff comments, inspected elements, console errors. |
| Reopen or finish | Reopen stopped conversations in place; archive or delete safely. |
| Compose | Open work in the developer's own editor and tools. |

Before adding scope, ask whether it removes observed friction from that loop, strengthens existing capabilities and justifies its maintenance. Prefer a small improvement to a frequent interaction over a large disconnected feature. Customization is a pillar: one appearance colours the interface, terminal and code, and adding an agent provider is one table entry.

## Out of scope

A proprietary agent, a general-purpose IDE (the file editor stays a one-file quick fix), required cloud services, accounts or telemetry, container orchestration, project management, an autonomous workflow platform or lead agent, a marketplace or plugins, a mobile client, a chat UI that replaces the terminal, key rebinding, a trash for removed worktrees, self-sorting lists, multi-row actions and layout presets. Workspace isolation keeps work apart; it is not a security sandbox. Reconsider any of these only with evidence from use and the owner's approval.

## Now

1. **Daily use.** The owner works a full week in Disnodo and keeps a friction log. The log, not this list, decides what comes next.
2. **Integration reliability.** A consented smoke run against the real agent CLIs. macOS arm64 is validated by hand (issue #63) and not yet supported.
3. **UX refinement** from the friction log, then speed budgets for cold start, workspace switch and terminal echo.
4. **Provider coverage.** Native status for Antigravity, OpenCode and Grok Build, and resume for Antigravity and OpenCode.
5. **Distribution.** Signed builds with in-app updates. Publishing a release needs the owner's go-ahead.

Next architectural direction, after that: remote workspaces over the system `ssh` with strict host verification and no stored credentials. Windows waits for demand.

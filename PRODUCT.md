# Product

Disnodo keeps developers in flow however many agents, tools or tasks they work with. Coding agents produce more software. Disnodo makes that output useful by shortening the loop from an intention to a verified result: run the work, inspect it and refine it. The goal is to get more done while managing less.

## Principles

- **Human attention is scarce.** Surface what needs judgment. Keep everything else reachable without asking for attention.
- **Work outlives tools.** Organize around persistent tasks, not agents, conversations, terminals or providers. Agents are interchangeable tools inside a task.
- **Creation and verification belong together.** Inspecting and refining a result is as close at hand as starting the work.
- **Strong defaults, open composition.** Give a coherent experience out of the box and a few building blocks that compose, and keep existing tools.
- **Craft is functional.** Speed, responsiveness, accessibility and visual refinement change how well people work.
- **Ownership stays with the developer.** Control stays local, files stay portable and the developer chooses the provider.

## Who it is for

Heavy agent users come first, especially frontend and full-stack developers who run, inspect and refine software often. Disnodo must also be good with one agent and one task.

| Workflow | Outcome |
| --- | --- |
| Start | A task with minimal setup. Project recipes are reused and existing files are preserved. |
| Execute | Native agents in real terminals, and the app running with its own environment and ports. |
| Coordinate | Fast task switching, and a clear view of what needs you without watching every agent. |
| Inspect | The right running app, the diff and the checks, within reach. |
| Refine | Feedback to the agent in context: diff comments, inspected elements and console errors. |
| Reopen or finish | Stopped conversations reopen in place. Archive and delete are safe. |
| Compose | Work opens in the developer's own editor and tools. |

Before you add scope, check that it removes observed friction from that loop, strengthens existing capabilities and justifies its maintenance. Prefer a small improvement to a frequent interaction over a large disconnected feature. Customization is a pillar. One appearance colours the interface, the terminal and the code.

## Out of scope

Disnodo does not build these:

- A proprietary agent.
- A general-purpose IDE. The file editor stays a one-file quick fix.
- Required cloud services, accounts or telemetry.
- Container orchestration or project management.
- An autonomous workflow platform or a lead agent.
- A marketplace or plugins.
- A mobile client.
- A chat UI that replaces the terminal.
- Agents that keep running after Disnodo quits. Disnodo keeps the work, not the processes.
- Key rebinding, a trash for removed worktrees, self-sorting lists, multi-row actions or layout presets.

Task isolation keeps work apart. It is not a security sandbox.

On 2026-12-10, five features were removed because no one used them: agent-to-agent delegation through a `disnodo` command, Compare agents, a follow-up queue, handoff to another agent, and loading a pull request's failed checks or review into the agent. Reconsider any item in this section only with evidence from daily use and the owner's approval.

## Now

1. **Daily use.** The owner works a full week in Disnodo and keeps a friction log. No new features land during that week. The log, not this list, decides what comes next.
2. **Integration reliability.** Run a smoke test against the real agent CLIs. macOS arm64 is checked by hand in issue #63 and is not supported yet.
3. **UX refinement** from the friction log. Then set speed budgets for cold start, task switching and terminal echo.
4. **Provider coverage.** Native status for Antigravity, OpenCode and Grok Build. Resume for Antigravity and OpenCode.
5. **Distribution.** Signed builds with in-app updates.

After that, the next architectural direction is remote tasks over the system `ssh`, with strict host verification and no stored credentials. Windows waits for demand.

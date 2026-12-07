# Roadmap

What we are building next, in order. Git history holds what was built and how it was verified; the detailed records and known limits up to M2 are in this file at commit `5325ca5`.

## Done

- **M0, foundation.** Secure Electron shell, real PTY terminals that survive renderer reloads, isolated preview, environment and agent lifecycles.
- **M1, runnable workspace.** Import a repository, approve a recipe, create a worktree with leased ports and copied files, run setup, start terminals, agents and the service, see the right preview, stop and archive safely.
- **M2, parallel work and attention.** Status in every row, fixed slots (`Alt 1`–`9`), attention that survives a relaunch, Next and Back, Peek. Next stays the main route. The Timetable look stays on trial until the user decides by using it.
- **Usability pass.** Row actions, rename and reorder, outside tools, previous workspace, start from an existing branch.

## M3: review loop

Goal: Disnodo becomes the place you start a task, review what the agent did, send feedback and ship it. Build Disnodo in itself as soon as practical. One PR per slice, in this order:

1. **Delete a workspace.** A delete action on active and archived workspaces. The dialog names the folder, says the branch stays and that ignored files go with the folder. With a clean worktree it runs `git worktree remove` without force. With uncommitted changes it lists them and offers only a separate, clearly destructive "Delete and discard N files". It acts only on a folder Git lists as the workspace's worktree, shows Git's error in full when Git refuses, and frees the port lease.
2. **Changes pane.** A Changes tab beside Preview: changed files against the base branch, uncommitted work included, with counts; split and unified diffs with syntax highlighting from a mature library; live refresh while the agent works; `+42 −7` on the workspace row.
3. **Settings.** One panel, also reachable from the palette, for the choices that are scattered or missing today: theme (system, light, dark), default agent, default editor, the sidebar look and extra arguments per agent. Values live in the existing state store. Model and sign-in stay inside each agent CLI.
4. **One-step new task.** Type a prompt and pick an agent; Disnodo names the branch, creates the workspace, runs setup and starts the agent with the prompt. Stretch: the same prompt to two agents in separate workspaces, compared in the Changes pane.
5. **Review into the agent.** Comment on diff lines and send the comments, with file and line references, to the workspace's agent. Mark files reviewed. Discard one file's changes after confirmation.
6. **Ship it, if it still makes sense after slices 1–5.** Commit, push and open a pull request through `gh` from the Changes pane; show the PR's checks and review state on the row; after merge, offer to archive or delete the workspace.

## Later

Driven by friction met in daily use, not by this list: remote execution, a live session brief, handing a task from one agent to another, persistent runtimes, the polish list in `PRODUCT.md`.

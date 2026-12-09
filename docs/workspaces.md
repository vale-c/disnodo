# Workspaces

This page explains how Disnodo turns a repository into workspaces that run, how it finds the right page to preview and what survives each interruption.

## Projects, recipes and approval

A project is a Git repository's main worktree. Adding any folder inside a repository, a linked worktree included, adds that main worktree, and adding it again selects the existing project. Bare repositories and repositories without a commit are refused, because there is nothing to branch a workspace from. A Git URL or a GitHub `owner/repo` is cloned first, and a new repository is created first, each into a folder the developer chooses and that must not exist yet.

A project's recipe lives in `.disnodo/environment.json` in the main checkout. It has three parts: a setup command, a run command, and untracked files to copy into each new workspace, such as `.env.local`. Without a recipe, Disnodo suggests one from the project's manifests: install with the project's package manager, run its `dev` or `start` script, and copy the ignored `.env` files at its root. The package manager is the one `package.json`'s `packageManager` field names, else the one whose lockfile the project has, else npm. When the PATH Disnodo reads from the login shell lacks it, the recipe form and the Browser say so, with the fix: `corepack enable` for pnpm and Yarn when corepack is there, otherwise installing it. A setup or service that exits 127 names the command its shell could not find, with the same fix.

No command runs until the user approves the exact recipe. The approval form opens beside the header's Run, the first time Run finds no approved recipe, and from Run's menu afterwards. It shows each command in full, and the form scrolls to the end of it. A recipe whose commands or file paths hold line breaks, control characters, bidirectional overrides, characters that draw nothing, or any blank but the plain space is refused, so no part of a command can hide from review. An approval records the recipe's fingerprint, and Disnodo reads the file again before every setup and start. A recipe that changed on disk is refused, and Run then opens the change for review. An agent asked to write the recipe from that form writes the file only: it reaches the same review before anything runs. Disnodo reads it from the main checkout, never from a workspace, so a workspace's branch cannot change what runs.

## Creating a workspace

The form shows what creating will make before anything is made: the branch, its base, the folder, and what runs next. Creating then claims the folder and the branch atomically, adds the worktree, leases a block of ports, copies the approved files, runs setup and starts the service. A failed step shows its output and retries. A failed creation removes only what it can show is its own.

A name whose branch or folder is taken is refused with "Give the workspace another name." Archiving and forgetting keep the branch, so this is common. Disnodo does not pick `fix-login-2` by itself. The plan the form shows stays what is created. When the branch in the way is one that no folder has, the refusal adds that the workspace can start on that branch.

A workspace can also start on a local branch that exists. "Use an existing branch…" in the form lists the project's local branches, the ones no folder has first. The workspace takes the branch as it is: no branch is made, and the folder comes from the workspace's name. Git allows a branch one folder at a time, so a branch that a folder has checked out is refused, with the folder and its workspace named. A folder deleted by hand still counts for Git until `git worktree prune` runs, and the refusal says so. Disnodo prunes nothing itself.

Only a local branch is matched, by its exact name. A tag, a remote's branch and a revision such as `main@{1}` are refused, because Git would make a branch or detach the checkout for those. To start on a branch that only a remote has, make it local first, for example with `git branch <name> origin/<name>` in a terminal of the project. A second name for a branch, which is a symbolic ref under `refs/heads`, is refused too, because Git would check the branch itself out in a second folder. The list offers the 500 local branches with the latest commits, and the form has no field to type another name. A creation that fails keeps the branch, because a failed creation deletes only what it made, and here it made no branch.

## Finding the page

The service gets `PORT`, the first port of its lease, and `DISNODO_PORT_BASE` and `DISNODO_PORT_COUNT` for the rest. The preview shows a listener that answers HTTP among the TCP ports that the service's own process group holds, `PORT` first, then the rest of the lease. So a page never belongs to another program, and a service that ignores `PORT`, such as Vite's default `vite` command, still gets the right preview.

Until `PORT` answers, another listener that answers stands in, and Disnodo keeps looking for `PORT` for a minute. So a service that opens an API port before its web server, as `concurrently` setups often do, still ends on the web server.

Disnodo leaves out ports that its own runtime listens on. Chromium opens listeners without close-on-exec, so every child of the runtime inherits them, and a service would otherwise be credited with a port it never opened.

The probe backs off from 150 ms to 1 s between looks. New output cuts the second half of each wait short, because servers print as they start listening. On a Vite fixture that answers 170 ms after it starts, the page is found a median of 266 ms after the click.

An address typed into Browser's field replaces the service's page for that workspace and holds when the service restarts. It may be any loopback address, so a server started by hand previews without a recipe. While Browser has no page, it lists the ports that processes in the workspace's own terminal sessions listen on (read from `/proc` on Linux and `lsof` on macOS), checked every two seconds while the list shows. A server another program started is never listed, even on the same machine.

These alternatives were rejected:

- Probing the leased port only. It shows another program's page when the service ignores `PORT` and something else holds the port.
- Reading the URL the server prints. The format differs for every tool, and a printed URL can belong to a proxy or a different process.

## What survives each interruption

| Event | Service and setup | Worktree, branch and files | Leases, approvals and workspace records |
| --- | --- | --- | --- |
| Stop | Ends the service's process group: `SIGTERM`, then `SIGKILL` after 5 seconds. Repeating it is harmless. | Kept | Kept |
| Archive | Asks before it ends terminal jobs, cancels setup and stops the service. Refuses while processes the service left behind still hold its ports. A start, setup or terminal that arrives meanwhile is refused. | Kept | Kept, with the service's output. Restore makes it active again and starts nothing. |
| Delete | Stopped, as for Archive. | The folder is removed and the branch stays. Uncommitted work is refused unless the developer discards exactly what the question named. A locked worktree is refused. | Removed |
| Forget | Allowed only when the folder is gone or its creation was interrupted. | The branch and any files left in the folder stay. | Removed |
| Quit | Stopped, after Disnodo asks about running terminal jobs. With **Keep running after quit** on, a service started while it was on keeps running in the session runtime. Setup is always cancelled. | Kept | Kept |
| App crash | Ended by each supervisor once the app's lifeline pipe closes. A service the session runtime runs keeps running. | Kept | Kept |
| Session runtime crash | Its services end by the same lifeline, which the runtime holds: `SIGTERM`, then `SIGKILL` after 5 seconds. Each reads as ended. | Kept | Kept |
| Relaunch | Nothing starts. A service the session runtime kept shows as running again, with its page and the output it wrote meanwhile, or as exited if it ended while Disnodo was closed. | Kept. A folder deleted outside Disnodo shows as missing, with Forget as the way out. Until Disnodo has checked a worktree, it offers no Forget. | Kept |

End-to-end tests cover every row: `e2e/workspaces.spec.ts`, `e2e/preview.spec.ts` for quit, and `e2e/persistent.spec.ts` for services the session runtime keeps. The refusals for held ports and unchecked worktrees have unit tests in `src/core/workspace/manager.test.ts`. Terminals follow [terminal-sessions.md](terminal-sessions.md).

## Limits

- Owned processes and listener attribution need POSIX. Listener attribution reads procfs on Linux and asks `lsof` on macOS.
- Services and setup inherit the runtime's file descriptors that lack close-on-exec, such as Chromium's listeners. Disnodo does not credit them to a service, but it does not close them either, because a POSIX shell cannot portably close descriptors above 9.
- A service killed by a signal reports exit code 128 plus the signal's number, as shells do, such as 137 for `SIGKILL`.
- A project whose folder is deleted or moved stays in the sidebar and says its folder is gone, until it is forgotten or the folder is moved back.
- Workspaces live in a folder named after the project, so two projects whose folders share a name share it, and a workspace name one of them uses is refused for the other.
- A creation that a Git hook fails after the hook wrote files keeps the folder, with the branch checked out in it, because those files may be someone's work. The error says that the folder was kept. Run `git worktree remove <folder>` in the project to clear it.
- A refusal for a folder that is gone names `git worktree prune`, which drops every worktree of the project whose folder is gone and not locked, not only the one named.
- Repository scripts run with the user's permissions. Worktrees and browser partitions isolate files and cookies, not processes.

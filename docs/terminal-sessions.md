# Terminal sessions

This page explains how Disnodo keeps terminals alive, what survives each kind of interruption and how Disnodo learns what an agent inside a terminal is doing. It also explains two decisions: direct PTYs instead of tmux, and OSC 7501 as the source of agent status.

## The main process owns every terminal

`TerminalHost` in the main process owns each terminal as a node-pty process. A headless xterm.js mirror in `TerminalSession` reads the same output and keeps the screen, 5,000 lines of scrollback, and the terminal modes, such as mouse reporting and the cursor style. When a window attaches, the main process sends a serialized snapshot of the mirror and then streams live output. The renderer only draws. It holds no session state that a reload could lose.

A window's terminal answers a program's queries, such as device attributes and the cursor position. While no window is attached, the mirror answers them instead, so a program that waits for an answer does not stall during a reload. A query that arrives within the moment a window attaches or detaches can get two answers or none.

## What survives each interruption

| Interruption | Shell and its jobs | Screen and scrollback | Agent status records |
| --- | --- | --- | --- |
| Window reload | Keep running | Restored from the mirror | Kept |
| Window renderer crash | Keep running. The window reloads itself, unless it already crashed in the previous 10 seconds. | Restored from the mirror | Kept |
| Quit | End. Disnodo asks first when a job is running. Each shell then gets `SIGHUP`, and `SIGKILL` after 2 seconds. A job that ignores `SIGHUP`, such as one started with `nohup`, keeps running, as it would after any terminal window closes. | Lost | Finished ones kept |
| Main process crash | End, because the kernel hangs up each terminal. Jobs started with `setsid` or `nohup` survive as orphans. | Lost | Finished ones kept |
| Reboot | End | Lost | Finished ones kept |

This table is for the default. With **Keep running after quit** turned on, new sessions run in the session runtime instead, and survive quit and a main process crash. See [Sessions that keep running](#sessions-that-keep-running).

The end-to-end tests in `e2e/terminal.spec.ts`, `e2e/shell.spec.ts` and `e2e/durable.spec.ts` cover every row except reboot. No test covers the 10-second guard against a renderer that crashes again right after a reload.

## What a session leaves when the app ends

Whenever a session's records change, the main process stores what the session would leave if the app ended at that moment. That is its `done` and `error` records, and whether its agent's last unfinished record was `working` or `blocked`. A session that would leave nothing has no row, except a Claude Code or Codex session whose own session id is known, which always leaves one so it can be resumed. A title change alone writes nothing, so the stored title is the one at the last record change, or the one at quit. The rows live in the `kept_sessions` table of the state file, one per session, and go with their workspace.

The next run lists each row as a session from an earlier run. It has no process and no screen, and it never reads as working or waiting. A record that was `working` or `blocked` is not kept as such, because Disnodo did not see how it ended. The session says it was mid-turn or waiting when Disnodo ended, and a request's text is not kept. Closing the session removes its row for good.

A Claude Code or Codex session from an earlier run offers **Resume**, which starts the agent again in the same workspace through the provider's own resume, and the new session takes the old one's place. Disnodo starts Claude Code with `--session-id` set to an id it chooses and keeps, and resumes it with `--resume <id>`. Codex chooses its own ids and takes none on its command line, so Disnodo reads the id back from the first line of Codex's session files (`$CODEX_HOME/sessions/**/rollout-*.jsonl`, by default under `~/.codex`): the one interactive session started in the workspace's folder after Disnodo launched Codex, other than one another session already holds. It looks while the session runs and once more at quit, reads nothing past that first line, keeps only the id, and resumes with `codex resume <id>`. When no such session or more than one matches, as with two Codex sessions started in one folder before either was identified, the session offers no Resume. A Claude Code or Codex session kept before its id was known offers none either. Resuming takes the agent's arguments from Settings as they are now. Nothing resumes by itself. Resume has been checked by hand with Claude Code 2.1.339 and Codex 0.174.

Work a session delegated with `disnodo` follows the session, not its workspace. Resuming a session that Disnodo started under an id it chose (Claude Code) passes that work on to the resumed session, which reaches it with `disnodo` as before. A Codex session resumes by an id read from Codex's files after launch, which another Codex in the same folder could have won, so it resumes without its delegated work. Nothing else in the workspace does: not a shell, and not a new session. Resuming a delegate makes its new session the delegate. A delegate whose agent ended with the app reads as `past` until it is resumed. Its work goes when the session that delegated it is closed instead of resumed.

A successful archive of the workspace, or forgetting it, removes its rows too.

At quit the host stores each session's remains and then stops listening, before it hangs up the terminals. An agent that clears its records when it is hung up therefore changes nothing that was stored. A write that fails is logged and tried again on the session's next change. A row that cannot be read is logged and left in the file.

## Sessions that keep running

**Keep running after quit**, in Settings under Sessions, is off by default and experimental. When it is on, each new terminal, agent and recipe service starts in the session runtime: a separate process that Disnodo starts detached, in its own session and process group and, on Linux, in its own systemd user scope. Quitting, a crash of the app and the out-of-memory killer ending the app's scope leave it running. The next run reconnects and takes the sessions back with their screens, scrollback and modes, from the same headless mirror the main process uses. The renderer and its IPC do not change.

| Interruption | With the setting on |
| --- | --- |
| Quit | Sessions keep running. Disnodo asks first only about jobs in sessions that do not, such as those started before the setting was turned on. |
| **Quit and stop all sessions** (command palette) | Every session ends, and the runtime with them. |
| Quit with the setting turned off | Every session ends, including those an earlier run kept. |
| Main process crash or `SIGKILL` | Sessions keep running. A query a program sends meanwhile is answered by the runtime's mirror. |
| Runtime crash | Each session reads as exited and each service as ended, and Disnodo says the runtime stopped. Nothing is dropped without a word. |
| Update to another build | The running runtime keeps its sessions. It is replaced by the new build's runtime once it holds none. |
| Reboot or logout | End, as before. |

One runtime serves one user data folder. Its socket name carries the protocol version (`runtime-v1.sock`). It binds the socket under a private name and links it into place, so two runtimes started at once cannot both serve. A stale socket is replaced only after a probe finds nothing listening. The runtime exits when it holds no sessions, runs no service and no app is connected. It closes the descriptors it inherited from the app, such as Chromium's caches and pipes, and passes none of its own, nor its key, to the shells.

**AppImage.** The app's AppImage mount ends with the app, so the runtime runs from a private copy of the AppImage, made once per build in the runtime's folder. Replacing or updating the AppImage file, by rename or overwritten in place, leaves that copy alone. The runtime starts from the app's own executable only long enough to close everything it inherited, then replaces itself with the copy (`execve`) and keeps its pid, scope, stdin and log. Nothing of the app's mount is held open, so the app's AppImage unmounts and exits when the app does. `e2e/appimage.spec.ts` checks this on two real AppImage builds.

**Authentication.** Same-user access to the socket is not enough. The folder is `0700` and the socket `0600`, and the app and runtime then speak TLS 1.2 with a 32-byte pre-shared key and an ephemeral ECDH exchange (`ECDHE-PSK-CHACHA20-POLY1305`). Each side proves the key in the handshake, and everything after is encrypted and authenticated. A process that takes the socket's place, or relays between the two, completes no handshake, reads no output and injects no input. The key reaches the runtime on its stdin, never in its arguments or environment. The app keeps it encrypted with the system keychain through Electron's `safeStorage`, which it first asks for when the setting is turned on. On Linux the setting is available only while a keyring encrypts: Disnodo encrypts a probe and requires Chromium's keyring mark (`v11`). The backend Chromium reports says little. On a desktop it does not recognise, such as Hyprland or Sway, it reports its plain-text store yet encrypts with a Secret Service that runs, such as GNOME Keyring or KeePassXC. With no keyring answering, it falls back to a key built into Chromium (`v10`) whatever backend is selected, and Disnodo refuses that like plain text. Disnodo passes Chromium no `--password-store` switch, so it never changes how anything else is encrypted. Its cookies are not encrypted with this key, so a keyring change loses no signed-in preview. The runtime hands the app a new key on every connection, inside TLS, and the old one stops working once the app has stored the new one. One app controls the runtime at a time; a newer connection replaces the older.

**When the runtime cannot be used.** A call the runtime does not answer within 10 seconds counts as the runtime lost, so a stuck runtime cannot hold a quit; a stall of the app itself does not count. Sessions of a lost connection read as exited, and are taken back if a later connection finds them still held. **Quit and stop all sessions** ends a runtime that does not answer by signal, `SIGTERM` and then `SIGKILL`, only after checking that the process is the one the identity file names. A runtime the app cannot reach, because it refuses the key or its socket was removed while it still runs, is named at startup and stopped the same way only if the developer chooses; new sessions meanwhile start in the app, and Disnodo says so once. A runtime that died while Disnodo was closed is reported at the next start.

**What remains.** A process running as the same user, outside a sandbox, can ask an unlocked keychain for the key and with it control the runtime. It could already run code as the developer in other ways, so this widens nothing. [The threat model](threat-model.md) sets out who Disnodo defends against, what was measured, and what still stands before the setting is on by default.

**Recipe services.** A service started while the setting is on runs in the runtime, under the same supervisor as in the app: a process group whose lifeline pipe the runtime holds, so the group ends with the runtime even when the runtime is killed. The app watches its ports and finds its page as before, and stops it through the runtime. Quitting keeps it running, and the next run shows it running, with the last 256 KB of output it wrote meanwhile, or as exited if it ended while the app was closed. **Quit and stop all sessions** ends it. Setup always runs in the app and is cancelled on quit. A runtime of an older build that still holds sessions cannot run services, so new ones then run in the app. Without the runtime, a stop counts as done only once the service's group is gone, so an archive or delete never goes ahead while it runs; a runtime that died ends the group within seven seconds. If Disnodo starts while a runtime it cannot reach still runs, it does not know which services that runtime kept, so it cannot show or stop them until the developer stops that runtime. Output an app does not read in time is skipped past a 4 MB backlog, and the app is told where; the end of the log goes with the exit. Measured on an aarch64 laptop: a quiet server adds no measurable CPU or memory to the runtime. A server printing 1,000 lines a second adds 2.1 % CPU and about 15 MB PSS to the runtime, which forwards each line, and about 4 % CPU to the app, which keeps and shows it.

A kept terminal keeps its delegation token, so an agent in it still uses `disnodo` after a restart; the token is revoked once its session ends.

`src/core/runtime/runtime.test.ts` covers the authentication, an impostor and a relay in the runtime's place, key rotation, takeover, a runtime that stops answering, idle exit and socket claim. `src/main/session-runtime.test.ts` covers the fallback when the runtime cannot be reached. `e2e/persistent.spec.ts` covers a `SIGKILL` of the app, reconnection to several sessions, a query answered while no window is attached, a quit that leaves sessions running, the explicit stop, also of a runtime stopped with `SIGSTOP`, the setting turned off and the descriptors the runtime and shells hold.

## Why the terminals do not run inside tmux

`ARCHITECTURE.md` asks for an evaluation of established detach and reattach tools, managed tmux included, before Disnodo builds its own. A study ran tmux 3.8 on Linux aarch64 against the direct path, with a headless xterm.js as the renderer. The direct path won. It already restores a reloaded window with the same screen, history and modes. It needs no new dependency. It is also the only design of the ones tested that can run on Windows.

A tmux client attached through the PTY was rejected, both with the default configuration and with a tuned one. The renderer got no scrollback. tmux consumed OSC 133 prompt marks and dropped OSC 9, OSC 777 and OSC 7501 unless the program wrapped them for tmux. Every lone Esc key arrived about 500 ms late.

tmux control mode (`tmux -C`) restored the screen almost as well as the mirror, and its sessions survived quit and crash. It was rejected because of its costs:

- tmux has no Windows port, so Disnodo would maintain two terminal backends.
- Disnodo would ship, sign and pin a tmux binary for each platform.
- Disnodo would need its own resync code, with `pause-after` flow control.
- Programs would see `TERM=tmux-256color`, `TERM_PROGRAM=tmux` and `TMUX`. Agents change their behavior on these variables.

The trade-off is that terminals end when Disnodo quits or crashes. Reconsider the decision in these cases:

- The product must keep sessions through quit, crash or update. Then compare a detached PTY host process owned by Disnodo against tmux control mode.
- Remote execution over SSH becomes a priority. Then evaluate control mode for remote sessions only.

The direct path has three known gaps. OSC 8 links are lost on reload. The renderer measures emoji with the Unicode 6 width table. xterm.js 6 does not support the kitty keyboard protocol.

## Agent status comes from OSC 7501

Disnodo needs to know when an agent needs the developer, without reading the screen. It uses the Program Status Protocol, OSC 7501, at revision 0.4. A program writes `OSC 7501 ; state=<state> : <key>=<value> ... ST`, where the state is `idle`, `working`, `blocked`, `done`, `error` or `clear`. `src/core/terminal/program-status.ts` parses each report under the spec's limits. The session stamps each record with its source and publishes the records as `TerminalSessionInfo.programs`.

Anything that can write to a terminal can write a report, so Disnodo decides who wrote each one. A report comes from the agent only when Disnodo started the session as an agent and the process it spawned is still there. An agent session is a login shell that runs `<shell> -i -c '<agent>; exec <shell>' disnodo-agent`. The last word, `launchMarker` in `src/core/agents/agents.ts`, becomes the shell's `$0`. While that shell still has the command line it was spawned with, a report has the source `agent`. Disnodo checks once a second and each time a report arrives. On Linux it reads `/proc/<pid>/cmdline` and compares the launch arguments exactly. Elsewhere it runs `/bin/ps -ww` with a 1-second timeout. `ps` joins and escapes the arguments, so Disnodo compares only the last word, the marker. A read that cannot decide credits no one. A report that arrives with it is unverified, and the next read decides. Where `ps` cannot run, as on Windows, every report is unverified. When the agent exits, the shell replaces itself, and from the first read that sees this every report has the source `unverified`. That stays true until the session closes, even if the user runs the agent again by hand. A report in a plain terminal is unverified too. Each record also keeps `reporter`, the name of the job that had the terminal when the report arrived, for example `node`. A job chooses its own name, so Disnodo keeps 32 characters of it and replaces every character other than a letter, a digit and `_.+-` with `?`.

Records are kept per source, at most 64 for each. Each record carries the time it took its present state, kind and words. Progress alone does not move that time, and neither do the agent's same words delivered by another of its jobs. The time is part of a request's identity, so a result that was seen returns when its program says something new. An unverified report never replaces or clears an agent's record. Neither does a `clear` or a terminal reset typed into the shell afterwards, so an agent's finished result survives a `reset`.

The two agents that report natively differ:

- Codex 0.174 reports without setup and repeats its state on every redraw. Disnodo ignores a report that changes nothing, and it groups changes that arrive within 50 ms into one notification.
- Claude Code 2.1.337 reports only after the terminal answers its support query, `OSC 7501 ; ?`. Claude Code sends a device-attributes query right after the support query. When the device-attributes reply arrives first, Claude Code treats the protocol as unsupported. The renderer's xterm.js answers device attributes, so the main process answers the support query as soon as output arrives, before it forwards that output to the renderer.

A `working` or `blocked` record means that a program is still running. Disnodo drops these records when the program exits, when a new shell prompt starts (OSC 133 A), or when the job that made the report loses the foreground to a job it did not start. A child that the agent hands the terminal to, such as an editor in a process group of its own, does not end the agent's records. A report from an unrelated job ends them at once. Disnodo credits a report to the job that has the terminal when it parses the report, a few milliseconds after the program wrote it, so a report written just before a handoff can be credited to the next job. Disnodo checks the foreground once a second while such records exist. The last rule covers an agent killed with `SIGKILL` in a shell without prompt marks. A `done` or `error` record stays until a new report replaces it. A full terminal reset clears the records of the source that sent it. Disnodo parses output a moment after it arrives, so a report can be parsed after the terminal's process has exited. Such a report is kept only if it says `done` or `error`.

Disnodo also notices an agent that ends without a report. When the agent's job ends while its last report said `working` or `blocked`, the session sets `endedDuring` to that state. Disnodo sets it only after it has seen the launch shell replace itself or the terminal process exit. It never sets it from terminal output, so a prompt mark from a program that the agent handed the terminal to does not count. Nothing a program writes clears it, and it stays until the session closes.

The sidebar turns these facts into a word that names the request. `src/shared/attention.ts` does this in one pure function.

| Word | Level | Comes from | Raised by |
| --- | --- | --- | --- |
| `approve`, `answer`, `sign in`, `input` | blocked | the agent's report | `blocked` with kind permission, question, auth or none |
| `result` | ready | the agent's report | `done` |
| `error` | ready | the agent's report | `error` |
| `stopped` | ready | Disnodo's own observation | `endedDuring` |
| `server` | ready | Disnodo's own observation | a service that exited with a failure, ports in use or ports still held |
| `setup` | ready | Disnodo's own observation | a failed setup |

An unverified report is stored and shows nothing: it raises no need and no activity. A workspace row prints its most pressing need as the word and what happened, then `+word` for one other need or `+2` for more. The order is blocked, then ready, and a fixed order of words inside each level. What the agent reported is italic, and what Disnodo observed is upright. A mark beside the name shows each need: a filled diamond for blocked and a hollow one for ready. A session line prints the same word. A ready need from a session clears once the developer looks at that terminal in a focused window. When nothing is needed, the row says `working 40%`, and the mark before the name shows the same activity, named `Claude Code working`. A session whose process has exited shows no activity.

Keep these limits in mind:

- Any program that writes to the terminal can forge a report, for example `cat` on a crafted file. A forged report is unverified, so it shows nothing, and Disnodo never acts on one.
- An agent that the user types by hand, or runs again after the first one exits, is unverified for good, so its reports show nothing.
- Disnodo credits everything the agent's process writes to the agent. If an agent passes a status report from a file or a tool's output through to the terminal, that report counts as the agent's, and its message prints as the request. Whether Claude Code or Codex strip such sequences has not been checked.
- Up to a second can pass between the agent's exit and the read that sees it. A command that the new shell replaces itself with in that second, and that ends with the same arguments as the launch, would still be credited to the agent. Only the shell itself can do this, for example from its startup file.
- Without procfs, the check compares only the marker. A process in the launch shell's place whose command line ends in ` disnodo-agent` counts as the agent.
- The first read comes a second after the session starts. If the shell has not started by then, the read sees another program's arguments, and every report in that session is unverified.
- If the user's shell is a wrapper script that starts the real shell as a child and stays, Disnodo watches the wrapper. Its arguments never change, so reports written after the agent exits still count as the agent's.
- A report that the agent writes just before it exits can be parsed after the shell has replaced itself. It then counts as unverified.
- Codex reports an interrupted turn as `error`. The sidebar prints `error`, not `failed`, because Disnodo cannot tell an interruption from a failure. `stopped` means only that Disnodo saw the agent end without a report.
- `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` turns off Claude Code's reports. A tmux started inside a Disnodo terminal drops them.
- Codex's approval flow has not been observed live. The opt-in live test stops at Codex's folder-trust prompt, which Codex reports as `blocked`, because the test does not answer trust prompts.

An opt-in test runs the developer's real, signed-in CLIs: `DISNODO_LIVE_AGENTS=1 pnpm exec playwright test e2e/live-agents.spec.ts`. Run it only with the developer's consent, because it spends their quota. With Claude Code 2.1.337 it saw `working`, then `blocked` with kind `permission` at the approval prompt, then `idle` after the test declined. Without a prompt, Claude Code reports `done` at the end of the turn.

Disnodo does not use these other sources:

- Provider hooks, such as Claude Code's `--settings` or Codex hooks, reach only agents that Disnodo starts itself, and they do not run before the user trusts the workspace. OSC 7501 is enough for Claude Code and Codex. Hooks are planned for providers that do not write OSC 7501, with the same rule that only the agent Disnodo started speaks for its session.
- Bell and OSC 9 or OSC 777 notifications say that something happened, but they carry no state.
- Screen scraping, title parsing and idle-time guesses read presentation, not intent.

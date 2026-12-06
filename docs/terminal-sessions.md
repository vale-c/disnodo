# Terminal sessions

This page explains how Disnodo keeps terminals alive, what survives each kind of interruption, and how Disnodo learns what an agent inside a terminal is doing. It records two M0-C decisions: direct PTYs instead of tmux, and OSC 7501 as the source of agent status.

## The main process owns every terminal

`TerminalHost` in the main process owns each terminal as a node-pty process. A headless xterm.js mirror in `TerminalSession` reads the same output and keeps the screen, 5,000 lines of scrollback, and the terminal modes, such as mouse reporting and the cursor style. When a window attaches, the main process sends a serialized snapshot of the mirror and then streams live output. The renderer only draws. It holds no session state that a reload could lose.

## What survives each interruption

| Interruption | Shell and its jobs | Screen and scrollback | Agent status records |
| --- | --- | --- | --- |
| Window reload | Keep running | Restored from the mirror | Kept |
| Window renderer crash | Keep running. The window reloads itself, unless it already crashed in the previous 10 seconds. | Restored from the mirror | Kept |
| Quit | End. Disnodo asks first when a job is running. Each shell then gets `SIGHUP`, and `SIGKILL` after 2 seconds. A job that ignores `SIGHUP`, such as one started with `nohup`, keeps running, as it would after any terminal window closes. | Lost | Lost |
| Main process crash | End, because the kernel hangs up each terminal. Jobs started with `setsid` or `nohup` survive as orphans. | Lost | Lost |
| Reboot | End | Lost | Lost |

The end-to-end tests in `e2e/terminal.spec.ts` and `e2e/shell.spec.ts` cover every row except reboot. No test covers the 10-second guard against a renderer that crashes again right after a reload.

## Why the terminals do not run inside tmux

ARCHITECTURE.md asks for an evaluation of established detach and reattach tools, managed tmux included, before Disnodo builds its own. The study ran tmux 3.8 on Linux aarch64 against the direct path, using a headless xterm.js as the renderer. The direct path won for M0. It already restores a reloaded window with the same screen, history and modes. It needs no new dependency. It is also the only design of the ones tested that can run on Windows.

A tmux client attached through the PTY was rejected, both with the default configuration and with a tuned one. The renderer got no scrollback. tmux consumed OSC 133 prompt marks and dropped OSC 9, OSC 777 and OSC 7501 unless the program wrapped them for tmux. Every lone Esc key arrived about 500 ms late.

tmux control mode (`tmux -C`) restored the screen almost as well as the mirror, and its sessions survived quit and crash. It was rejected for M0 because of its costs:

- tmux has no Windows port, so Disnodo would maintain two terminal backends.
- Disnodo would ship, sign and pin a tmux binary for each platform.
- Disnodo would need its own resync code, with `pause-after` flow control.
- Programs would see `TERM=tmux-256color`, `TERM_PROGRAM=tmux` and `TMUX`. Agents change their behavior on these variables.

The trade-off is that terminals end when Disnodo quits or crashes. Reconsider the decision in these cases:

- The product must keep sessions through quit, crash or update. Then compare a detached PTY host process owned by Disnodo against tmux control mode.
- Remote execution over SSH becomes a priority. Then evaluate control mode for remote sessions only.

The study also found three gaps in the direct path. OSC 8 links are lost on reload. The renderer measures emoji with the Unicode 6 width table. xterm.js 6 does not support the kitty keyboard protocol.

## Agent status comes from OSC 7501

Disnodo must know when an agent needs the developer without reading the screen. It uses the Program Status Protocol, OSC 7501, at revision 0.4. A program writes `OSC 7501 ; state=<state> : <key>=<value> ... ST`, where the state is `idle`, `working`, `blocked`, `done`, `error` or `clear`. `src/core/terminal/program-status.ts` parses each report under the spec's limits. The session keeps at most 64 records per terminal and publishes them as `TerminalSessionInfo.programs`. The sidebar shows the most urgent record, for example "needs approval" or "working 40%".

The two agent CLIs differ:

- Codex 0.174 reports without setup and repeats its state on every redraw. Disnodo ignores a report that changes nothing, and it groups changes that arrive within 50 ms into one notification.
- Claude Code 2.1.337 reports only after the terminal answers its support query, `OSC 7501 ; ?`. Claude Code sends a device-attributes query right after the support query. When the device-attributes reply arrives first, Claude Code treats the protocol as unsupported. The renderer's xterm.js answers device attributes, so the main process answers the support query as soon as output arrives, before it forwards that output to the renderer.

A `working` or `blocked` record means that a program is still running. Disnodo drops these records when the program exits, when a new shell prompt starts (OSC 133 A), or when the job that made the report loses the foreground to a job it did not start. A child that the agent hands the terminal to, such as an editor in a process group of its own, does not end the agent's records. A report from an unrelated job ends them at once. Disnodo credits a report to the job that has the terminal when it parses the report, a few milliseconds after the program wrote it, so a report written just before a handoff can be credited to the next job. Disnodo checks the foreground once a second while such records exist. The last rule covers an agent killed with `SIGKILL` in a shell without prompt marks. A `done` or `error` record stays until a new report replaces it. A full terminal reset clears every record.

Keep these limits in mind:

- Any program that writes to the terminal can forge a report, for example `cat` on a crafted file. Disnodo shows a report as a claim from terminal output and never acts on one.
- Codex reports an interrupted turn as `error`. The sidebar shows `error` as "stopped", not as a failure.
- `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` turns off Claude Code's reports. A tmux started inside a Disnodo terminal drops them.
- An opt-in test runs the developer's real, signed-in CLIs: `DISNODO_LIVE_AGENTS=1 pnpm exec playwright test e2e/live-agents.spec.ts`. It needs their consent, because it spends their quota. On 2026-12-06, Claude Code 2.1.337 reported `working`, then `blocked` with kind `permission` at its approval prompt, then `idle` after the test declined. In an earlier run without a prompt, it reported `done` at the end of the turn. Codex 0.174 stopped at its folder-trust prompt, which it reported as `blocked`. The test does not answer trust prompts, so Codex's approval flow has not yet been observed live.

Disnodo deliberately does not use these other sources:

- Provider hooks, such as Claude Code's `--settings` or Codex hooks, reach only agents that Disnodo starts itself, and they do not run before the user trusts the workspace. Revisit them if OSC 7501 proves insufficient once Disnodo launches agents in M1.
- Bell and OSC 9 or OSC 777 notifications say that something happened, but they carry no state.
- Screen scraping, title parsing and idle-time guesses read presentation, not intent.

# Roadmap

Deliver working vertical slices. This is implementation order, not permission to build everything at once. Follow the requested task or explicitly authorized milestone sequence. Determine current progress from the repository and verification evidence; do not assume scaffolding means a milestone is complete.

## Foundation

**M0-A: Desktop shell.** Secure Electron/React/TypeScript/Vite scaffold; tasteful, minimal workspace-oriented layout, real PTY-backed terminal, isolated embedded preview loading a controlled local fixture and resizable panes. Establish semantic tokens and standard build, type-check, lint and test commands. No complete workspace manager, attention system or remote infrastructure yet. Establish a usable shell without locking in the final navigation model.

Gate: application builds; terminal executes commands and reports correct resize; renderer reload preserves the shell while its owner survives; preview renders the fixture and reloads/HMR works where supported; no privileged preview access; controlled fixture processes clean up. Inspect real Electron focus, shortcuts, overlays, resize and screenshots. Record basic resource measurements and platform limitations where runnable.

**M0-B: Environment lifecycle.** Disposable Git repository, two worktrees, distinct leases, approved file copying and setup/run commands. Verify distinct service responses, occupied ports, concurrent allocation, failed setup, repeated stop/start and preservation of dirty files. No orphaned owned processes or unsafe cleanup in supported fixtures.

**M0-C: Agent and session lifecycle.** Validate terminal fidelity, reconnect, resize, cancellation, bounded output and documented agent status signals. Evaluate direct PTY versus established persistence infrastructure. Use fixture CLIs in automated tests; authenticated provider tests are opt-in. Start with Claude Code, Codex and custom interactive commands; add provider awareness only where supported. Test packaging and runtime on intended platforms early.

## First usable product

**M1: Runnable workspace.** Import repository, configure environment recipe, create worktree, provision ports and files, run setup, launch shell/agent and development server, display correct preview, stop/archive safely.

Gate, verified through the UI on a disposable fixture and on a freshly scaffolded real project:

- Import resolves any folder inside a repository to its main worktree and refuses bare or commit-less repositories. Importing again selects the existing project.
- Without a recipe, Disnodo suggests one from the project's manifests. No command runs until the user approves the exact recipe, and a recipe changed on disk needs approval again before the next setup or start.
- Creating a workspace says what it will create (branch, base, location), then creates the worktree, leases ports, copies approved files, runs setup with live output and starts the service. A failed step shows its output and retries. A failed creation leaves nothing behind that it created.
- The preview opens only once a listener owned by the workspace's service answers HTTP, in a browser partition of the workspace's own. Two workspaces show their own services and do not share cookies. A service that ignores `PORT` still gets the right preview. A service that exits clears the preview at once.
- Terminals and agents (Claude Code, Codex) start in the worktree with tools resolved from the user's login shell. Agent status, close and quit confirmation work as in M0.
- Stop ends the service's process group, and repeating it is harmless. Archive asks before ending running jobs, cancels setup, stops the service, keeps the worktree, branch and every file, and restores without starting anything.
- After a relaunch or a crash, nothing starts by itself. Workspaces, leases and approvals persist. A worktree deleted outside Disnodo, or a creation interrupted by a crash, shows as such with a safe way out.
- Feedback for every action appears within 100 ms. Time from create to shell and from start to preview is measured.

**M2: Parallel development and attention.** Multiple workspaces and sessions, independently runnable services, fast switching and persistent context. Four navigation prototypes ran the same scenarios, and this order was accepted on 2026-12-07. The comparison, its evidence and its limits are in `explorations/m2/README.md` on branch `explore/m2-parallel-attention`. Build in this order:

1. **Status encoding.** In the project and workspace tree M1 already has, every row states activity, need and evidence in fixed places, with a word that names the request. Attention has the levels blocked, ready and claim. A long silence is a state of its own.
2. **Fixed slots.** A row's position changes only when the user creates, archives or reorders. `Alt 1` to `Alt 9` address slots.
3. **Durable attention.** Finished and failed records, and requests that were open at quit, survive a relaunch.
4. **Docket, Next and Back.** The header counts blocked and ready requests. The user pulls Next, in the order blocked, then ready by arrival, then claims. Back returns to the exact workspace, session and caret.
5. **Peek, after a spike in the real app.** Answer a request beside your own work without leaving it. The spike must show that the keyboard's target is never in doubt with two live terminals, and what the native preview does under a peek. If either fails, steps 1 to 4 are M2.

Do not build an attention-sorted main list, rounds as a mode, a grid of live sessions, a capacity number, approval from the sidebar, or any resolve that Disnodo infers. The exploration's Timetable look is on trial and not adopted: it is in the real app behind a palette command and off by default. Use it for a day, then decide. Verify isolation, recovery, status accuracy, focus preservation and resource behavior under concurrency. Never equate agent completion with reviewed work.

Gate, verified through the UI with fixture agents unless a line says otherwise:

- With eight fixture workspaces, the sidebar's text states each of seven facts that need a person, as the kind of need and what happened, and marks a forged report as a claim.
- An unselected row reads differently for working, waiting for approval, waiting for an answer, turn ended and unreviewed, failed, stopped without a report, and service down.
- While a test types 60 characters and eight background events arrive, no row changes position, the terminal's bounds do not change, focus does not move and the typed text is intact.
- Selecting, peeking at or moving past a workspace leaves its request open. A request closes when the user answers or dismisses it, or when its own program reports that it moved on. A deferred request stays marked, leaves the Next order, and returns to it when no other request is open and after a relaunch.
- A status report from a process that Disnodo did not start as an agent shows as a claim. It never raises the blocked level, the docket does not count it, and Next reaches it last.
- After quitting with two unreviewed results and two sessions waiting, nothing reads as working or waiting, and each of the four is still named.
- After attending, one action restores the workspace, session, caret position and draft text.
- `Alt n` reaches the same workspace before and after any number of background events.
- With one workspace and nothing waiting, the window's elements by role and name equal M1's, apart from additions the change names. Approving takes at most 2 interactions.
- The command, the directory and whether it can be undone are visible before the key that approves.
- Every text pair in use is at 4.5:1 or more and every glyph at 3:1 or more, in both appearances.
- If Peek is built: exactly one caret is on screen, typed text reaches the workspace the peek names, the developer's own terminal keeps its size and stays visible, a covered preview is hidden or frozen, and `Esc` returns focus to the earlier caret.
- Before Peek replaces Next as the main route: in the user's own timed runs, five per model, Peek's median resumption lag is no worse and no input reaches the wrong workspace.

**M3: Verification loop.** Git changed files and readable diff, correct preview, clear process/environment status and available check evidence, retry, external tool integration, safe archive and recovery. Test the inspect/refine loop without losing context; distinguish inspection, review and completion. Use real projects and begin building the ADE in itself as soon as practical.

**M4: Daily-use hardening.** Compare real workflows against relevant alternatives using PRODUCT.md; track workflow friction, cognitive load, latency, memory, reliability and reasons for switching tools. Fix high-impact issues before expanding scope. Prioritize remote execution, deeper review/preview capabilities and persistent runtimes based on evidence.

## Acceptance and progress

Each slice requires applicable automated checks, real integration evidence, proportionate independent review and visual verification for significant UI changes. Use disposable fixtures for destructive and OS-level scenarios. Keep untested claims open; resolve material correctness or safety issues before advancing.

Maintain a short current checkpoint here: active task, verified outcomes, unverified checks, blockers and next action. The roadmap is a revisable delivery plan, not a record of completed work. Replace stale status rather than accumulating transcripts. For autonomous sequences, continue only after the current gate is satisfied or the user explicitly accepts a documented limitation.

### Checkpoint

**Active:** M2, in the order above. The user started it on 2026-12-07. Step 1, the status encoding, is merged. The Timetable look is in the app on trial: the palette command "Try the Timetable look (trial)" turns it on, and "Use the Graphite look" turns it off. Step 2, fixed slots, is merged. Step 3, durable attention, is built and verified on branch `feat/m2-durable-attention` and lands through its pull request. Next: step 4, the docket, Next and Back. M0 is complete, and M1 meets its gate on Linux with the limits listed below.

**Verified (automated, Linux aarch64, headless Electron, 2026-12-06):** build, type-check, lint, format and 147 unit tests (`pnpm check`); 42 end-to-end tests (`pnpm test:e2e`); a packaged build that runs a real shell (`pnpm test:package`); Linux CI. Every end-to-end teardown asserts a clean exit. The M1 gate is covered by `e2e/workspaces.spec.ts` through the window, unless a line says unit test:

- Any folder in a repository, a linked worktree included, adds its main worktree once. Other folders are refused, and so are bare and commit-less repositories (unit test).
- Nothing runs before approval. A recipe changed on disk is refused until it is approved again, and the window then shows the change.
- The new-workspace form shows the branch, base, folder and what runs. A failed setup shows its output, starts nothing, and Retry runs it again. A failed creation leaves nothing it created, and a crash midway shows as incomplete with Forget as the way out (unit tests). A taken name is refused with what to do next.
- The preview opens only on a listener the workspace's own service holds, on its own port or not, and moves to `PORT` once it answers when another port answered first (unit test). Two workspaces show their own pages and do not share cookies. A killed service clears the preview within 2 seconds, and a held port is reported before anything starts.
- Terminals open in the worktree. Agents and services find commands that only the login shell's PATH has. Agent status, close and quit confirmation work as in M0.
- Stop ends every process of the service and is harmless to repeat. Archive asks before it ends a terminal job, keeps every file and the branch, refuses while leftover processes hold its ports (unit test), and Restore starts nothing.
- After a crash nothing starts by itself, and workspaces, leases and approvals persist. A worktree deleted outside Disnodo shows as missing, and Forget keeps its branch. Until Disnodo has checked a worktree it offers no Forget (unit test).

**M2 step 1, the status encoding** (automated, Linux, headless Electron, 2026-12-07): `pnpm check` with 284 unit tests and `pnpm test:e2e` with 46 tests pass on the branch. The packaged build was not rebuilt. `e2e/attention.spec.ts` holds these gate lines through the window, unless a line says otherwise:

- Eight fixture workspaces print seven facts that need a person, and a report typed by hand prints as a claim. Working, approve, answer, result, error, stopped, server, setup and claim each read differently on a row that is not selected.
- A report from a process Disnodo did not start as an agent never raises the blocked level, in the window and in unit tests on real terminals.
- Every workspace row has the same height in every state the test passes through, an archived row and the new-workspace placeholder included. A change in a workspace that is not on screen moves no row.
- Text meets 4.5:1 and state glyphs meet 3:1 in both appearances on the plain, hover and selected grounds. The test measures the colours the window paints, in two views per appearance. `tokens.test.ts` holds every text token on every surface.
- One workspace with nothing waiting has the roles and names M1 had at 5feafe4, with no additions (`e2e/single-task.spec.ts`).
- A program that says it works and prints nothing reads "no output since", with the fixture and a threshold of 1.5 seconds.

**The Timetable look on trial** (automated, Linux, headless Electron, 2026-12-07): `pnpm check` with 298 unit tests and `pnpm test:e2e` with 46 tests pass on the branch. The packaged build was not rebuilt. Graphite is the default, and `DESIGN.md` still describes Graphite only. The whole look is one stylesheet, `src/renderer/src/styles/timetable.css`, over hooks the markup carries in both looks: `data-voice` for a typographic role, `data-surface="rail"` for the sidebar and `data-head` for the request at the head of the line. With the look off, a dump of every computed style was compared once, by hand, with the build before the look: 341 elements and 538 properties each, in both appearances. Three differences showed. The new custom property that carries the font features is on every element. The palette has one more command. `transition-duration` is zero on the 21 elements that had a transition, because the dump after the change ran under the gate's reduced-motion emulation and the dump before it did not. No test repeats that comparison. `tokens.test.ts` holds instead that every rule of the stylesheet is written under the look. `e2e/attention.spec.ts` turns the look on through the palette and holds these lines:

- Under the look every workspace row keeps the box Graphite gives it.
- Text meets 4.5:1 and state glyphs meet 3:1 under the look, in both appearances and on the slate rail. `tokens.test.ts` holds the look's tokens in its three scopes. It also holds each terminal colour at the contrast Graphite's has on its own ground or better.
- One reversed plate shows, on the first blocked row in sidebar order, and none shows when nothing is blocked. The first blocked row stands in for the head of the line until step 4 defines the order.
- An open terminal repaints when the look changes, in both directions.
- Archivo's width axis is loaded: the same label is at least 10% wider at normal width.

Until the user decides, each change to the sidebar must hold in both looks, and the gate runs both. If the look is rejected, delete the stylesheet, the switch in `theme.ts` and `App.tsx`, the Archivo dependency and the three hooks. If it is adopted, move its values into `tokens.css` and rewrite Identity in `DESIGN.md`. What the day of use should judge:

- Archivo draws capital I and lowercase l alike, and the font ships no alternate forms. Inter tells them apart in Graphite.
- Project names and the workspace name in the pane header print in capitals, so they lose their case.
- The plate costs the head request about three characters of its text at the default rail width.
- A workspace at rest has an empty second line above its rule.
- The slate rail sits beside ivory work in the light appearance.

Not verified under the look: macOS, Windows and the packaged build. Open under the look:

- The window paints Graphite's ground until the stylesheet loads, so one Graphite frame can show at startup.
- A session line prints its need word in lowercase, and the workspace row above it prints the same word in capitals.
- A text field's focus cue is one more pixel of ink on its border, as in Graphite, and ink on ivory is a weaker cue than Graphite's accent.
- The gate reads the terminal's repaint in the dark appearance only.
- A switch that changed the attribute without telling its subscribers would pass the gate, because closing the palette redraws the terminal anyway.

**M2 step 2, fixed slots** (automated, Linux, headless Electron, 2026-12-07): `pnpm check` with 308 unit tests and `pnpm test:e2e` with 54 tests pass on the branch. The packaged build was not rebuilt. A slot is a workspace's place among the active workspaces in sidebar order: projects, then each project's workspaces, both by creation. `Alt 1` to `Alt 9` select slots 1 to 9 and focus the terminal there. A row prints its digit under the lead glyph once a second workspace exists. `e2e/slots.spec.ts` holds these lines through the window, in both looks where a line is about the digit:

- `Alt n` reaches row n, and the same workspace before and after background reports. With workspaces created in turn across two projects, the digits follow the sidebar and not the order of creation.
- While a test types 60 characters and eight reports arrive in four other sessions, no row moves, the terminal's box does not change, focus stays on the same element and the typed text is intact. The first report shows in the sidebar before the last character is typed.
- Keys typed straight after a jump never reach the terminal that was left. The test sends the chord and three letters with no wait between keys, to a workspace with a session, to one without, and to one whose folder is gone. It does the same through the palette's workspace entry, with the letters behind Enter. Enter sent straight after a slot key over the open palette runs no command.
- The key for an empty slot changes no selection, and the shell never receives it. The key for the workspace on screen leaves an open recipe editor alone.
- Archiving the row in slot 2 moves every later row up one slot.
- The digit is drawn and not read: the row's accessible name is the same with and without it, and the row carries the chord in `aria-keyshortcuts`. The digit takes the tertiary text colour, which `tokens.test.ts` holds at 4.5:1 on every surface.
- A slot key works while the preview page has focus (`e2e/preview.spec.ts`).

A row moves today when the user creates, archives, restores or forgets a workspace. No reorder action exists yet, so a workspace's slot follows its creation order. The mac chord is `⌘1` to `⌘9`, because Option with a digit types a character there. That departs from the "Alt" in the build order and was not run on macOS.

**M2 step 3, durable attention** (automated, Linux, headless Electron, 2026-12-07): `pnpm check` with 340 unit tests and `pnpm test:e2e` with 64 tests pass on the branch. The packaged build was not rebuilt. Whenever a session's records change, the main process stores what the session would leave if the app ended at that moment: its `done` and `error` records, and whether its agent was working or waiting. The next run lists each stored session as a session from an earlier run, with no process and no screen. Close on the session, or in its note, removes it for good. Nothing else dismisses it. `docs/terminal-sessions.md` describes the mechanism. `e2e/durable.spec.ts` holds these lines through the window of a relaunch on the same state folder:

- After a quit, and after a SIGKILL of the main process, with two results and two sessions waiting: each of the four rows names what its session left, every session is listed as past, and no glyph or row reads as working, paused, quiet or blocked. In both looks. No agent outlives the killed run.
- A plain shell, and an agent that reported done and then went idle, leave nothing.
- A past session that was closed stays closed after another relaunch, and the one that was not closed stays.
- A successful archive, and forgetting a workspace whose folder was deleted, leave no past sessions. An archive that is refused because a leftover process holds a port keeps them, through another relaunch.
- A past session shows a note and never a terminal. The note names the session, says that its terminal is gone and its screen was not kept, lists what it left with each fact wrapped in full, and offers Close and the workspace's start choices under the label "Start a new session in this workspace". Nothing in the note has focus when it arrives. For a workspace whose folder is gone, the note offers Forget workspace.
- Keys typed straight after one note's Close close no other record. A slot key or the palette's workspace entry, with Enter right behind, never closes the record it arrives at.
- The note's words and facts keep 4.5:1 in both looks and both appearances.

Unit tests hold the rest. The state file moves from schema 2 to 3 with a `.schema-2.bak` copy beside it, and a file from a newer build is refused and left as it was. A title change alone writes nothing, and each record change writes once. A host that shuts down deletes nothing, with a real terminal whose program clears its records when it is hung up. A stored row may only hold `done` and `error` records, so a row edited by hand cannot read as working or waiting. A write that fails is logged and tried again on the session's next change.

**Real project** (manual run, 2026-12-06): a `create-vite` React and TypeScript app with a Git-ignored `.env.local`. Disnodo suggested `pnpm install`, `pnpm run dev` and `.env.local`. The page showed the copied value, Vite's own port 5173 was found although Vite ignores `PORT`, a second workspace got 5174, and hot reload kept component state. Inspected in light and dark. Create to page, `pnpm install` included, took 0.9–1.1 s.

**Measured** (headless, Vite fixture, 6 runs each unless noted):

- Click to first visible change: under 10 ms for create, start, stop, archive, a new terminal and the palette. Click to the resulting state: 63–81 ms for create, start, stop and archive, 7–13 ms for the palette, 91–134 ms for a new terminal's title.
- Create to a shell: the workspace appears 63–81 ms after the click, and a terminal's prompt 114–325 ms after its own click.
- Start to page found: median 266 ms, from 603 ms before 23057e1. Vite itself answers 170 ms after it is spawned. Create to a loaded preview: median 387 ms, from 729 ms.
- M0 baseline (3 runs): launch to shell prompt 0.41–0.49 s; main process 125–192 MB and renderer 112–136 MB working set; idle CPU about 0.7%.

**Independent review:** M0 had several rounds of review (thermo-nuclear, Codex and Claude), and every finding is fixed with a regression test that fails on the code before it. M1 had two thermo-nuclear reviews of b486f99..884201f. The code-quality review's correctness findings are fixed in 6f31cf6 and 493ea4a. Its structural proposals are deferred to the start of M2: one availability union on `WorkspaceInfo` in place of separate archived, checkout and environment checks; one mapping from environment phase to text; one hook for workspace actions shared by the palette and the run pane; one recipe read per project per change. The bug and security review reproduced nine bugs, and each fix has a regression test that fails on the code before it. A deleted project folder blanked the window. The preview could stay on a helper port after `PORT` answered. A symlinked workspaces folder made every checkout look incomplete. A port the service once used could block archive after another program took it. The "ports still bound" state was overwritten a moment after Stop. A start during an archive could leave a service running that nothing could stop. Setup could run under a running service. A refresh during a creation could mark the new workspace incomplete. A recipe command could hide text from the approval form behind a line break or a bidirectional override. A second review of those fixes reproduced two more bugs, now fixed with regression tests. A long command pushed Approve out of a form that could not scroll, and blank characters such as the no-break space could still pad a command. A Stop still remembered a port the service no longer held. The review also found that two archives at once shared one guard, so a second archive is now refused while the first runs. A last check of the page fix found that a page outside the lease could hop to another port outside it, such as a helper on a lower port. Now only `PORT` replaces a page once one shows. These follow-ups, 632c54e to the commit that records this, had no further independent review. Three cases stay open. A preview whose `PORT` opens more than a minute after another port answered stays on that other port. A port that an escaped process held at Stop is still blamed after that process ends, if another program takes it first. Setup run while leftovers still hold the ports shows the workspace as idle. Of the four structural proposals, the phase mapping landed with M2 step 1 and the other three stay open. M2 step 1 had a thermo-nuclear review of the branch. It reproduced two bugs, both fixed with tests that fail without the fix: a command that the shell ran after the agent exited could be credited to the agent, and a report parsed after the terminal exited left a dead session looking quiet. It also found rows that changed height between states and a program that could take the agent's name. A second review of those fixes found three more, fixed in the commit "a failed read of the launch settles nothing": a failed read of the launch ended the agent's credit for good, a job with no base name printed no author, and the new-workspace placeholder had its own height. That commit and the one after it, which keeps a failed read from marking a live agent as ended, had no further independent review. The Timetable trial had three reviews of the working tree before its first commit: a design review against the chosen direction, a thermo-nuclear review and a comment review. The findings that stay open are listed with the trial and in the limits below: the Graphite frame at startup, the session line's need word, the text field's focus cue, the terminal repaint read in one appearance, and the missing font licence notices. The other findings are fixed. Those fixes had no further independent review. M2 step 2 had a thermo-nuclear review and a comment review of the working tree. The first reproduced one bug, fixed with a test that fails without the fix: a terminal that is hidden kept focus until the next frame, so keys typed straight after a jump to a workspace with no session reached the terminal that was left. The fix is in the terminal view, and the test takes the palette's route as well. The review also showed that two checks in the jump test could not fail, because a hidden terminal is not repainted. They now read the terminal once it is back on screen. The open findings are in the limits below: the empty slot's key in the preview, and the creation that selects itself. A second review read what was written after the first: the fix, the rewritten tests, the key for the workspace on screen, the rule that hides a lone workspace's digit, and the shared test helpers. It reproduced one more bug of the same kind, fixed with a test that fails without the fix: the palette, closed by a slot key, kept focus until the next frame, so Enter typed straight after the key ran the palette's first command. That last fix had no further independent review. M2 step 3 had three reviews of the working tree before its first commit: a thermo-nuclear review, a comment review and a design review of the note. The first reproduced two bugs, both fixed with end-to-end tests that fail without the fix. After one note's Close the next note arrived with focus on its own Close, so keys typed for a terminal closed more records. An archive that was refused had already deleted what earlier runs left in the workspace. The review also showed that the end-to-end test of the hangup at quit could not fail, because the fixture's agent is a child of the shell and never saw the hangup. That test is removed, and a unit test with a real terminal holds the rule. It found that a workspace whose folder is gone showed only the note, with no way to forget it, which is fixed. The comment review removed a flag that guarded a state the change itself had created, and renamed four things. The design review changed the note's words: the start choices carry a label of their own, the note says Close is for good, and it says "ended" where it said "closed", which was untrue after a crash. Those fixes had no further independent review. The open findings are in the limits below.

**Unverified or limited:**

- Not run on macOS or Windows, and CI stays Linux-only for now. Owned processes are POSIX-only. Listener attribution on macOS uses `lsof` and is untested, as are the macOS keymap and installers.
- Headless only: no GPU or real-display measurements.
- Services and setup inherit the runtime's descriptors that lack close-on-exec, such as Chromium's listeners. They are no longer credited to a service, but they stay open in it.
- Two projects whose folders share a name share a workspaces folder, so their workspace names can clash. The clash is refused, never merged.
- A project whose folder is deleted or moved stays in the sidebar and says its folder is gone. Disnodo cannot remove a project yet.
- A workspace cannot start from an existing branch, and recipes have no archive command yet.
- Each change in any workspace makes the window read every project's recipe again and run Git once per project.
- A service killed by a signal reports code 128 plus the signal, such as 137.
- A window renderer that crashes again within 10 seconds of a reload stays down, and no test covers that guard.
- Terminal titles fall back to the program name, and a plain long-running command looks like an idle shell. OSC 8 links are lost on reload, and xterm.js 6 lacks the kitty keyboard protocol.
- Who wrote a status report is decided from procfs, so on Linux only. Without it every report in an agent session counts as the agent's, and a forged report there can raise the blocked level. `docs/terminal-sessions.md` lists the other limits: an agent typed by hand is a claim for good, a second can pass before Disnodo sees that the agent exited, a wrapper shell that never replaces itself is never seen to end, and a report an agent passes through from a file counts as its own.
- Real Claude Code and Codex were not run against M2 steps 1 and 3. Every agent case uses the status fixture. Quiet is verified with the fixture only, because real agents redraw while they work.
- `stopped` stays on a row until its session closes, in the run that saw it and in later ones. Closing the session is the only way to dismiss it. Deferring belongs to step 4.
- A workspace at rest prints only the service's word at the right of its second line. Whether that reads well is open until the user's day with the look.
- The app bundles Inter and Archivo, both under the SIL Open Font License, without their licence notices. Third-party notices are owed before any release.
- `Alt 1` to `Alt 9` never reach a program in a terminal, whatever the number of workspaces, so a program that binds them loses them. Claude Code's documented default keys do not use them. Codex's key reference could not be read. Rows past the ninth have no key.
- The key for an empty slot, pressed while the preview page has focus, moves focus from the page to the terminal. Other application keys that do nothing there behave the same way.
- A workspace that finishes being created selects itself, even if the user has gone to another workspace meanwhile, and an error from a creation the user has left is not shown. The review of step 2 read this in the code and did not run it. It belongs to step 4, which reworks how the selection moves.
- Bells and OSC 9 or 777 notifications end with the app. Codex's approval flow has not been observed live.
- A session from an earlier run keeps its `done` and `error` records only. A request that was open keeps no text and reads "was waiting when Disnodo ended". An agent that was mid-turn reads "was mid-turn when Disnodo ended", which the build order does not name. The screen is not kept. A service that exited is not kept as a need: after a relaunch the service reads as not running. These four are the user's calls.
- The state file is at schema 3. A build from before M2 step 3 refuses to open it. The copy the migration keeps is the way back.
- A refused archive still ends the workspace's live terminals, as it did in M1. A successful archive removes what earlier runs left in the workspace without asking.
- A write of a session's remains that fails is logged and not shown in the window. A state file whose `kept_sessions` table was removed by hand stops the app at startup.
- A double click on a note's Close closes two records. The review of step 3 also reported that the close key pressed twice closes the live terminal and then the past session that takes its place. Neither has a guard.
- node-pty is pinned to 1.2.0-beta.19, whose fork closes inherited file descriptors. Move to 1.2.0 once it is released.
- A failed worktree add leaves a checkout that is locked or has changes, a post-checkout hook's output included, and reports it, so a retry needs it removed first. Its branch checks and the branch deletion are separate Git commands, so a checkout of the branch that lands between them goes unseen. Approved file copying accepts a race with a process that swaps a directory for a symlink, as `src/core/environment/files.ts` explains.

**Blockers:** none.

# Design

Disnodo should feel like a precision instrument: calm, compact and fast, made for long daily use rather than a launch screenshot. Tokens in `src/renderer/src/styles/tokens.css` are the visual system. Use restrained surfaces, hairline dividers, colour only for meaning and monospace for technical values. No nested cards, gradients, glass, oversized headings or decorative motion. Every state is told by text or shape as well as colour.

## Attention

- Activity (what runs), attention (what needs judgment), verification (evidence) and lifecycle (active, archived) stay distinct, each in a fixed place in a row. A row's size never depends on its state.
- Attention has two levels: blocked (an agent waits on you) and ready (something to look at). Only the agent Disnodo started speaks for a session. Silence is not completion, idle is not verified, viewing is not approving, and unknown stays visibly unknown.
- The developer pulls attention and nothing pushes it. Next goes to blocked requests first, then ready ones by arrival. A background event never steals focus, reorders work, changes the workspace on screen or resizes the terminal being typed in. Desktop notifications never take focus.
- News is news once: a finished turn or error clears when its terminal is seen in a focused window. A blocking request stays until the agent moves on.
- A workspace's place in the list is its address. Rows move only when the developer creates, archives or reorders. `Alt+1`–`9` reach the first nine, `Alt+0` returns to the previous workspace.

## Operations

- **Object first.** Every action on a project, workspace or session is in the object's menu (pointer, `Shift+F10` or the menu key) and in the palette, with one name, one availability rule and one behaviour everywhere. A shortcut is only for actions used many times a day.
- **One meaning per verb.** Close ends a session. Stop ends a service. Archive puts a workspace away, ends what runs and keeps every file and conversation. Restore brings it back and starts nothing. Forget drops Disnodo's record and touches nothing on disk. Remove deletes a folder.
- **Ask only before a loss.** An action that loses nothing asks nothing. A question names what is lost and what is kept, asks one thing, and its Cancel changes nothing.
- **Focus goes back** to where it was when a menu, rename or question ends. While a name is edited, no key reaches a terminal.
- **Links are followed on purpose:** `Ctrl`+click (`Cmd` on macOS). A plain click belongs to the program in the terminal.
- **Count the interactions.** A change to a frequent task must not add key presses or pointer actions.
- **Make the simple path immediate and the advanced path obvious.** A clean interface is not the one with the fewest visible controls but the one where every visible control earns its place. Disclose progressively, but never at the cost of finding the option: a quiet control that states what will happen beats a hidden one.
- **Say the operation before it happens.** Where an action could mean two things, such as a new branch or an existing one, the control names which, and a choice never changes into the other without the developer seeing it.

## Layout

One default layout: the sidebar of projects and workspaces, the terminal, and the dock beside it with Changes, Files, Browser and Terminal. The dock starts closed and opens only on the developer's action: its button, a tab's command, or Run, which opens it on the Browser. It opens on the tab it last showed, else the Browser while a page runs, else Changes. While it is closed, its button in the terminal header shows the number of changed files and a dot while a page runs. The workspace's service has one control in the terminal header: Run, then where it runs with Stop. Restoring a workspace restores its sessions, tool and preview location, and never launches a process or implies a session survived when it did not.

Keyboard-first, not keyboard-only. Motion only shows causality and never delays typing, switching or focus. Respect reduced motion, accessible names, contrast and tab order. Handle long names, narrow panes, empty, loading and error states.

## Validation

Check UI changes in the running app through the end-to-end harness: both appearances, narrow panes, keyboard focus, overflow and native preview overlays. Browser-only screenshots cannot validate Electron-native behaviour. Pull requests with visual changes include light and dark screenshots.

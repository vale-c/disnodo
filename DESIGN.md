# Design

Disnodo should be calm, compact and fast, made for long daily use rather than a launch screenshot. The tokens in `src/renderer/src/styles/tokens.css` are the visual system. Use restrained surfaces, hairline dividers, colour only for meaning and monospace for technical values. Don't use nested cards, gradients, glass or oversized headings. Text or shape tells every state, in addition to colour.

## Attention

- Activity, attention, verification and lifecycle stay distinct, each in a fixed place in a row. Activity is what runs. Attention is what needs judgment. Verification is evidence. Lifecycle is active or archived. A row's size never depends on its state.
- Attention has two levels. Blocked means that an agent waits on you. Ready means that something is there to look at. Only the agent that Disnodo started speaks for a terminal. Silence is not completion, idle is not verified and viewing is not approving. Unknown stays visibly unknown.
- The developer pulls attention, and nothing pushes it. **Next** goes to blocked requests first, then to ready ones in order of arrival. A background event never steals focus, reorders work, changes the task on screen or resizes the terminal being typed in. Desktop notifications never take focus.
- News is news once. A finished turn or an error clears when its terminal is seen in a focused window. A blocking request stays until the agent moves on.
- A task's place in the list is its address. Rows move only when the developer creates, archives or reorders tasks. `Alt+1` to `Alt+9` reach the first nine tasks, and `Alt+0` returns to the previous task.

## Operations

- **Object first.** Every action on a project, task or terminal is in the object's menu and in the palette. The menu opens with the pointer, `Shift+F10` or the menu key. Each action has one name, one availability rule and one behaviour everywhere. Only an action used many times a day gets a shortcut.
- **One meaning per verb.** Close ends a terminal. Stop ends a service. Archive puts a task away, ends what runs, and keeps every file and conversation. Restore brings a task back and starts nothing. Forget drops Disnodo's record and touches nothing on disk. Delete removes the task's folder.
- **Ask only before a loss.** An action that loses nothing asks nothing. A question names what is lost and what is kept, and it asks one thing. Its **Cancel** changes nothing.
- **Focus goes back** to where it was when a menu, a rename or a question ends. While a name is being edited, no key reaches a terminal.
- **Links open on purpose.** `Ctrl`+click opens a link, or `Cmd`+click on macOS. A plain click belongs to the program in the terminal.
- **Count the interactions.** A change to a frequent task must not add key presses or pointer actions.
- **Make the simple path immediate and the advanced path obvious.** A clean interface is not the one with the fewest visible controls. It is the one where every visible control earns its place. Disclose progressively, but never at the cost of finding the option. A quiet control that states what will happen beats a hidden one.
- **Say the operation before it happens.** Where an action could mean two things, such as a new branch or an existing one, the control names which one. A choice never changes into the other without the developer seeing it.

## Layout

The default layout has a sidebar of projects and tasks, a working area for agent conversations and shells, and a dock for inspecting and verifying work. The dock has **Changes**, **Files** and **Browser** tabs. Browser also shows the task service’s logs.

- The sidebar’s **New task** opens the composer with **No project** selected. A project’s **+** preselects that project. The project picker lets the developer choose either destination.
- Tasks without a project have their own **No project** section after projects. They use the same task rows and archive controls. Branch selection, the service control and the dock appear for tasks with a project.

- Each task starts with the dock closed. Its button, a tab command or **Run** opens it. **Run** shows the page in **Browser**.
- Returning to a task restores its dock visibility, tab and choice of page or logs. A dock with no previous tab opens on **Browser** while a page runs, and on **Changes** otherwise.
- While the dock is closed, its button in the terminal header shows the number of changed files, and a dot while a page runs.
- Task names have their own line in the sidebar. A task with one session is one row. Child rows appear when the task has two or more sessions.
- The task's service has one control in the terminal header. It shows **Run**, then where the service runs, with **Stop**.
- Restoring a task brings back its conversations, stopped. It never implies that an agent survived.

Disnodo is keyboard-first, not keyboard-only. Motion only shows causality, and it never delays typing, switching or focus. Respect reduced motion, accessible names, contrast and tab order. Handle long names, narrow panes, and empty, loading and error states.

## Validation

Check UI changes in both appearances, in narrow panes, with keyboard focus, with overflow and with native preview overlays. Browser-only screenshots cannot validate Electron-native behaviour. Pull requests with visual changes include light and dark screenshots.

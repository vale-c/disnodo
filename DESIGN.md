# Design

Disnodo is calm, compact and responsive for daily use. Use the tokens in `src/renderer/src/styles/tokens.css`, flat panels, opaque surfaces, hairline dividers, compact headings and monospace for technical values. Interface text has two weights, 400 and 550. Corners nest: an inner radius is the outer one less the gap between them. The main button uses the text colour, and the accent shows where you are. Convey state through text or shape as well as colour. The optional new-task artwork draws your own work as threads that cross and never tangle: one bright thread for each open task, and one in the accent for the task you are starting. The project’s name sets its shape and its pair of neighbouring hues. It uses the active palette, stays clear of the composer, and holds still with reduced motion. Work in progress is two threads crossing, in eight steps a second. Theme cards show a small window in each theme’s own colours, and no artwork. Usage bars share the artwork’s dithered dots. They stay neutral until a limit runs low.

## Attention

- Activity, attention, verification and lifecycle stay distinct, each in a fixed place in a row. Activity is what runs. Attention is what needs judgment. Verification is evidence. Lifecycle is active or archived. An active task's row always has room for two lines, so a background event never moves the rows below it.
- A task that needs you has a heavier name. Attention has two levels. Blocked means that an agent waits on you. Ready means that something is there to look at. Only the agent that Disnodo started speaks for a terminal. Silence is not completion, idle is not verified and viewing is not approving. Unknown stays visibly unknown.
- **Next** goes to blocked requests first, then to ready ones in order of arrival. A background event never steals focus, reorders work, changes the task on screen or resizes the terminal being typed in. Optional desktop notifications and completion sounds leave focus where it is.
- News is news once. A finished turn or an error clears when its terminal is seen in a focused window. A blocking request stays until the agent moves on.
- A task's place in the list is its address. Rows move only when the developer creates, archives or reorders tasks. `⌘1` to `⌘9` on macOS and `Alt+1` to `Alt+9` on Linux reach the first nine tasks. The same modifier with `0` returns to the previous task.

## Operations

- **Object first.** Every action on a project, task or terminal is in the object's menu and in the palette. The menu opens with the pointer, `Shift+F10` or the menu key. Each action has one name, one availability rule and one behaviour everywhere. Only an action used many times a day gets a shortcut.
- **One meaning per verb.** Close ends a terminal. Stop ends a service. Archive puts a task away, ends what runs, and keeps every file and conversation. Restore brings a task back and starts nothing. Forget drops Disnodo's record and touches nothing on disk. Delete removes the task's folder.
- **Ask only before a loss.** An action that loses nothing asks nothing. A question names what is lost and what is kept, and it asks one thing. Its **Cancel** changes nothing.
- **Focus goes back** to where it was when a menu, a rename or a question ends. While a name is being edited, no key reaches a terminal.
- **Links open on purpose.** `Ctrl`+click opens a link, or `Cmd`+click on macOS. A plain click belongs to the program in the terminal.
- **Count the interactions.** A change to a frequent task must not add key presses or pointer actions.
- **Make the simple path immediate and the advanced path obvious.** A clean interface is not the one with the fewest visible controls. It is the one where every visible control earns its place. Disclose progressively, but never at the cost of finding the option. A quiet control that states what will happen beats a hidden one.
- **Say the operation before it happens.** Where an action could mean two things, such as a new branch or an existing one, the control names which one. A choice never changes into the other without the developer seeing it.

## Command palette

- **Search** stays visible when the sidebar is collapsed. Its shortcut and the palette’s command hints come from the shared keymap. `⌘K` on macOS and `Ctrl+Shift+P` on Linux leave `Ctrl+K` available to the terminal.
- Start with frequent actions and task switching. Search ranks exact text and word starts above fuzzy matches, includes project names for tasks, and offers actions for the current task and terminal. The default agent has one entry with its actual name and shortcut.
- Dismissal restores focus. Opening a dock tab from the palette focuses its tab so the next Tab or arrow key stays in the dock. App shortcuts dismiss the command palette before running. Settings and confirmation dialogs keep the current task in place.
- **Change theme** uses the palette to preview themes for the current colour mode. Enter commits the selection, and Escape or clicking outside restores the saved appearance. Settings also lets you assign a theme to the other colour mode and manage your library. **Browse themes** opens community packs within the Appearance picker. Selecting a variant uses the same live preview and save controls as a local theme.

## Layout

The default layout has a sidebar of projects and tasks, a working area for agent conversations and shells, and a dock for inspecting and verifying work. The dock has **Changes**, **Files** and **Browser** tabs. Browser also shows the task service’s logs.

- An account is called by who it is, then by its plan. The composer, the terminal header and the palette show accounts only for an agent that has several, so one account looks like none. Say what a switch does where it is made: new sessions use it and running ones keep theirs.
- The composer’s submit button keeps its place. The choices beside it share the rest: the account name shortens first, then they wrap.
- The sidebar’s **New task** opens the composer with **No project** selected. A project’s **+** preselects that project. The project picker lets the developer choose either destination.
- Tasks without a project have their own **No project** section after projects. Branch selection, service controls and the dock are for project tasks.
- Each task starts with the dock closed. Its button, a tab command or **Run** opens it. **Run** shows the page in **Browser**.
- Returning to a task restores its dock visibility, tab and choice of page or logs. A dock with no previous tab opens on **Browser** while a page runs, and on **Changes** otherwise.
- While the dock is closed, its button in the terminal header shows the number of changed files, and a dot while a page runs.
- Task names have their own line in the sidebar. A task with one session is one row. Child rows appear when the task has two or more sessions.
- The task's service has one control in the terminal header. It shows **Run**, then where the service runs, with **Stop**.

Keep common actions accessible by keyboard and pointer. Motion in controls shows the result of an action and leaves typing, switching and focus immediate. Respect reduced motion, accessible names, contrast and tab order. Handle long names, narrow panes, and empty, loading and error states.

## Validation

Check UI changes in both appearances, in narrow panes, with keyboard focus, with overflow and with native preview overlays. Use Electron to verify native behaviour. Include light and dark captures for product UI changes.

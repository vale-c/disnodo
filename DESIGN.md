# Design direction

## Identity

A precision instrument for software development: calm, compact, elegant, exceptionally responsive and unmistakably intentional. Design for prolonged daily use, not a launch screenshot. Learn from excellent desktop developer tools without replicating their appearance. Make complexity legible rather than decorative.

Use cohesive semantic tokens for light and dark appearance, typography, spacing, surfaces, borders, radii, icons, focus and status. Prefer restrained surfaces, subtle dividers, deliberate accents and a compact readable hierarchy. Use monospace where technical content benefits from it. Establish actual tokens in the implementation. Avoid generic dashboard aesthetics: nested cards, gratuitous gradients, glass effects, oversized headings, excessive pills and decorative motion. Minimalism must not hide essential controls. Distinguish states by text or shape as well as color.

## Interaction model

Separate the identity of the work from its presentation and from the reasons it needs attention. Projects, attention filters and focused views are perspectives on the same underlying work, not separate task stores.

- **Navigate:** retain spatial predictability and access to all work; make actionable events discoverable without forcing users to monitor activity. A stable project/workspace hierarchy with an attention layer is the starting hypothesis, not a permanent layout.
- **Create:** make agent sessions, shells and relevant workspace tools immediately accessible. Keep native tool capabilities intact; do not force a chat interface.
- **Verify:** make the correct preview, diff and available check results accessible with minimal context switching. Offer tools where they are needed rather than adding management dashboards.

Next Action takes the user to the unresolved request or relevant evidence, not merely a conversation. The user pulls it and nothing pushes it. Its order is blocked requests first, then ready ones by arrival, then claims. When the developer has work of their own, prefer answering a request beside that work (a peek) over leaving it. Moving past an item does not resolve it. Never steal focus, unexpectedly reorder active work, automatically approve requests, change the current workspace or change the bounds of the terminal the developer is typing in, in response to background events. The count of open requests is the Next control. It keeps one place and one shape, and Back sits apart from it and names where it returns. News is news once: a finished turn, an error or an ended session clears when the developer looks at its terminal in a focused window. A request that blocks an agent stays until the agent moves on, and a failed service until it runs again.

A peek lays the request's live terminal over the run pane and puts the keyboard in it. While it is up nothing else holds the keyboard. The developer's own terminal stays where and as large as it was and shows no caret, and the frame names the workspace that typing reaches. The peek key shows the next request that has a terminal and closes after the last one. `Esc` closes it and returns the keyboard to what held it. Going anywhere else ends it. A command about this terminal or this request means the peeked one. A peek never animates and resolves nothing.

A workspace's place in the list is its address. A row moves only when the user creates, archives or reorders work, and a numbered key reaches each of the first nine places. Keys reach only the workspace on screen.

Keep activity (what is running), attention (what may require judgment), verification (observed evidence) and lifecycle (active, parked, finished/archived) distinct. Give each a fixed place in a row, and never let a row's size depend on its state. Attention has three levels: blocked (an agent waits on the user), ready (something to look at) and claim (a program reported it and nothing confirmed it). Plain status is not a level. Present compact, meaningful states without exposing a matrix of internal statuses. Agent silence is not proof of completion; idle is not verified; viewing is not approving. Unknown or stale status must remain honest. A new actionable event may resurface work without changing its lifecycle.

Restore workspace context on navigation, including supported sessions, layout, tool selection and preview location. Do not silently launch new processes or imply a session survived when it did not. Offer review or archive deliberately; neither should require a separate Kanban system.

## Everyday operations

These rules govern the usability pass in `ROADMAP.md`. The user approved the pass on 2026-12-07. Its five slices, row actions, names and order, outside tools, getting around and existing branches, are built.

- **Object first, then action.** Every action on a project, a workspace or a session is offered at the object, in a menu that opens by pointer and by key, and in the palette. An action has one name, one rule for when it is available and one behaviour, wherever it is offered. A menu is never the only route to an action. A shortcut is for an action used many times a day, and most actions have none. Showing the actions beside the object spares the developer from recalling a command. A right press opens the menu at the pointer, and `Shift+F10` or the menu key opens it at a row that holds the keyboard. A press outside ends the menu and does nothing else. The list is the one the menu opened with, so a background event moves no item under the pointer.
- **Rename where the name is read.** `Enter` keeps the new name. `Esc`, a command and a press elsewhere keep the old one. While a name is edited, no key reaches a terminal. A name that cannot be kept leaves the field open and says why. The field keeps the row's height.
- **A way back before a question.** A slip is the right intention carried out wrong, such as a click on the wrong row's Archive. A way back answers a slip, so an action that loses nothing asks nothing and shows how to take it back. A mistake is the wrong intention, such as removing a workspace whose files are still needed. Only a statement of the loss answers a mistake. Ask before something is lost and at no other time. The question names what is lost and what is kept, asks one thing, and its Cancel changes nothing.
- **One meaning for each verb.** Close ends a session, or clears what an ended session left. Stop ends a service. Archive puts a workspace away, ends what runs in it and keeps every file. Restore brings the workspace back and starts nothing. The sessions and services that Archive ended stay ended, so nothing calls Restore an undo. Forget drops Disnodo's record and changes nothing on disk. Remove deletes a folder from disk.
- **Two kinds of return.** Back answers attention. It returns to the place that Next left, with its caret and draft. Previous workspace answers ordinary navigation. It returns to the workspace shown before, by whatever route the developer left it. They are separate commands with separate keys. Previous workspace has the digit no slot has, `Alt+0` or `⌘0`, beside the keys that go to a workspace. The form for a new workspace is not a place to return to.
- **Focus goes back.** When a menu, a rename or a question ends, focus returns to where it was. Keys typed straight after reach nothing else.
- **A link is followed on purpose.** `Ctrl`+click follows a link in a terminal, `Cmd`+click on macOS. A plain click belongs to the program on screen and to selecting text. Under the pointer a link shows the address it opens, with the host set apart and always whole. The note lies over the output, so the terminal keeps its size, in the half the pointer is not in.
- **A list to choose from is the palette's list.** A list such as a project's branches opens as the palette does, under its own words. It opens at once, before its items are read, so letters typed straight after are the search. Typing narrows it, `Enter` takes the first and `Esc` leaves everything as it was. What can be chosen comes first. What cannot is still listed, with where it is, and choosing it gives the reason.
- **Count the interactions.** Before a change to a frequent task, count its key presses and pointer actions. The change must not raise the count.

## Layout and behavior

Begin with one excellent default: a compact navigation area, primary working area, contextual terminal and inspection surfaces, flexible splits and command palette. Keep controls near the work they affect. Panels should be collapsible when useful. Exact navigation grouping, layout, shortcuts and palette are reversible choices.

Keyboard-first, not keyboard-only. Make frequent actions immediate, focus predictable, shortcuts discoverable and pane resizing smooth. Use motion only when it communicates causality or spatial relationships; never delay typing, switching or focus. Respect reduced motion, accessible names, contrast and sensible tab order. Handle long names, narrow panes, empty/loading/error states and disconnections without clutter or fake controls.

## Design validation

For consequential navigation decisions, compare small interactive prototypes using identical scenarios and simulated events before investing in multiple production implementations. Consider stable project-first navigation, attention-first navigation and a hybrid. Measure discovery time, interactions, mistakes, context switches and perceived effort; favor the simplest solution that performs well. Prototype only the uncertain interaction, not whole applications. Do not block the technical foundation on final visual identity.

Use Impeccable for shaping, hierarchy and critique; Emil Kowalski's design-engineering guidance for behavior, feedback and motion restraint. Use specialized audits when relevant. Project principles take precedence over generic skill advice. Capture accepted design feedback in tokens, components or concise rules.

Verify meaningful UI changes in the running application: representative window sizes, narrow panes, both appearances, keyboard focus, overflow, shortcuts, resize and native preview overlays. Inspect screenshots and actual interaction. Browser-only screenshots cannot validate Electron-native behavior. Report missing checks honestly. Prefer a small set of coherent, accessible components over a speculative component library.

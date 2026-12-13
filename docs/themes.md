# Themes

Open **Settings → Appearance** to browse the built-in themes and your local library. Selecting a theme shows its interface, syntax, diff and terminal colours in the preview. Use **Apply theme** when you want to switch. Disnodo remembers one choice for light mode and another for dark mode. **System** follows your operating system and uses the corresponding choice.

## Import, create and share

- **Import** opens a file picker and a place to paste JSON. Choose a self-contained VS Code colour-theme file, usually a `*-color-theme.json` file in the extension's source.
- **Ask an agent** opens a new task in a separate folder with an editable theme request. Pick an agent, add the style you want and click **Start task**. When the agent gives you the path to its JSON file, come back to **Import** and choose it.
- **Create** opens a starter JSON file for hand editing. **Copy agent prompt** copies the same request for use in another conversation. Preview the JSON and use **Edit theme JSON** to iterate.
- **Add & apply** saves and switches to the previewed theme. If it belongs to the other colour mode, Disnodo switches to that mode so you can see it immediately. **Add only** keeps it in the library for later.
- Select an imported theme and click **Export theme JSON** to save a portable copy. **Remove theme** removes the library entry and restores the Disnodo default for any mode that used it. Your original file is untouched.

## File format

Each file describes one light or dark palette. Disnodo reads VS Code's `name`, `type`, `colors`, and inline TextMate `tokenColors`. JSON with comments and trailing commas is accepted. Exports are plain JSON.

```json
{
  "name": "Evening Tide",
  "type": "dark",
  "colors": {
    "editor.background": "#18232C",
    "editor.foreground": "#E7EDF3",
    "sideBar.background": "#202E39",
    "focusBorder": "#FFD08A",
    "gitDecoration.addedResourceForeground": "#92D4B2",
    "gitDecoration.deletedResourceForeground": "#F89DA6",
    "terminal.background": "#152029",
    "terminal.ansiBrightCyan": "#9DE3E1"
  },
  "tokenColors": [
    { "scope": ["keyword", "storage"], "settings": { "foreground": "#F0B7DA" } },
    { "scope": "string", "settings": { "foreground": "#CDE598" } },
    { "scope": "comment", "settings": { "foreground": "#97ABB9", "fontStyle": "italic" } }
  ]
}
```

| Surface | Colour keys and behaviour |
| --- | --- |
| Interface | `editor.background`, `editor.foreground` (or `foreground`), `sideBar.background` (or `editorWidget.background`), `descriptionForeground`, `editorLineNumber.foreground`, `panel.border`, `sideBar.border`, `editorGroup.border` |
| Accent and artwork | The first readable accent from `focusBorder`, `button.background`, `textLink.foreground` and `editorCursor.foreground`. The new-task artwork uses the active foreground and accent. The user's accent setting changes controls, focus, selections, caret and artwork. |
| Terminal | `terminal.background`, `terminal.foreground`, `terminalCursor.foreground`, `terminal.selectionBackground` (or `editor.selectionBackground`), and the sixteen `terminal.ansi*` keys from `terminal.ansiBlack` to `terminal.ansiBrightWhite` |
| Diffs and status | Added and removed hues come from `gitDecoration.addedResourceForeground` and `gitDecoration.deletedResourceForeground`, with editor gutter and ANSI fallbacks. Disnodo derives subtle row tints from them. Accent changes leave these hues and terminal ANSI colours intact. |
| Code | Diffs use inline TextMate rules for foreground and font styles. The file editor maps common scopes such as keywords, strings, comments and functions to its native syntax tags. |

Colours accept `#RGB`, `#RGBA`, `#RRGGBB` and `#RRGGBBAA`. Omit fields to inherit or derive them. Without a type, Disnodo infers the mode from the background and defaults to dark when there is no background. When a colour is too close to its background, Disnodo adjusts its rendered value for readability. The exported JSON retains the supported authored values so it can be edited and shared.

Themes are local data. Unsupported keys are ignored. If a VS Code theme uses `include` or an external TextMate file, inline the inherited colours and rules into a single file before importing. Disnodo supports up to 24 themes of 256 KB each. The built-in Disnodo theme is always available as a recovery choice.

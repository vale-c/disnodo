# Themes

Open **Search** and run **Change theme** to browse the built-in and installed themes for your current colour mode. Move through the results with the arrow keys to preview, press **Enter** to apply, or press **Escape** to keep your saved theme.

Open **Settings → Appearance → Themes** and select a theme to preview it across the app. **Cancel preview**, Escape, or closing Settings restores your saved appearance. **Apply theme** keeps the preview. Switch independently between **System**, **Light**, and **Dark** using **Colour mode**.

System uses your saved choice for the operating system’s current mode. You can try a theme from the opposite mode, then use **Use for Light** or **Use for Dark** to save that assignment. The app returns to the current mode when the preview ends.

## Browse community themes

1. Open **Settings → Appearance → Themes → Browse themes**. Pick a featured pack or search Open VSX.
2. Select a light or dark variant to preview it across Disnodo. Try another variant or use **Cancel preview** to return to your saved appearance.
3. Choose **Save & apply** to use the theme now, **Use for Light** or **Use for Dark** to assign it to the other mode, or **Add only** to keep it for later.

Browsing needs an internet connection. Once saved, a theme works offline and you can edit, duplicate, or export its JSON. Disnodo reads colour theme data from the package and resolves supported relative references inside it. Disnodo never installs or runs extension code.

The gallery groups themes for the current colour mode into **Core** and **Atmospheric** collections. **Installed** holds themes you’ve added, including ones you can assign to the other mode.

- **Core** includes Disnodo in light and dark, Gruvbox and Night Owl in dark, and Flexoki in light.
- **Atmospheric** includes Catppuccin Mocha and Latte, Tokyo Night and Tokyo Night Light, and Rosé Pine and Rosé Pine Dawn. Vesper, Poimandres Storm, and Kanagawa Dragon are dark themes.

A saved choice for a removed built-in variant falls back to Disnodo for that mode. See the [upstream palette credits](../assets/licenses/theme-palettes.md).

## Make it yours

- **Accent** offers presets, a colour picker, a hex field, and **Restore theme accent**. Use **Apply theme** to keep an accent change. Disnodo adjusts its rendered colour for contrast.
- **Edit theme JSON** revises an installed theme in place. **Duplicate theme** starts an editable copy of any theme, including built-ins. Preview valid JSON, then **Save & apply**. For a new theme, **Add only** keeps it in the library for later.
- Open **Manage → Import** to choose a file or paste JSON. If you have a task open, **Choose file** starts in its folder. **Create** gives you a starter theme and a copyable prompt for other agents.
- **Ask an agent** opens the New task composer with an editable theme request. You can choose a project or leave it set to No project, and attach reference files. **Refine with an agent** starts with the selected theme’s JSON, or its colours if the syntax rules would exceed the prompt budget. Describe the result you want and start the task. When the agent saves the JSON, open **Appearance → Themes → Manage → Import → Choose file** from that task, preview it, then decide whether to apply it.
- **Export theme JSON** saves a portable copy. **Remove theme** removes the library entry and restores the Disnodo default for any mode that used it. Your original file is untouched.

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
| Accent and artwork | The first readable accent from `focusBorder`, `button.background`, `textLink.foreground` and `editorCursor.foreground`. The new-task artwork uses the active foreground and accent, and the blue, magenta, red, orange, green and cyan of the theme. The user's accent setting changes controls, focus, selections, caret and artwork. |
| Terminal | `terminal.background`, `terminal.foreground`, `terminalCursor.foreground`, `terminal.selectionBackground` (or `editor.selectionBackground`), and the sixteen `terminal.ansi*` keys from `terminal.ansiBlack` to `terminal.ansiBrightWhite` |
| Diffs and status | Added and removed hues come from `gitDecoration.addedResourceForeground` and `gitDecoration.deletedResourceForeground`, with editor gutter and ANSI fallbacks. Disnodo derives subtle row tints from them. Accent changes leave these hues and terminal ANSI colours intact. |
| Code | Diffs use inline TextMate rules for foreground and font styles. The file editor maps common scopes such as keywords, strings, comments and functions to its native syntax tags. |

Colours accept `#RGB`, `#RGBA`, `#RRGGBB` and `#RRGGBBAA`. Omit fields to inherit or derive them. Without a type, Disnodo infers the mode from the background and defaults to dark when there is no background. When a colour is too close to its background, Disnodo adjusts its rendered value for readability. The exported JSON retains the supported authored values so it can be edited and shared.

Themes are local data. Unsupported keys are ignored. When you choose a file, relative JSON `include` references can point to files in the chosen theme’s folder or its subfolders. The importer merges the parent’s colours with the child’s overrides and reads the child’s TextMate rules after the parent’s. Imported themes and exports are self-contained. For pasted themes, external TextMate files, or includes outside that folder, inline the inherited data first.

Disnodo supports up to 24 themes of 256 KB each. The built-in Disnodo theme is always available as a recovery choice.

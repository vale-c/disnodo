---
version: 1
slug: "src-renderer-src-app-tsx"
primary_target: "src/renderer/src/App.tsx"
related_targets: []
---

# Desktop shell

Scope: the Electron app shell (window layout, terminal, preview, command palette). Mode: Operate.
Audience: developers running coding agents and shells against real projects, for hours at a time.
Task: run and steer work in a workspace, then inspect the result without leaving it.
Constraints: DESIGN.md pins restraint, compactness, keyboard-first behaviour, both appearances, no decorative motion. Native preview views draw above the DOM.

## Direction contract

THESIS: One workspace, its work and its result side by side: the live terminal and the running app's real page, with nothing in between. Refuses the agent dashboard of cards, the chat-first column and tab-bar sprawl.

OWN-WORLD: Cool graphite neutrals (hue 260, chroma at most 0.01); the work plane (terminal, preview) one step from the chrome; 1px hairlines, no cards, the only shadow on the floating palette. Inter with disambiguated l/I/1 at 12-13px; the user's monospace for terminal output and every measurement (ports, PIDs, exit codes), tabular figures. Colour only for meaning: amber attention, blue activity, green success, red danger, each paired with a drawn glyph.

STORY: The developer opens Disnodo into a running shell in their workspace, runs commands, sees the dev server's page beside it, reloads or inspects it, and reaches any command with one chord.

FIRST VIEWPORT: Left rail about 232px: workspace name and path, then the session list with state glyphs and a New terminal action, a shortcut hint at the foot. Centre: a 34px pane header (glyph, title, status) over the terminal, which fills the height. Right, about 42%: a 34px preview toolbar (glyph, host:port in mono, reload, devtools) over the native page. All three panes resize by keyboard and pointer; rail and preview collapse.

FORM: hairline precision instrument; seed: none (pinned) "A precision instrument for software development: calm, compact, elegant, exceptionally responsive and unmistakably intentional." Signature move: one drawn state-glyph vocabulary (activity dot, attention diamond, success check, failure cross, unknown dashed ring) used identically in the rail, pane headers and palette.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

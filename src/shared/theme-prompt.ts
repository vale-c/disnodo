import type { ThemeFile } from './theme-file';

const themeRequestTitle = 'Design a Disnodo theme';

const themeInstructions = `Create a self-contained VS Code colour-theme JSON file. If I haven't described a style yet, ask about the mood, colours or references I want. Give the theme a name and a type of light or dark.

Use hex colours for editor.background, editor.foreground, sideBar.background, focusBorder, descriptionForeground and panel.border. Include gitDecoration.addedResourceForeground and gitDecoration.deletedResourceForeground for diffs. Give the terminal a background, foreground and all 16 ANSI colours, including the bright variants. Use inline TextMate tokenColors for comments, strings, keywords, constants, functions and types. Keep text readable on the editor, sidebar and diff backgrounds.

Save one .json file in the task folder with no external includes and tell me its full path. I'll preview it in Disnodo under Settings → Appearance → Import.`;

export const themePrompt = `${themeRequestTitle}\n\n${themeInstructions}`;

export function refinementPrompt(file: ThemeFile): string {
  const full = JSON.stringify(file);
  const inline = full.length <= 24_000;
  const source = inline
    ? full
    : JSON.stringify({ name: file.name, type: file.type, colors: file.colors });
  return `Refine ${file.name}\n\n${themeInstructions}\n\n${inline ? 'Starting theme' : 'Starting palette (derive matching syntax colours)'}:\n${source}`;
}

import type { ThemeFile } from '@shared/theme-file';
import { themeInstructions, themeRequestTitle } from '@shared/theme-prompt';

export interface TaskTemplate {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly instructions: string;
  readonly hint: string;
}

export interface ThemeRefinement {
  readonly id: string;
  readonly file: ThemeFile;
}

export const themeTask: TaskTemplate = {
  id: 'theme',
  title: 'Design a theme',
  prompt: `${themeRequestTitle}\n\n`,
  instructions: themeInstructions,
  hint: 'Describe the colours or mood you want. Import the JSON the agent saves to preview it.',
};

export function refinementTask({ id, file }: ThemeRefinement): TaskTemplate {
  const full = JSON.stringify(file);
  const inline = full.length <= 24_000;
  const source = inline
    ? full
    : JSON.stringify({ name: file.name, type: file.type, colors: file.colors });
  return {
    ...themeTask,
    id: `refine-${id}-${file.type}`,
    title: 'Refine a theme',
    prompt: `Refine ${file.name}\n\n`,
    instructions: `${themeInstructions}\n\n${inline ? 'Starting theme' : 'Starting palette (derive matching syntax colours)'}:\n${source}`,
  };
}

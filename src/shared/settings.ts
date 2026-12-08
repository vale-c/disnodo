import type { AgentId } from './agents';
import type { Appearance } from './themes';

export const themes = ['system', 'light', 'dark'] as const;
export type Theme = (typeof themes)[number];

/** Choices the user makes once and the runtime keeps. */
export interface Settings {
  readonly theme: Theme;
  /** The agent "New agent session" starts; null until one is chosen, then the first found. */
  readonly agent: AgentId | null;
  /** Arguments added after each agent's command, as the user typed them; absent when none. */
  readonly agentArgs: Readonly<Partial<Record<AgentId, string>>>;
  /** Theme family, accent, fonts and layout choices. */
  readonly appearance: Appearance;
}

/** Characters a shell would read as more than words; arguments may not hold them. */
const shellSyntax = /[;&|<>`$(){}\\\n\r*?![\]~#]/;

/**
 * Splits typed agent arguments into words, honouring single and double quotes. They are
 * passed as plain words, so text a shell would run or expand is refused rather than quoted
 * into something the user did not mean.
 */
export function parseAgentArgs(text: string): { args: string[] } | { error: string } {
  const args: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of text.matchAll(pattern)) {
    const word = match[1] ?? match[2] ?? match[3] ?? '';
    if (match[3] !== undefined && (shellSyntax.test(word) || /["']/.test(word))) {
      return { error: `Arguments are plain words, so ${word} cannot be one. Quote it.` };
    }
    args.push(word);
  }
  return { args };
}

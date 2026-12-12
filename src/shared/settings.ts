import type { AgentId, LaunchChoices } from './agents';
import type { Appearance } from './appearance';

export const themes = ['system', 'light', 'dark'] as const;
export type Theme = (typeof themes)[number];

export interface Settings {
  readonly theme: Theme;
  /** Null until chosen; then the first one found. */
  readonly agent: AgentId | null;
  readonly agentArgs: Readonly<Partial<Record<AgentId, string>>>;
  /** An absent agent starts with `defaultLaunch`. */
  readonly agentLaunch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly appearance: Appearance;
  readonly notify: NotifySettings;
}

export interface NotifySettings {
  readonly waits: boolean;
  readonly finishes: boolean;
  readonly completionSound: CompletionSound;
  readonly customSoundName?: string;
}

export const customSoundMaxBytes = 5_000_000;
export const customSoundMaxSeconds = 5;

export const completionSounds = [
  'off',
  'felt-bell',
  'platform-six',
  'floppy-drive',
  'bonus-room',
  'custom',
] as const;
export type CompletionSound = (typeof completionSounds)[number];

export const defaultNotify: NotifySettings = {
  waits: true,
  finishes: true,
  completionSound: 'off',
};

export function parseNotify(stored: unknown): NotifySettings {
  const value =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const name = value['customSoundName'];
  const customSoundName =
    typeof name === 'string' && name.trim() && name.length <= 255 ? name : undefined;
  return {
    waits: typeof value['waits'] === 'boolean' ? value['waits'] : defaultNotify.waits,
    finishes: typeof value['finishes'] === 'boolean' ? value['finishes'] : defaultNotify.finishes,
    completionSound:
      completionSounds.find(
        (sound) => sound === value['completionSound'] && (sound !== 'custom' || customSoundName),
      ) ?? defaultNotify.completionSound,
    ...(customSoundName && { customSoundName }),
  };
}

const shellSyntax = /[;&|<>`$(){}\\\n\r*?![\]~#]/;

/** Unquoted shell syntax is refused, not reinterpreted. */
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

import { nativeTheme } from 'electron';
import { z } from 'zod';
import type { Preferences } from '../core/storage/preferences';
import { WorkspaceError } from '../core/workspace/errors';
import { channels } from '@shared/ipc';
import { parseAgentArgs, themes, type Settings, type Theme } from '@shared/settings';
import type { AgentId } from '@shared/workspace';
import { attempt, type IpcRouter } from './ipc';

const agentIds = ['claude', 'codex'] as const satisfies readonly AgentId[];

const change = z
  .object({
    theme: z.enum(themes),
    agent: z.enum(agentIds),
    agentArgs: z.object({ id: z.enum(agentIds), text: z.string().max(4_096) }),
  })
  .partial();

/** The settings as stored, each value checked again as it is read. */
export function readSettings(preferences: Preferences): Settings {
  const theme = preferences.get('theme');
  const agent = preferences.get('agent');
  return {
    theme: themes.includes(theme as Theme) ? (theme as Theme) : 'system',
    agent: agentIds.find((id) => id === agent) ?? null,
    agentArgs: {
      claude: preferences.get('agent-args:claude') ?? '',
      codex: preferences.get('agent-args:codex') ?? '',
    },
  };
}

/** The words added to an agent's command, or none when what is stored no longer parses. */
export function agentArgs(preferences: Preferences, id: AgentId): string[] {
  const parsed = parseAgentArgs(preferences.get(`agent-args:${id}`) ?? '');
  return 'args' in parsed ? parsed.args : [];
}

/** Applies the stored theme to every window and page, before any window opens. */
export function applyTheme(preferences: Preferences): void {
  nativeTheme.themeSource = readSettings(preferences).theme;
}

export function registerSettingsBridge(router: IpcRouter, preferences: Preferences): void {
  router.handle(channels.settingsGet, z.undefined(), () => readSettings(preferences));
  router.handle(channels.settingsSet, change, (update) =>
    attempt(() => {
      if (update.agentArgs) {
        const parsed = parseAgentArgs(update.agentArgs.text);
        if ('error' in parsed) throw new WorkspaceError(parsed.error);
        preferences.set(`agent-args:${update.agentArgs.id}`, update.agentArgs.text.trim());
      }
      if (update.agent) preferences.set('agent', update.agent);
      if (update.theme) {
        preferences.set('theme', update.theme);
        nativeTheme.themeSource = update.theme;
      }
      return readSettings(preferences);
    }),
  );
}

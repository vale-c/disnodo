import { nativeTheme } from 'electron';
import { z } from 'zod';
import type { PreferenceKey, Preferences } from '../core/storage/preferences';
import { WorkspaceError } from '../core/workspace/errors';
import { ipc } from '@shared/ipc';
import {
  completionSounds,
  customSoundMaxBytes,
  parseAgentArgs,
  parseNotify,
  themes,
  type Settings,
  type Theme,
} from '@shared/settings';
import {
  agentIds,
  defaultLaunch,
  isAgentId,
  launchWord,
  launchWords,
  type AgentId,
  type LaunchChoices,
} from '@shared/agents';
import { parseAppearance } from '@shared/appearance';
import { attempt, type IpcRouter } from './ipc';

const change = z.tuple([
  z
    .object({
      theme: z.enum(themes),
      agent: z.enum(agentIds),
      agentArgs: z.object({ id: z.enum(agentIds), text: z.string().max(4_096) }),
      agentLaunch: z.object({
        id: z.enum(agentIds),
        model: z.string().regex(launchWord).nullable().optional(),
        effort: z.string().regex(launchWord).nullable().optional(),
        fast: z.boolean().optional(),
        access: z.enum(['full', 'ask']).optional(),
      }),
      // Checked field by field as it is read, so a bad field falls back rather than refusing all.
      appearance: z.record(z.string().max(40), z.unknown()),
      notify: z.object({
        waits: z.boolean().exactOptional(),
        finishes: z.boolean().exactOptional(),
        completionSound: z.enum(completionSounds).exactOptional(),
      }),
      customSound: z
        .object({
          name: z.string().trim().min(1).max(255),
          bytes: z
            .instanceof(ArrayBuffer)
            .refine(({ byteLength }) => byteLength > 0 && byteLength <= customSoundMaxBytes),
        })
        .nullable(),
    })
    .partial(),
]);

function readTheme(preferences: Preferences): Theme {
  const theme = preferences.get('theme');
  return themes.includes(theme as Theme) ? (theme as Theme) : 'system';
}

function readSettings(preferences: Preferences): Settings {
  const agent = preferences.get('agent');
  return {
    theme: readTheme(preferences),
    // An unsupported saved default reads as none.
    agent: isAgentId(agent) ? agent : null,
    appearance: readJson(preferences, 'appearance', parseAppearance),
    notify: readJson(preferences, 'notify', parseNotify),
    agentArgs: Object.fromEntries(
      agentIds.flatMap((id) => {
        const text = preferences.get(`agent-args:${id}`);
        return text ? [[id, text]] : [];
      }),
    ),
    agentLaunch: Object.fromEntries(agentIds.map((id) => [id, readLaunch(preferences, id)])),
  };
}

const storedLaunch = z.object({
  model: z.string().regex(launchWord).optional().catch(undefined),
  effort: z.string().regex(launchWord).optional().catch(undefined),
  fast: z.boolean().optional().catch(undefined),
  // Only no record at all means full access.
  access: z.enum(['full', 'ask']).catch('ask'),
});

/** Flags in the developer's own arguments that choose how the agent asks for approval. */
const ownAccess =
  /^(-a|-s|--ask-for-approval|--sandbox|--full-auto|--approval-mode|--permission-mode|--always-approve|--dangerously-[\w-]+)(=|$)/;

function readLaunch(preferences: Preferences, id: AgentId): LaunchChoices {
  const stored = preferences.get(`agent-launch:${id}`);
  if (stored === undefined) return defaultLaunch;
  try {
    const parsed = storedLaunch.parse(JSON.parse(stored));
    return {
      access: parsed.access,
      ...(parsed.model !== undefined && { model: parsed.model }),
      ...(parsed.effort !== undefined && { effort: parsed.effort }),
      ...(parsed.fast && { fast: true }),
    };
  } catch {
    return { access: 'ask' };
  }
}

export function agentWords(preferences: Preferences, id: AgentId): string[] {
  const own = agentArgs(preferences, id);
  const choices = readLaunch(preferences, id);
  // The developer's own approval flags win: adding full access too makes Codex refuse to start.
  const access = own.some((word) => ownAccess.test(word)) ? 'ask' : choices.access;
  return [...launchWords(id, { ...choices, access }), ...own];
}

/** `parse` falls back to defaults for anything it cannot read, including null. */
function readJson<T>(
  preferences: Preferences,
  key: PreferenceKey,
  parse: (value: unknown) => T,
): T {
  try {
    return parse(JSON.parse(preferences.get(key) ?? 'null'));
  } catch {
    return parse(null);
  }
}

/** None when what is stored no longer parses. */
export function agentArgs(preferences: Preferences, id: AgentId): string[] {
  const parsed = parseAgentArgs(preferences.get(`agent-args:${id}`) ?? '');
  return 'args' in parsed ? parsed.args : [];
}

/** Before any window opens. */
export function applyTheme(preferences: Preferences): void {
  nativeTheme.themeSource = readTheme(preferences);
}

export function registerSettingsBridge(router: IpcRouter, preferences: Preferences): void {
  router.handle(ipc.settings.get, z.tuple([]), () => readSettings(preferences));
  router.handle(ipc.settings.completionAudio, z.tuple([]), () => preferences.completionAudio());
  router.handle(ipc.settings.set, change, ([update]) =>
    attempt(() => {
      if (update.agentArgs) {
        const parsed = parseAgentArgs(update.agentArgs.text);
        if ('error' in parsed) throw new WorkspaceError(parsed.error);
        preferences.set(`agent-args:${update.agentArgs.id}`, update.agentArgs.text.trim());
      }
      if (update.agentLaunch) {
        const { id, model, effort, fast, access } = update.agentLaunch;
        const now = readLaunch(preferences, id);
        // Absent keeps the stored choice; null clears it.
        const keep = (given: string | null | undefined, kept: string | undefined) =>
          given === undefined ? kept : (given ?? undefined);
        const nextModel = keep(model, now.model);
        const nextEffort = keep(effort, now.effort);
        const next: LaunchChoices = {
          access: access ?? now.access,
          ...(nextModel !== undefined && { model: nextModel }),
          ...(nextEffort !== undefined && { effort: nextEffort }),
          ...((fast ?? now.fast) && { fast: true }),
        };
        preferences.set(`agent-launch:${id}`, JSON.stringify(next));
      }
      if (update.agent) preferences.set('agent', update.agent);
      if (update.appearance) {
        const next = parseAppearance({
          ...readJson(preferences, 'appearance', parseAppearance),
          ...update.appearance,
        });
        preferences.set('appearance', JSON.stringify(next));
      }
      if (update.notify || update.customSound !== undefined) {
        const current = readJson(preferences, 'notify', parseNotify);
        const notify = {
          ...current,
          ...update.notify,
        };
        if (update.customSound === undefined) {
          preferences.set('notify', JSON.stringify(parseNotify(notify)));
        } else {
          const next = parseNotify({
            ...notify,
            customSoundName: update.customSound?.name,
            completionSound:
              update.customSound !== null && current.customSoundName === undefined
                ? 'custom'
                : notify.completionSound,
          });
          preferences.setCompletionAudio(JSON.stringify(next), update.customSound?.bytes ?? null);
        }
      }
      if (update.theme) {
        preferences.set('theme', update.theme);
        nativeTheme.themeSource = update.theme;
      }
      return readSettings(preferences);
    }),
  );
}

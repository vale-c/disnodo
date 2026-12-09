import { nativeTheme } from 'electron';
import { z } from 'zod';
import type { Preferences } from '../core/storage/preferences';
import { WorkspaceError } from '../core/workspace/errors';
import { channels } from '@shared/ipc';
import { parseAgentArgs, parseNotify, themes, type Settings, type Theme } from '@shared/settings';
import {
  agentIds,
  defaultLaunch,
  isAgentId,
  launchWord,
  launchWords,
  type AgentId,
  type LaunchChoices,
} from '@shared/agents';
import { parseAppearance } from '@shared/themes';
import { attempt, type IpcRouter } from './ipc';

const change = z
  .object({
    theme: z.enum(themes),
    agent: z.enum(agentIds),
    agentArgs: z.object({ id: z.enum(agentIds), text: z.string().max(4_096) }),
    // A model or effort set to null goes back to the agent's own default.
    agentLaunch: z.object({
      id: z.enum(agentIds),
      model: z.string().regex(launchWord).nullable().optional(),
      effort: z.string().regex(launchWord).nullable().optional(),
      access: z.enum(['full', 'ask']).optional(),
    }),
    // Checked value by value as it is read, so a bad field falls back rather than refusing all.
    appearance: z.record(z.string().max(40), z.unknown()),
    notify: z.object({ waits: z.boolean(), finishes: z.boolean() }).partial(),
    persistentSessions: z.boolean(),
  })
  .partial();

/**
 * Whether new sessions go to the persistent runtime: turned on, and possible here. `unavailable`
 * says why sessions cannot outlive the app on this machine, if they cannot.
 */
export function persistentSessionsOn(
  preferences: Preferences,
  unavailable: string | undefined,
): boolean {
  return preferences.get('persistent-sessions') === 'on' && unavailable === undefined;
}

/** The settings as stored, each value checked again as it is read. */
export function readSettings(preferences: Preferences, unavailable: string | undefined): Settings {
  const theme = preferences.get('theme');
  const agent = preferences.get('agent');
  return {
    theme: themes.includes(theme as Theme) ? (theme as Theme) : 'system',
    // An agent this version does not know, e.g. one a newer version stored, reads as none.
    agent: isAgentId(agent) ? agent : null,
    appearance: readAppearance(preferences),
    notify: readNotify(preferences),
    agentArgs: Object.fromEntries(
      agentIds.flatMap((id) => {
        const text = preferences.get(`agent-args:${id}`);
        return text ? [[id, text]] : [];
      }),
    ),
    agentLaunch: Object.fromEntries(agentIds.map((id) => [id, readLaunch(preferences, id)])),
    persistentSessions: {
      on: persistentSessionsOn(preferences, unavailable),
      ...(unavailable !== undefined && { unavailable }),
    },
  };
}

const storedLaunch = z.object({
  model: z.string().regex(launchWord).optional().catch(undefined),
  effort: z.string().regex(launchWord).optional().catch(undefined),
  // A stored record whose access can't be read asks first; only no record at all means full.
  access: z.enum(['full', 'ask']).catch('ask'),
});

/** Flags in a developer's own arguments that already choose how the agent asks for approval. */
const ownAccess =
  /^(-a|-s|--ask-for-approval|--sandbox|--full-auto|--approval-mode|--permission-mode|--yolo|--force|--auto|--always-approve|--allow-all[\w-]*|--trust-all-tools|--dangerously-[\w-]+)(=|$)/;

function readLaunch(preferences: Preferences, id: AgentId): LaunchChoices {
  const stored = preferences.get(`agent-launch:${id}`);
  if (stored === undefined) return defaultLaunch;
  try {
    const parsed = storedLaunch.parse(JSON.parse(stored));
    return {
      access: parsed.access,
      ...(parsed.model !== undefined && { model: parsed.model }),
      ...(parsed.effort !== undefined && { effort: parsed.effort }),
    };
  } catch {
    return { access: 'ask' };
  }
}

/** The words the agent's launch choices add, then the developer's own arguments. */
export function agentWords(preferences: Preferences, id: AgentId): string[] {
  const own = agentArgs(preferences, id);
  const choices = readLaunch(preferences, id);
  // The developer's own approval flags win: adding full access too makes Codex refuse to start.
  const access = own.some((word) => ownAccess.test(word)) ? 'ask' : choices.access;
  return [...launchWords(id, { ...choices, access }), ...own];
}

function readAppearance(preferences: Preferences) {
  try {
    return parseAppearance(JSON.parse(preferences.get('appearance') ?? 'null'));
  } catch {
    return parseAppearance(null);
  }
}

function readNotify(preferences: Preferences) {
  try {
    return parseNotify(JSON.parse(preferences.get('notify') ?? 'null'));
  } catch {
    return parseNotify(null);
  }
}

/** The words added to an agent's command, or none when what is stored no longer parses. */
export function agentArgs(preferences: Preferences, id: AgentId): string[] {
  const parsed = parseAgentArgs(preferences.get(`agent-args:${id}`) ?? '');
  return 'args' in parsed ? parsed.args : [];
}

/** Applies the stored theme to every window and page, before any window opens. */
export function applyTheme(preferences: Preferences): void {
  nativeTheme.themeSource = readSettings(preferences, undefined).theme;
}

export function registerSettingsBridge(
  router: IpcRouter,
  preferences: Preferences,
  persistenceUnavailable: string | undefined,
): void {
  router.handle(channels.settingsGet, z.undefined(), () =>
    readSettings(preferences, persistenceUnavailable),
  );
  router.handle(channels.settingsSet, change, (update) =>
    attempt(() => {
      if (update.agentArgs) {
        const parsed = parseAgentArgs(update.agentArgs.text);
        if ('error' in parsed) throw new WorkspaceError(parsed.error);
        preferences.set(`agent-args:${update.agentArgs.id}`, update.agentArgs.text.trim());
      }
      if (update.agentLaunch) {
        const { id, model, effort, access } = update.agentLaunch;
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
        };
        preferences.set(`agent-launch:${id}`, JSON.stringify(next));
      }
      if (update.agent) preferences.set('agent', update.agent);
      if (update.appearance) {
        const next = parseAppearance({ ...readAppearance(preferences), ...update.appearance });
        preferences.set('appearance', JSON.stringify(next));
      }
      if (update.notify) {
        const next = parseNotify({ ...readNotify(preferences), ...update.notify });
        preferences.set('notify', JSON.stringify(next));
      }
      if (update.persistentSessions !== undefined) {
        if (update.persistentSessions && persistenceUnavailable !== undefined) {
          throw new WorkspaceError(persistenceUnavailable);
        }
        preferences.set('persistent-sessions', update.persistentSessions ? 'on' : 'off');
      }
      if (update.theme) {
        preferences.set('theme', update.theme);
        nativeTheme.themeSource = update.theme;
      }
      return readSettings(preferences, persistenceUnavailable);
    }),
  );
}

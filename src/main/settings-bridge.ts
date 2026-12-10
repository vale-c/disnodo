import { nativeTheme } from 'electron';
import { z } from 'zod';
import type { PreferenceKey, Preferences } from '../core/storage/preferences';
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
    // null returns to the agent's own default.
    agentLaunch: z.object({
      id: z.enum(agentIds),
      model: z.string().regex(launchWord).nullable().optional(),
      effort: z.string().regex(launchWord).nullable().optional(),
      fast: z.boolean().optional(),
      access: z.enum(['full', 'ask']).optional(),
    }),
    // Checked field by field as it is read, so a bad field falls back rather than refusing all.
    appearance: z.record(z.string().max(40), z.unknown()),
    notify: z.object({ waits: z.boolean(), finishes: z.boolean() }).partial(),
    persistentSessions: z.boolean(),
  })
  .partial();

/** Whether sessions can outlive the app here: why not, or undefined when they can. */
export interface Persistence {
  /** null before anyone has asked. */
  readonly known: () => string | undefined | null;
  readonly check: () => Promise<string | undefined>;
}

export function persistentSessionsOn(preferences: Preferences, persistence: Persistence): boolean {
  return preferences.get('persistent-sessions') === 'on' && persistence.known() === undefined;
}

export function readSettings(preferences: Preferences, persistence?: Persistence): Settings {
  const unavailable = persistence?.known() ?? undefined;
  const theme = preferences.get('theme');
  const agent = preferences.get('agent');
  return {
    theme: themes.includes(theme as Theme) ? (theme as Theme) : 'system',
    // One a newer version stored reads as none.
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
    persistentSessions: {
      on: persistence !== undefined && persistentSessionsOn(preferences, persistence),
      ...(unavailable !== undefined && { unavailable }),
    },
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
  nativeTheme.themeSource = readSettings(preferences).theme;
}

export function registerSettingsBridge(
  router: IpcRouter,
  preferences: Preferences,
  persistence: Persistence,
): void {
  router.handle(channels.settingsGet, z.undefined(), () => readSettings(preferences, persistence));
  router.handle(channels.settingsSet, change, async (update) => {
    const unavailable = update.persistentSessions ? await persistence.check() : undefined;
    return attempt(() => {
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
      if (update.notify) {
        const next = parseNotify({
          ...readJson(preferences, 'notify', parseNotify),
          ...update.notify,
        });
        preferences.set('notify', JSON.stringify(next));
      }
      if (update.persistentSessions !== undefined) {
        if (unavailable !== undefined) throw new WorkspaceError(unavailable);
        preferences.set('persistent-sessions', update.persistentSessions ? 'on' : 'off');
      }
      if (update.theme) {
        preferences.set('theme', update.theme);
        nativeTheme.themeSource = update.theme;
      }
      return readSettings(preferences, persistence);
    });
  });
}

import {
  environmentNeeds,
  exitedCleanly,
  exitText,
  sessionActivity,
  sessionNeeds,
  sortNeeds,
  type Activity,
  type Need,
} from '@shared/attention';
import type { ReportSource, TerminalSessionInfo } from '@shared/terminal';
import type { EnvironmentState, WorkspaceInfo } from '@shared/workspace';
import { activityText } from '../terminal/session-state';
import type { GlyphState } from '../ui/Glyph';

export interface ServiceState {
  readonly glyph: GlyphState;
  /** A few words, or empty when nothing is happening. */
  readonly text: string;
}

/** The one mapping from a workspace's environment phase to a glyph and words, for the sidebar and the run pane. */
export function serviceState(environment: EnvironmentState): ServiceState {
  switch (environment.phase) {
    case 'idle':
      return { glyph: 'idle', text: '' };
    case 'setting-up':
      return { glyph: 'active', text: 'setting up' };
    case 'setup-failed':
      return { glyph: 'failure', text: 'setup failed' };
    case 'running':
      return environment.page
        ? { glyph: 'live', text: 'running' }
        : { glyph: 'active', text: 'starting' };
    case 'stopping':
      return { glyph: 'active', text: 'stopping' };
    case 'exited':
      return exitedCleanly(environment.exit)
        ? { glyph: 'idle', text: 'exited' }
        : { glyph: 'failure', text: exitText(environment.exit) };
    case 'port-conflict':
      return { glyph: 'failure', text: 'ports in use' };
    case 'ports-still-bound':
      return { glyph: 'failure', text: 'ports held' };
  }
}

/** What a workspace says in the sidebar: what runs, what needs the user, and the service. */
export type WorkspaceRow =
  | { readonly kind: 'archived' }
  /** The checkout is gone, half-made or not checked yet: nothing else is known. */
  | { readonly kind: 'unavailable'; readonly text: 'missing' | 'interrupted' | '' }
  | {
      readonly kind: 'usable';
      /** The leading mark and its accessible name. */
      readonly lead: { readonly glyph: GlyphState; readonly label: string };
      /** Open needs, most pressing first. */
      readonly needs: readonly Need[];
      /** What a program here is doing, and whether it said so itself. The text is empty when nothing to say. */
      readonly activity: { readonly text: string; readonly source: 'observed' | 'reported' };
      /** The service's state in a few words. Empty when a need already states it. */
      readonly serviceText: string;
    };

export function workspaceRow(
  workspace: WorkspaceInfo,
  sessions: readonly TerminalSessionInfo[],
): WorkspaceRow {
  if (workspace.archived) return { kind: 'archived' };
  switch (workspace.checkout.kind) {
    case 'missing':
      return { kind: 'unavailable', text: 'missing' };
    case 'incomplete':
      return { kind: 'unavailable', text: 'interrupted' };
    case 'unknown':
      return { kind: 'unavailable', text: '' };
    case 'ready':
      break;
  }

  const fromEnvironment = environmentNeeds(workspace.environment);
  const needs = sortNeeds([...sessions.flatMap(sessionNeeds), ...fromEnvironment]);
  const activity = mostActive(sessions.map(sessionActivity));
  const service = serviceState(workspace.environment);
  return {
    kind: 'usable',
    lead: lead(activity, service),
    needs,
    activity: {
      text: activityText(activity),
      source: activity.kind === 'working' ? 'reported' : 'observed',
    },
    serviceText: fromEnvironment.length > 0 ? '' : service.text,
  };
}

const activityRank: Record<Activity['kind'], number> = {
  none: 0,
  waiting: 1,
  working: 2,
  quiet: 3,
};

/** Quiet, then working, then waiting, then none; the first of equals. */
function mostActive(activities: readonly Activity[]): Activity {
  let found: Activity = { kind: 'none' };
  for (const activity of activities) {
    if (activityRank[activity.kind] > activityRank[found.kind]) found = activity;
  }
  return found;
}

function lead(activity: Activity, service: ServiceState): { glyph: GlyphState; label: string } {
  switch (activity.kind) {
    case 'quiet':
      return { glyph: 'quiet', label: named(activity, 'quiet', 'says "working", quiet') };
    case 'working':
      return { glyph: 'active', label: named(activity, 'working', 'says "working"') };
    case 'waiting':
      return { glyph: 'paused', label: `${activity.who} waiting` };
    case 'none':
      return { glyph: service.glyph, label: service.text || 'not running' };
  }
}

/** Only the agent is taken at its word. Anything else is quoted, the way a claim is. */
function named(
  activity: { readonly who: string; readonly source: ReportSource },
  agent: string,
  other: string,
): string {
  return `${activity.who} ${activity.source === 'agent' ? agent : other}`;
}

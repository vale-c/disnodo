import {
  environmentNeeds,
  needKinds,
  exitedCleanly,
  exitText,
  sessionActivity,
  sessionNeeds,
  sortNeeds,
  type Activity,
  type Need,
  type NeedLevel,
} from '@shared/attention';
import type { ReportSource, TerminalSessionInfo } from '@shared/terminal';
import type { EnvironmentState, WorkspaceInfo } from '@shared/workspace';
import { activityText, needGlyphs } from '../terminal/session-state';
import type { GlyphState } from '../ui/Glyph';

export interface ServiceState {
  readonly glyph: GlyphState;
  readonly text: string;
}

/** The one phase-to-glyph-and-words mapping, shared by sidebar and run pane. */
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

export type WorkspaceRow =
  | { readonly kind: 'archived' }
  | { readonly kind: 'unavailable'; readonly text: 'missing' | 'interrupted' | '' }
  | {
      readonly kind: 'usable';
      readonly lead: { readonly glyph: GlyphState; readonly label: string };
      readonly needs: readonly Need[];
      readonly activity: { readonly text: string; readonly source: 'observed' | 'reported' };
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

  const fromEnvironment = environmentNeeds(workspace.id, workspace.environment);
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

/** A row's needs with those put off after the others, each group in the order it had. */
export function deferredLast(needs: readonly Need[], deferred: ReadonlySet<string>): Need[] {
  return [
    ...needs.filter((need) => !deferred.has(need.key)),
    ...needs.filter((need) => deferred.has(need.key)),
  ];
}

export interface TopNeed {
  /** What the row's second line is led by. A deferred need reads as `later`, whatever it was. */
  readonly level: NeedLevel | 'later';
  readonly word: string;
  readonly fact: string;
  readonly source: 'observed' | 'reported';
}

/** The word and fact a row prints for its first need. A deferred one keeps its own words in the fact. */
export function topNeed(need: Need, deferred: boolean): TopNeed {
  const { level, source, word } = needKinds[need.kind];
  return deferred
    ? { level: 'later', word: 'later', fact: `${word} · ${need.fact}`, source }
    : { level, word, fact: need.fact, source };
}

export interface NeedMarks {
  readonly glyphs: readonly GlyphState[];
  /** The marks' accessible name: each need's word, `later` after one that is put off. */
  readonly label: string;
}

/** The marks on a row's first line: one glyph per need, the first `max` of them. */
export function needMarks(
  needs: readonly Need[],
  deferred: ReadonlySet<string>,
  max: number,
): NeedMarks {
  const marked = needs.slice(0, max);
  const words = marked
    .map((need) => `${needKinds[need.kind].word}${deferred.has(need.key) ? ' later' : ''}`)
    .join(', ');
  const more = needs.length - marked.length;
  return {
    glyphs: marked.map((need) =>
      deferred.has(need.key) ? 'later' : needGlyphs[needKinds[need.kind].level],
    ),
    label: more > 0 ? `${words} and ${more} more` : words,
  };
}

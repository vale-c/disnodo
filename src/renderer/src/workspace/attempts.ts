import { agentProviders } from '@shared/agents';
import type { WorkspaceInfo } from '@shared/workspace';

/** Attempts are named "Fix login · Codex" or "Fix login · Claude Code 2"; the name is the whole record. */
const separator = ' · ';

export const attemptLimit = 4;

export function attemptNames(task: string, agents: readonly string[]): string[] {
  if (agents.length < 2) return agents.map(() => task);
  const seen = new Map<string, number>();
  return agents.map((agent) => {
    const count = (seen.get(agent) ?? 0) + 1;
    seen.set(agent, count);
    return `${task}${separator}${agent}${count > 1 ? ` ${count}` : ''}`;
  });
}

const agentNames = new Set<string>(agentProviders.map((provider) => provider.name));

/** Splits an attempt's name into its task and the rest (" · Codex 2"), which the list never cuts. */
export function splitAttempt(name: string): { task: string; agent: string } | undefined {
  const at = name.lastIndexOf(separator);
  if (at <= 0) return undefined;
  const agent = name.slice(at + separator.length).replace(/ [2-9]$/, '');
  return agentNames.has(agent) ? { task: name.slice(0, at), agent: name.slice(at) } : undefined;
}

const taskOf = (name: string) => splitAttempt(name)?.task;

export function siblingAttempts(
  workspace: WorkspaceInfo,
  listed: readonly WorkspaceInfo[],
): WorkspaceInfo[] {
  const task = taskOf(workspace.name);
  if (task === undefined) return [];
  return listed.filter(
    (other) =>
      other.id !== workspace.id &&
      other.projectId === workspace.projectId &&
      !other.archived &&
      taskOf(other.name) === task,
  );
}

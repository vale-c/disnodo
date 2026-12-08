import { agentProviders } from '@shared/agents';
import type { WorkspaceInfo } from '@shared/workspace';

/**
 * Attempts are workspaces started from one prompt by several agents. Their names are the
 * whole record: the task, then the agent, as in "Fix login · Codex" or "Fix login · Claude
 * Code 2". Renaming one takes it out of the group.
 */
const separator = ' · ';

/** Most agents a task starts at once. */
export const attemptLimit = 4;

/** The workspace names for a task started by these agents, in order. One agent takes the task's name. */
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

/**
 * An attempt's name as its task and the rest, " · Codex 2", or undefined when the name is not
 * an attempt's. The rest is what tells attempts apart, so the list never cuts it.
 */
export function splitAttempt(name: string): { task: string; agent: string } | undefined {
  const at = name.lastIndexOf(separator);
  if (at <= 0) return undefined;
  const agent = name.slice(at + separator.length).replace(/ [2-9]$/, '');
  return agentNames.has(agent) ? { task: name.slice(0, at), agent: name.slice(at) } : undefined;
}

const taskOf = (name: string) => splitAttempt(name)?.task;

/** The other attempts at the same task among `listed`, its project's workspaces that are not archived. */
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

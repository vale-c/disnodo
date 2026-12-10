import { agentProviders } from '@shared/agents';
import { workspaceNameLimit } from '@shared/workspace';

const agentNames = new Set<string>(agentProviders.map((provider) => provider.name));
const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** The agent's title as a name, or undefined while it is still its own name, the folder or the cut prompt. */
export function titleForTask(
  title: string,
  { prompt, folder }: { readonly prompt: string; readonly folder: string },
): string | undefined {
  const text = title.trim();
  if (text.length < 3 || agentNames.has(text)) return undefined;
  const cut = text.replace(/(\.\.\.|…)$/u, '').trim();
  if (cut === text ? text === folder : folder.startsWith(cut)) return undefined;
  if (squash(prompt).startsWith(squash(cut))) return undefined;
  return text.slice(0, workspaceNameLimit);
}

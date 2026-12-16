import { agentProviders } from '@shared/agents';
import { workspaceNameLimit } from '@shared/workspace';

const agentNames = new Set<string>(agentProviders.map((provider) => provider.name));
const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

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

export function taskName(prompt: string): string {
  const line = (prompt.split('\n').find((each) => each.trim() !== '') ?? '').trim();
  const words = line.replace(/\s+/g, ' ').split(' ');
  let name = '';
  for (const word of words) {
    if (name && (name + ' ' + word).length > 40) break;
    name = name ? `${name} ${word}` : word;
  }
  return name.slice(0, 40).replace(/[\s.,:;!?-]+$/, '');
}

export const attachmentTaskName = (file: string | undefined) =>
  file === undefined ? '' : taskName(file) || 'Review attachments';

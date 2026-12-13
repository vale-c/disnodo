import { useState } from 'react';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { useStored } from '../useStored';
import { slotOrder } from './slots';

export interface TaskPrefill {
  readonly id: string;
  readonly prompt: string;
}

export type Selection =
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'new'; readonly projectId: ProjectId | null; readonly prefill?: TaskPrefill };

export function resolveSelection(
  chosen: Selection | undefined,
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): Selection {
  if (chosen?.kind === 'workspace' && workspaces.some((item) => item.id === chosen.id)) {
    return chosen;
  }
  if (
    chosen?.kind === 'new' &&
    (chosen.projectId === null || projects.some((item) => item.id === chosen.projectId))
  ) {
    return chosen;
  }
  const [first] = slotOrder(projects, workspaces);
  if (first) return { kind: 'workspace', id: first.id };
  return { kind: 'new', projectId: projects[0]?.id ?? null };
}

export function useSelection() {
  const [stored, store] = useStored<Selection | undefined>(
    localStorage,
    'disnodo:workspace',
    undefined,
  );
  const [prefilled, setPrefilled] = useState<Selection>();
  return [
    prefilled ?? stored,
    (next: Selection) => {
      const temporary = next.kind === 'new' && next.prefill;
      setPrefilled(temporary ? next : undefined);
      if (!temporary) store(next);
    },
  ] as const;
}

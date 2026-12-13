import type { ProjectInfo, Removal, WorkspaceInfo } from '@shared/workspace';
import { DeleteWorkspace } from './DeleteWorkspace';
import { MoveToProject } from './MoveToProject';

export type TaskDialog =
  | { kind: 'delete'; workspace: WorkspaceInfo; removal: Removal }
  | { kind: 'move'; workspace: WorkspaceInfo };

export function TaskDialogs({
  target,
  projects,
  onClose,
  onDone,
}: {
  readonly target: TaskDialog | null;
  readonly projects: readonly ProjectInfo[];
  readonly onClose: () => void;
  readonly onDone: (notice: { tone: 'done' | 'failure'; text: string; lasting?: true }) => void;
}) {
  if (target?.kind === 'move') {
    const { workspace } = target;
    return (
      <MoveToProject
        workspace={workspace}
        projects={projects}
        onClose={onClose}
        onMoved={() => {
          onDone({
            tone: 'done',
            text: `Moved ${workspace.name}. The original folder is at ${workspace.displayPath}.`,
            lasting: true,
          });
        }}
      />
    );
  }
  return (
    <DeleteWorkspace
      target={target}
      onClose={onClose}
      onDelete={async (workspace, discard) => {
        const result = await window.disnodo.workspaces.delete(workspace.id, discard);
        onDone(
          result.ok
            ? { tone: 'done', text: `Deleted ${workspace.name}. Its branch stays.` }
            : { tone: 'failure', text: result.error },
        );
      }}
    />
  );
}

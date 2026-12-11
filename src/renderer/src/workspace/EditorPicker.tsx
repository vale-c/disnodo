import { editorNames, type EditorId } from '@shared/editor';
import type { WorkspaceId } from '@shared/workspace';
import { CommandPalette, type PaletteWords } from '../shell/CommandPalette';

export interface EditorPick {
  readonly workspaceId: WorkspaceId;
  readonly returnFocus: Element | null;
  readonly options: readonly EditorId[];
}

const words: PaletteWords = {
  label: 'Open in editor',
  placeholder: 'Find an editor',
  list: 'Editors',
  empty: 'No matching editors',
};

export function EditorPicker({
  pick,
  onChoose,
  onClose,
}: {
  readonly pick: EditorPick | undefined;
  readonly onChoose: (id: WorkspaceId, editor: EditorId) => void;
  readonly onClose: () => void;
}) {
  const commands = pick?.options.map((id) => ({
    id,
    title: editorNames[id],
    run: () => {
      onClose();
      onChoose(pick.workspaceId, id);
    },
  }));
  return (
    <CommandPalette
      open={Boolean(pick)}
      commands={commands ?? []}
      words={words}
      onClose={onClose}
    />
  );
}

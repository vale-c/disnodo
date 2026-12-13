import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from 'react';
import { File, Image, Paperclip, X } from 'lucide-react';
import { attachmentLimit, type Attachment, type AttachmentId } from '@shared/attachments';
import type { CommandResult } from '@shared/ipc';
import type { ProjectId } from '@shared/workspace';
import { IconButton } from '../ui/IconButton';
import styles from './DraftAttachments.module.css';

interface DraftFiles {
  readonly items: readonly Attachment[];
  readonly busy: boolean;
}

const emptyDraft: DraftFiles = { items: [], busy: false };
const drafts = new Map<string | null, DraftFiles>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDraftAttachments(project: ProjectId | null, draftId?: string) {
  const projectId = draftId === undefined ? project : null;
  const draftKey = draftId ?? projectId;
  const snapshot = () => drafts.get(draftKey) ?? emptyDraft;
  const draft = useSyncExternalStore(subscribe, snapshot);
  const api = window.disnodo.attachments;
  const target = { kind: 'draft', projectId, draftId } as const;

  const update = (draft: DraftFiles) => {
    if (draft.items.length || draft.busy) drafts.set(draftKey, draft);
    else drafts.delete(draftKey);
    for (const listener of listeners) listener();
  };

  const discardUnused = () => {
    const current = snapshot();
    if (draftId === undefined || current.busy || !current.items.length) return;
    update(emptyDraft);
    void api.discard(
      target,
      current.items.map(({ id }) => id),
    );
  };
  const dispose = useEffectEvent(discardUnused);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      dispose();
    };
  }, []);

  const add = async (choose: () => Promise<CommandResult<Attachment[]>>) => {
    const current = snapshot();
    if (current.busy) return;
    update({ ...current, busy: true });
    try {
      const result = await choose();
      if (!result.ok) return result.error;
      update({ items: [...current.items, ...result.value], busy: false });
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      if (snapshot().busy) update(current);
      if (!mounted.current) discardUnused();
    }
    return undefined;
  };

  return {
    ...draft,
    draftId,
    check: (ids: AttachmentId[]) => api.check(projectId, ids, draftId),
    pick: () => add(() => api.pick(projectId, draftId)),
    transfer: () => add(() => window.disnodo.attachTransfer(target)),
    remove: async (id: AttachmentId) => {
      const current = snapshot();
      if (current.busy) return;
      update({ items: current.items.filter((item) => item.id !== id), busy: false });
      await api.discard(target, [id]);
    },
    claim: () => {
      const current = snapshot();
      if (current.busy) return undefined;
      const ids = current.items.map(({ id }) => id);
      if (ids.length > 0) update({ ...current, busy: true });
      return ids;
    },
    finish: (sent: boolean) => {
      update(sent ? emptyDraft : { ...snapshot(), busy: false });
      if (!mounted.current) discardUnused();
    },
  };
}

export function AttachmentButton({
  draft,
  disabled,
  onPick,
}: {
  readonly draft: DraftFiles;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  return (
    <IconButton
      label="Attach files"
      disabled={disabled || draft.busy || draft.items.length >= attachmentLimit}
      onClick={onPick}
    >
      <Paperclip aria-hidden />
    </IconButton>
  );
}

export function AttachmentList({
  draft,
  onRemove,
}: {
  readonly draft: DraftFiles;
  readonly onRemove: (id: AttachmentId) => void;
}) {
  if (draft.items.length === 0) return null;
  return (
    <ul className={styles.attachments} aria-label="Attachments">
      {draft.items.map(({ id, kind, name, thumbnail }) => (
        <li key={id} className={styles.attachment}>
          {thumbnail ? (
            <img className={styles.thumbnail} src={thumbnail} alt="" />
          ) : kind === 'image' ? (
            <Image className={styles.icon} aria-hidden />
          ) : (
            <File className={styles.icon} aria-hidden />
          )}
          <span title={name}>{name}</span>
          <IconButton
            label={`Remove ${name}`}
            disabled={draft.busy}
            onClick={() => {
              onRemove(id);
            }}
          >
            <X aria-hidden />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

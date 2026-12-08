import { Clock, Pencil, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { FollowUpGate } from '@shared/follow-up';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import styles from './FollowUpBar.module.css';

/** A message waiting for the agent to be ready for its next prompt. */
export interface FollowUp {
  readonly id: string;
  readonly text: string;
}

interface FollowUpBarProps {
  /** The agent's name, as the field and the line say it. */
  readonly agent: string;
  readonly queue: readonly FollowUp[];
  /** Whether the agent takes a prompt now, or why what is queued waits. */
  readonly gate: FollowUpGate;
  /** Whether the field shows: while composing, or always when nothing is queued. */
  readonly composing: boolean;
  readonly draft: string;
  /** What Disnodo sent to this workspace's agents, oldest first: Up recalls it. */
  readonly history: readonly string[];
  /** The developer just asked for the field: it takes the keyboard, then says so. */
  readonly wantsFocus: boolean;
  readonly onFocused: () => void;
  /** The item being edited, held from sending meanwhile. */
  readonly editing: string | undefined;
  readonly onDraft: (text: string) => void;
  readonly onQueue: (text: string) => void;
  readonly onEdit: (id: string | undefined) => void;
  readonly onReplace: (id: string, text: string) => void;
  readonly onRemove: (id: string) => void;
  /** Esc in an empty field: the keyboard goes back to the terminal. */
  readonly onClose: () => void;
}

/**
 * Under an agent's terminal: messages for the agent's next prompts, sent one at a time when it
 * says it is ready, and a field to write the next one. The terminal stays the agent's own.
 */
export function FollowUpBar({
  agent,
  queue,
  gate,
  composing,
  draft,
  history,
  wantsFocus,
  onFocused,
  editing,
  onDraft,
  onQueue,
  onEdit,
  onReplace,
  onRemove,
  onClose,
}: FollowUpBarProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** Where Up and Down are in the history, and the draft they set aside. */
  const [recall, setRecall] = useState<{ index: number; stash: string }>();

  useEffect(() => {
    if (!wantsFocus || !field.current) return;
    field.current.focus();
    onFocused();
  }, [wantsFocus, onFocused]);

  const submit = () => {
    if (!draft.trim()) return;
    onQueue(draft);
    setRecall(undefined);
  };

  const recallKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const box = event.currentTarget;
    const before = box.value.slice(0, box.selectionStart);
    const after = box.value.slice(box.selectionEnd);
    if (event.key === 'ArrowUp' && !before.includes('\n') && history.length > 0) {
      const index = recall ? Math.max(0, recall.index - 1) : history.length - 1;
      event.preventDefault();
      setRecall({ index, stash: recall?.stash ?? draft });
      onDraft(history[index] ?? '');
      return;
    }
    if (event.key === 'ArrowDown' && !after.includes('\n') && recall) {
      event.preventDefault();
      const index = recall.index + 1;
      if (index >= history.length) {
        setRecall(undefined);
        onDraft(recall.stash);
        return;
      }
      setRecall({ ...recall, index });
      onDraft(history[index] ?? '');
    }
  };

  const sendsNow = gate.kind === 'ready' && queue.length === 0;

  return (
    <div className={styles.bar} aria-label={`Follow-ups for ${agent}`} role="region">
      {queue.length > 0 && (
        <>
          <ol className={styles.queue} aria-label="Queued follow-ups">
            {queue.map((item, index) =>
              item.id === editing ? (
                <li key={item.id} className={styles.item} data-editing>
                  <EditItem
                    text={item.text}
                    onSave={(text) => {
                      if (text.trim()) onReplace(item.id, text);
                      else onRemove(item.id);
                      onEdit(undefined);
                    }}
                    onCancel={() => {
                      onEdit(undefined);
                    }}
                  />
                </li>
              ) : (
                <li key={item.id} className={styles.item}>
                  <span className={styles.order}>{index + 1}</span>
                  <span className={styles.text} title={item.text}>
                    {item.text}
                  </span>
                  <IconButton
                    label="Edit follow-up"
                    onClick={() => {
                      onEdit(item.id);
                    }}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label="Remove follow-up"
                    onClick={() => {
                      onRemove(item.id);
                    }}
                  >
                    <X />
                  </IconButton>
                </li>
              ),
            )}
          </ol>
          <p className={styles.status} role="status">
            <Clock className={styles.icon} aria-hidden />
            {editing !== undefined && queue[0]?.id === editing
              ? 'Held while you edit it.'
              : gate.kind === 'held'
                ? gate.reason
                : `Sending to ${agent}…`}
          </p>
        </>
      )}
      {composing && (
        <div className={styles.composer}>
          <textarea
            ref={field}
            className={styles.field}
            aria-label={`Follow-up for ${agent}`}
            placeholder={
              sendsNow ? `Message ${agent}` : `Queue a message for ${agent}’s next prompt`
            }
            rows={1}
            maxLength={32_000}
            value={draft}
            onChange={(event) => {
              setRecall(undefined);
              onDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
                return;
              }
              if (!event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
                recallKey(event);
              }
            }}
          />
          <div className={styles.footer}>
            <span className={styles.keys}>
              {history.length > 0 && (
                <>
                  <Kbd>↑</Kbd> earlier messages
                </>
              )}
              <Kbd>Shift+Enter</Kbd> new line <Kbd>Esc</Kbd> back to the terminal
            </span>
            <span className={styles.spacer} />
            <Button variant="primary" shortcut="↵" disabled={!draft.trim()} onClick={submit}>
              {sendsNow ? 'Send' : 'Queue'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function EditItem({
  text,
  onSave,
  onCancel,
}: {
  readonly text: string;
  readonly onSave: (text: string) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(text);
  /** Ended by a key: the blur that follows changes nothing more. */
  const ended = useRef(false);
  const end = (action: () => void) => {
    if (ended.current) return;
    ended.current = true;
    action();
  };
  return (
    <textarea
      className={styles.field}
      aria-label="Edit follow-up"
      // The developer asked to edit it, so the keyboard goes there.
      autoFocus
      rows={1}
      maxLength={32_000}
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onBlur={() => {
        end(() => {
          onSave(value);
        });
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          end(onCancel);
        } else if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          end(() => {
            onSave(value);
          });
        }
      }}
    />
  );
}

import { SquareMousePointer, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { InspectState } from '@shared/inspect';
import type { Viewport } from '@shared/preview';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import styles from './InspectBar.module.css';

interface InspectBarProps {
  readonly state: Exclude<InspectState, { kind: 'off' }>;
  readonly viewport: Viewport;
  /** Gives the message to the workspace's agent; false when no agent can take it. */
  readonly onSend: (text: string) => Promise<boolean>;
}

/**
 * Below the page while inspecting: what to do while picking, then the picked element and a field
 * for what should change. Enter sends it to the agent; Esc lets it go.
 */
export function InspectBar({ state, viewport, onSend }: InspectBarProps) {
  const api = window.disnodo.preview;
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picked = state.kind === 'picked' ? state.element : undefined;

  useEffect(() => {
    if (picked) field.current?.focus();
  }, [picked]);

  const cancel = () => void api.inspect(false);
  const send = async () => {
    if (!note.trim() || sending) return;
    setSending(true);
    setError(undefined);
    const result = await api.inspectPrompt({ note, viewport });
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // Without an agent the notice says so, and the note stays for when one runs.
    if (await onSend(result.value)) void api.inspect(false);
  };

  if (!picked) {
    return (
      <div
        className={styles.bar}
        data-state="picking"
        role="status"
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel();
        }}
      >
        <SquareMousePointer className={styles.icon} aria-hidden />
        <span className={styles.hint}>Click an element in the page</span>
        <span className={styles.spacer} />
        {note.trim() && <span className={styles.kept}>Your note is kept</span>}
        <span className={styles.keys}>
          <Kbd>Esc</Kbd> to stop
        </span>
        <IconButton label="Stop inspecting" onClick={cancel}>
          <X />
        </IconButton>
      </div>
    );
  }

  return (
    <div
      className={styles.bar}
      data-state="picked"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        }
      }}
    >
      {picked.thumbnail && (
        <img className={styles.thumbnail} src={picked.thumbnail} alt={`${picked.label} as shown`} />
      )}
      <div className={styles.composer}>
        <div className={styles.element}>
          <button
            type="button"
            className={styles.chip}
            title={`${picked.selector}\nPick another element`}
            aria-label={`${picked.label}, ${picked.width} by ${picked.height}. Pick another element`}
            onClick={() => void api.inspect(true)}
          >
            <span className={styles.label}>{picked.label}</span>
            <span className={styles.size}>
              {picked.width}×{picked.height}
            </span>
          </button>
          <span className={styles.spacer} />
          <IconButton label="Stop inspecting" shortcut="Esc" onClick={cancel}>
            <X />
          </IconButton>
        </div>
        <textarea
          ref={field}
          className={styles.field}
          aria-label="What should change?"
          placeholder="What should change?"
          rows={2}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }}
        />
        <div className={styles.footer}>
          {error ? (
            <span className={styles.error} role="alert">
              {error}
            </span>
          ) : (
            <span className={styles.keys}>
              <Kbd>Shift+Enter</Kbd> new line
            </span>
          )}
          <span className={styles.spacer} />
          <Button
            variant="primary"
            shortcut="↵"
            disabled={!note.trim() || sending}
            onClick={() => void send()}
          >
            Send to agent
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Why inspecting could not start, such as the page's developer tools being open. */
export function InspectProblem({
  message,
  onDismiss,
}: {
  readonly message: string;
  readonly onDismiss: () => void;
}) {
  return (
    <div className={styles.bar} data-state="problem" role="alert">
      <SquareMousePointer className={styles.icon} aria-hidden />
      <span className={styles.hint}>{message}</span>
      <span className={styles.spacer} />
      <IconButton label="Dismiss" onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  );
}

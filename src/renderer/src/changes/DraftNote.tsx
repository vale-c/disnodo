import { useState } from 'react';
import { Button } from '../ui/Button';
import styles from './ChangesView.module.css';

export function DraftNote({
  draft,
  sendLabel,
  onCancel,
  onSave,
}: {
  draft: { readonly start: number; readonly end: number };
  sendLabel: string;
  onCancel: () => void;
  onSave: (text: string, andSend: boolean) => void;
}) {
  const [text, setText] = useState('');
  const lines =
    draft.start === draft.end ? `line ${draft.start}` : `lines ${draft.start}–${draft.end}`;
  const save = (andSend: boolean) => {
    if (text.trim()) onSave(text.trim(), andSend);
  };
  return (
    <div className={styles.commentBox} data-kind="draft">
      <textarea
        className={styles.noteInput}
        aria-label={`Comment on ${lines}`}
        placeholder={`Comment on ${lines} for the agent`}
        value={text}
        autoFocus
        rows={2}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save(event.shiftKey);
          }
        }}
      />
      <div className={styles.noteActions}>
        <Button variant="quiet" shortcut="Esc" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          truncate
          title={sendLabel}
          disabled={!text.trim()}
          onClick={() => {
            save(true);
          }}
        >
          {sendLabel}
        </Button>
        <Button
          variant="primary"
          shortcut="Ctrl+Enter"
          disabled={!text.trim()}
          onClick={() => {
            save(false);
          }}
        >
          Add comment
        </Button>
      </div>
    </div>
  );
}

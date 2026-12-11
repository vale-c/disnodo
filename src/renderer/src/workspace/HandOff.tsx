import { Dialog } from '@base-ui/react/dialog';
import { useEffect, useState } from 'react';
import { agentName, type AgentId, type AgentInfo } from '@shared/agents';
import { handoffLimit } from '@shared/handoff';
import type { CommandResult } from '@shared/ipc';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import styles from './HandOff.module.css';

interface HandOffProps {
  readonly source: TerminalSessionId;
  readonly from: AgentId;
  readonly targets: readonly AgentInfo[];
  readonly onStart: (agent: AgentId, note: string) => Promise<CommandResult<TerminalSessionInfo>>;
  readonly onClose: () => void;
}

export function HandOff({ source, from, targets, onStart, onClose }: HandOffProps) {
  const [picked, setPicked] = useState<AgentId>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState(false);
  const target = targets.find((option) => option.id === picked) ?? targets[0];

  useEffect(() => {
    let active = true;
    void window.disnodo.terminal.handoffNote(source).then(
      (result) => {
        if (!active) return;
        if (result.ok) setNote(result.value);
        else setError(result.error);
      },
      () => {
        if (active) setError('The conversation could not be read.');
      },
    );
    return () => {
      active = false;
    };
  }, [source]);

  const start = async () => {
    if (starting || !target || !note?.trim()) return;
    setStarting(true);
    setError(undefined);
    try {
      const result = await onStart(target.id, note.trim());
      if (!result.ok) setError(result.error);
    } catch {
      setError('The new session could not be started.');
    } finally {
      setStarting(false);
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (starting) details.cancel();
        else onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} finalFocus={false}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            <Dialog.Title className={styles.title}>Hand off from {agentName(from)}</Dialog.Title>
            <Dialog.Description className={styles.detail}>
              Review what goes to the new agent as its first prompt. Both sessions stay in this
              task.
            </Dialog.Description>
            {target && (
              <Select
                label="Receiving agent"
                value={target.id}
                options={targets.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={setPicked}
                disabled={starting}
              />
            )}
            {note === undefined ? (
              !error && (
                <p role="status" className={styles.detail}>
                  Reading saved messages…
                </p>
              )
            ) : (
              <textarea
                className={styles.note}
                aria-label="Handoff note"
                rows={11}
                maxLength={handoffLimit}
                value={note}
                readOnly={starting}
                onChange={(event) => {
                  setNote(event.target.value);
                }}
              />
            )}
            {error && (
              <p className={styles.detail} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <Dialog.Close render={<Button variant="quiet" shortcut="Esc" disabled={starting} />}>
                Cancel
              </Dialog.Close>
              <Button
                type="submit"
                variant="primary"
                disabled={starting || !target || !note?.trim()}
              >
                {starting ? 'Starting…' : `Start ${target?.name ?? 'agent'}`}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

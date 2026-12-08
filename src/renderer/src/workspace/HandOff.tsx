import { Dialog } from '@base-ui/react/dialog';
import { useEffect, useRef, useState } from 'react';
import type { AgentId, AgentInfo } from '@shared/agents';
import { currentBranch, type PullRequestInfo, type WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import { handoffNote } from './handoff';
import styles from './HandOff.module.css';

/** The words every surface offers a handoff in. */
export const handOffTitle = 'Hand off to…';

interface HandOffProps {
  /** The workspace the session works in, and the name of the agent the work comes from. */
  readonly workspace: WorkspaceInfo;
  readonly from: { readonly id: AgentId | undefined; readonly name: string };
  /** The agents found, which can take the work: another provider or the same one. */
  readonly agents: readonly AgentInfo[];
  readonly pr: PullRequestInfo | undefined;
  readonly onSend: (agent: AgentId, note: string) => void;
  readonly onClose: () => void;
}

/**
 * Starts another agent in the same workspace on a note the developer reads and edits first. The
 * note holds what Disnodo observed of the workspace and empty sections for the developer; nothing
 * is read from the session, and the session itself is left as it is.
 */
export function HandOff({ workspace, from, agents, pr, onSend, onClose }: HandOffProps) {
  /** Another provider first: a handoff most often moves the work to one. */
  const [agent, setAgent] = useState<AgentId | undefined>(
    () => (agents.find((option) => option.id !== from.id) ?? agents[0])?.id,
  );
  /** Undefined while the workspace is read; the field opens once there is a note to edit. */
  const [note, setNote] = useState<string>();
  const chosen = useRef<HTMLInputElement>(null);
  const receiving = agents.find((option) => option.id === agent);

  useEffect(() => {
    let current = true;
    const at = new Date();
    const { id } = workspace;
    void Promise.all([
      window.disnodo.workspaces.changes(id),
      window.disnodo.workspaces.commits(id),
    ]).then(([changes, commits]) => {
      if (!current) return;
      // A part Git could not read is left out; the developer can say it in the note.
      setNote(
        handoffNote(from.name, {
          branch: currentBranch(workspace),
          changes: changes.ok ? changes.value : null,
          commits: commits.ok ? commits.value : null,
          pr,
          at,
        }),
      );
    });
    return () => {
      current = false;
    };
    // Read once, when the composer opens: the note is the developer's from then on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = receiving !== undefined && note !== undefined && note.trim() !== '';
  const send = () => {
    if (ready) onSend(receiving.id, note);
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} initialFocus={chosen} finalFocus={false}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
            onKeyDown={(event) => {
              // Enter sends from the agents and the note alike; Shift+Enter writes a new line.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              if (event.target instanceof HTMLButtonElement) return;
              event.preventDefault();
              send();
            }}
          >
            <Dialog.Title className={styles.title}>
              Hand off <span className={styles.from}>from {from.name}</span>
            </Dialog.Title>
            <div className={styles.agents} role="radiogroup" aria-label="Receiving agent">
              {agents.map((option) => (
                <label key={option.id} className={styles.agent}>
                  <input
                    ref={option.id === agent ? chosen : undefined}
                    type="radio"
                    name="agent"
                    value={option.id}
                    checked={option.id === agent}
                    onChange={() => {
                      setAgent(option.id);
                    }}
                  />
                  {option.name}
                  {option.id === from.id && <span className={styles.same}>new session</span>}
                </label>
              ))}
            </div>
            <textarea
              className={styles.note}
              aria-label="Handoff note"
              value={note ?? ''}
              placeholder={note === undefined ? 'Reading the workspace…' : undefined}
              disabled={note === undefined}
              rows={16}
              maxLength={32_000}
              spellCheck
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
            <p className={styles.fine}>
              Only this note goes to {receiving?.name ?? 'the agent'}, as its first prompt. No
              conversation, sign-in or permission goes with it, and the {from.name} session stays as
              it is.
            </p>
            <div className={styles.actions}>
              <Dialog.Close render={<Button variant="quiet" shortcut="Esc" />}>Cancel</Dialog.Close>
              <Button type="submit" variant="primary" shortcut="Enter" disabled={!ready}>
                Start {receiving?.name ?? 'agent'}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

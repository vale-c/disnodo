import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { SettingsChange } from '../../../preload/api';
import type { EditorChoice, EditorId } from '@shared/editor';
import type { Settings, Theme } from '@shared/settings';
import { agentNames, type AgentId, type AgentInfo } from '@shared/workspace';
import type { Look } from '../theme';
import { IconButton } from '../ui/IconButton';
import styles from './SettingsDialog.module.css';

interface SettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly settings: Settings;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
  readonly agents: readonly AgentInfo[];
  readonly editors: EditorChoice;
  readonly onChooseEditor: (editor: EditorId) => void;
  readonly look: Look;
  readonly onLook: (look: Look) => void;
}

const themeNames: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** The choices the user makes once: appearance, agents and the editor. */
export function SettingsDialog(props: SettingsDialogProps) {
  const { settings, agents, editors } = props;
  const defaultAgent = settings.agent ?? agents[0]?.id ?? null;
  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <header className={styles.header}>
            <Dialog.Title className={styles.title}>Settings</Dialog.Title>
            <Dialog.Close
              render={
                <IconButton label="Close settings">
                  <X />
                </IconButton>
              }
            />
          </header>
          <div className={styles.body}>
            <Section title="Appearance">
              <Row label="Theme">
                <Segmented
                  label="Theme"
                  options={(['system', 'light', 'dark'] as const).map((theme) => ({
                    value: theme,
                    label: themeNames[theme],
                  }))}
                  value={settings.theme}
                  onChange={(theme) => void props.onChange({ theme })}
                />
              </Row>
              <Row label="Sidebar" hint="Timetable is on trial.">
                <Segmented
                  label="Sidebar look"
                  options={[
                    { value: 'graphite', label: 'Graphite' },
                    { value: 'timetable', label: 'Timetable' },
                  ]}
                  value={props.look}
                  onChange={props.onLook}
                />
              </Row>
            </Section>
            <Section title="Agents">
              <Row
                label="Default agent"
                hint={
                  agents.length === 0
                    ? 'Claude Code and Codex appear when your login shell can find them.'
                    : 'New agent session starts it.'
                }
              >
                {agents.length > 0 && defaultAgent && (
                  <Segmented
                    label="Default agent"
                    options={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
                    value={defaultAgent}
                    onChange={(agent) => void props.onChange({ agent })}
                  />
                )}
              </Row>
              {(['claude', 'codex'] as const).map((id) => (
                <AgentArgs
                  key={id}
                  id={id}
                  value={settings.agentArgs[id]}
                  onSave={(text) => props.onChange({ agentArgs: { id, text } })}
                />
              ))}
            </Section>
            <Section title="Editor">
              <Row
                label="Open workspaces in"
                hint={
                  editors.found.length === 0
                    ? 'No editor found on your login shell’s PATH.'
                    : 'Used by Open in editor.'
                }
              >
                {editors.found.length > 0 && (
                  <select
                    className={styles.select}
                    aria-label="Editor"
                    value={editors.chosen ?? ''}
                    onChange={(event) => {
                      props.onChooseEditor(event.target.value as EditorId);
                    }}
                  >
                    {editors.chosen === null && <option value="">Ask each time</option>}
                    {editors.found.map((editor) => (
                      <option key={editor.id} value={editor.id}>
                        {editor.name}
                      </option>
                    ))}
                  </select>
                )}
              </Row>
            </Section>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <h3 className={styles.sectionTitle} data-voice="label">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <span className={styles.label}>{label}</span>
        {hint && <span className={styles.hint}>{hint}</span>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

function Segmented<Value extends string>(props: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div className={styles.segmented} role="radiogroup" aria-label={props.label}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={props.value === option.value}
          className={styles.segment}
          onClick={() => {
            props.onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Extra arguments, saved when the field loses focus or Enter is pressed. */
function AgentArgs(props: {
  id: AgentId;
  value: string;
  onSave: (text: string) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const text = draft ?? props.value;
  const save = async () => {
    if (draft === undefined || draft === props.value) return;
    const failure = await props.onSave(draft);
    setError(failure);
    if (!failure) setDraft(undefined);
  };
  return (
    <Row label={`${agentNames[props.id]} arguments`} hint={error ?? 'Added after the command.'}>
      <input
        className={styles.input}
        aria-label={`${agentNames[props.id]} arguments`}
        aria-invalid={error ? true : undefined}
        spellCheck={false}
        placeholder="--model opus"
        value={text}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(undefined);
        }}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void save();
        }}
      />
    </Row>
  );
}

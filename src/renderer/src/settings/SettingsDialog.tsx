import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { SettingsChange } from '../../../preload/api';
import type { EditorChoice, EditorId } from '@shared/editor';
import type { Settings, Theme } from '@shared/settings';
import { agentName, isAgentId, type AgentId, type AgentInfo } from '@shared/agents';
import {
  accentNames,
  monoFonts,
  monoSizeRange,
  themeFamilies,
  uiFonts,
  type AccentName,
  type Appearance,
} from '@shared/themes';
import { useColorScheme } from '../theme';
import { IconButton } from '../ui/IconButton';
import { ProviderTable } from './ProviderTable';
import styles from './SettingsDialog.module.css';

interface SettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly settings: Settings;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
  readonly agents: readonly AgentInfo[];
  readonly editors: EditorChoice;
  readonly onChooseEditor: (editor: EditorId) => void;
}

const themeNames: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** A development build's version already ends with its commit. */
const buildName = __DISNODO_BUILD__.version.endsWith(__DISNODO_BUILD__.commit)
  ? __DISNODO_BUILD__.version
  : `${__DISNODO_BUILD__.version} (${__DISNODO_BUILD__.commit})`;

/** The choices the user makes once: appearance, agents, notifications and the editor. */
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
              <AppearanceRows
                appearance={settings.appearance}
                onChange={(appearance) => void props.onChange({ appearance })}
              />
            </Section>
            <Section title="Agents">
              <Row
                label="Default agent"
                hint={
                  agents.length === 0
                    ? 'Agents appear when your login shell can find them.'
                    : 'New agent session starts it.'
                }
              >
                {agents.length > 3 && defaultAgent && (
                  <select
                    className={styles.select}
                    aria-label="Default agent"
                    value={defaultAgent}
                    onChange={(event) => {
                      const agent = event.target.value;
                      if (isAgentId(agent)) void props.onChange({ agent });
                    }}
                  >
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                  </select>
                )}
                {agents.length > 0 && agents.length <= 3 && defaultAgent && (
                  <Segmented
                    label="Default agent"
                    options={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
                    value={defaultAgent}
                    onChange={(agent) => void props.onChange({ agent })}
                  />
                )}
              </Row>
              {agents.length > 0 && defaultAgent && (
                <AgentArgs
                  agents={agents}
                  first={defaultAgent}
                  saved={settings.agentArgs}
                  onSave={(id, text) => props.onChange({ agentArgs: { id, text } })}
                />
              )}
              <ProviderTable />
            </Section>
            <Section title="Notifications">
              <Row label="When an agent waits" hint="Only while Disnodo is in the background.">
                <OnOff
                  label="Notify when an agent waits"
                  value={settings.notify.waits}
                  onChange={(waits) => void props.onChange({ notify: { waits } })}
                />
              </Row>
              <Row label="When an agent finishes" hint="A finished turn, an error or an exit.">
                <OnOff
                  label="Notify when an agent finishes"
                  value={settings.notify.finishes}
                  onChange={(finishes) => void props.onChange({ notify: { finishes } })}
                />
              </Row>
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
            <Section title="About">
              <Row label="Version" hint="Include it when you report a problem.">
                <span className={styles.version}>{buildName}</span>
              </Row>
            </Section>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Theme family, accent, density and fonts: each change paints the window at once. */
function AppearanceRows({
  appearance,
  onChange,
}: {
  appearance: Appearance;
  onChange: (change: Partial<Appearance>) => void;
}) {
  const scheme = useColorScheme();
  const palette = themeFamilies.find((family) => family.id === appearance.family)?.[scheme];
  return (
    <>
      <div className={styles.themes} role="radiogroup" aria-label="Colour theme">
        {themeFamilies.map((family) => {
          const colours = family[scheme];
          return (
            <button
              key={family.id}
              type="button"
              role="radio"
              aria-checked={appearance.family === family.id}
              className={styles.themeCard}
              style={{ background: colours.bg, color: colours.fg }}
              onClick={() => {
                onChange({ family: family.id });
              }}
            >
              <span className={styles.themeName}>{family.name}</span>
              <span className={styles.themeSwatches} aria-hidden>
                {[colours.accent, colours.red, colours.yellow, colours.green, colours.blue].map(
                  (colour) => (
                    <span key={colour} style={{ background: colour }} />
                  ),
                )}
              </span>
            </button>
          );
        })}
      </div>
      <Row label="Accent" hint="Controls, focus and the caret. Code keeps its colours.">
        <div className={styles.accents} role="radiogroup" aria-label="Accent">
          {accentNames.map((name: AccentName) => (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={appearance.accent === name}
              aria-label={name === 'theme' ? 'Theme accent' : name}
              title={name === 'theme' ? 'Theme accent' : name}
              className={styles.accent}
              style={{ background: palette?.[name === 'theme' ? 'accent' : name] }}
              onClick={() => {
                onChange({ accent: name });
              }}
            />
          ))}
        </div>
      </Row>
      <Row label="Density">
        <Segmented
          label="Density"
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'cozy', label: 'Cozy' },
          ]}
          value={appearance.density}
          onChange={(density) => {
            onChange({ density });
          }}
        />
      </Row>
      <Row label="Interface font">
        <FontField
          label="Interface font"
          value={appearance.uiFont}
          suggestions={uiFonts}
          onChange={(uiFont) => {
            onChange({ uiFont });
          }}
        />
      </Row>
      <Row label="Code font" hint="The terminal and diffs.">
        <div className={styles.fontPair}>
          <FontField
            label="Code font"
            value={appearance.monoFont}
            suggestions={monoFonts}
            onChange={(monoFont) => {
              onChange({ monoFont });
            }}
          />
          <input
            className={styles.size}
            type="number"
            aria-label="Code font size"
            min={monoSizeRange.min}
            max={monoSizeRange.max}
            value={appearance.monoSize}
            onChange={(event) => {
              const size = Number(event.target.value);
              if (size >= monoSizeRange.min && size <= monoSizeRange.max) {
                onChange({ monoSize: size });
              }
            }}
          />
        </div>
      </Row>
    </>
  );
}

/** A font family: one of the suggestions or any installed family, typed. */
function FontField(props: {
  label: string;
  value: string;
  suggestions: readonly string[];
  onChange: (font: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const listId = `${props.label.replaceAll(' ', '-')}-fonts`;
  const commit = () => {
    const font = draft?.trim();
    if (font && font !== props.value) props.onChange(font);
    setDraft(undefined);
  };
  return (
    <>
      <input
        className={styles.input}
        aria-label={props.label}
        list={listId}
        spellCheck={false}
        value={draft ?? props.value}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
      />
      <datalist id={listId}>
        {props.suggestions.map((font) => (
          <option key={font} value={font} />
        ))}
      </datalist>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <h3 className={styles.sectionTitle}>{title}</h3>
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

function OnOff(props: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Segmented
      label={props.label}
      options={[
        { value: 'on', label: 'On' },
        { value: 'off', label: 'Off' },
      ]}
      value={props.value ? 'on' : 'off'}
      onChange={(value) => {
        props.onChange(value === 'on');
      }}
    />
  );
}

/** Extra arguments, saved when the field loses focus or Enter is pressed. */
function AgentArgs(props: {
  agents: readonly AgentInfo[];
  first: AgentId;
  saved: Readonly<Partial<Record<AgentId, string>>>;
  onSave: (id: AgentId, text: string) => Promise<string | undefined>;
}) {
  const [id, setId] = useState(props.first);
  const [error, setError] = useState<string>();
  return (
    <Row label="Arguments" hint={error ?? 'Added after the command.'}>
      <div className={styles.fontPair}>
        <select
          className={`${styles.select} ${styles.argsAgent}`}
          aria-label="Arguments for"
          value={id}
          onChange={(event) => {
            const next = event.target.value;
            if (isAgentId(next)) setId(next);
            setError(undefined);
          }}
        >
          {props.agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
              {props.saved[agent.id] ? ' •' : ''}
            </option>
          ))}
        </select>
        {/* Keyed by agent, so an unsaved draft never carries over to another. */}
        <ArgsField
          key={id}
          id={id}
          value={props.saved[id] ?? ''}
          onSave={async (agent, text) => {
            const failure = await props.onSave(agent, text);
            setError(failure);
            return failure;
          }}
        />
      </div>
    </Row>
  );
}

function ArgsField(props: {
  id: AgentId;
  value: string;
  onSave: (id: AgentId, text: string) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const text = draft ?? props.value;
  const save = async () => {
    if (draft === undefined || draft === props.value) return;
    const failure = await props.onSave(props.id, draft);
    setInvalid(failure !== undefined);
    if (!failure) setDraft(undefined);
  };
  return (
    <input
      className={`${styles.input} ${styles.argsInput}`}
      aria-label={`${agentName(props.id)} arguments`}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      placeholder="None"
      value={text}
      onChange={(event) => {
        setDraft(event.target.value);
        setInvalid(false);
      }}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') void save();
      }}
    />
  );
}

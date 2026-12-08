import { Dialog } from '@base-ui/react/dialog';
import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SettingsChange } from '../../../preload/api';
import type { EditorChoice, EditorId } from '@shared/editor';
import type { Settings, Theme } from '@shared/settings';
import {
  agentName,
  agentProvider,
  defaultLaunch,
  type AgentId,
  type AgentInfo,
  type LaunchChoices,
} from '@shared/agents';
import {
  accentNames,
  monoFonts,
  monoSizeRange,
  themeFamilies,
  uiFonts,
  uiSizeRange,
  type AccentName,
  type Appearance,
} from '@shared/themes';
import { useColorScheme } from '../theme';
import { IconButton } from '../ui/IconButton';
import { Select } from '../ui/Select';
import { LaunchSelects } from '../workspace/LaunchChoices';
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
                  <Select
                    label="Default agent"
                    value={defaultAgent}
                    options={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
                    onChange={(agent) => void props.onChange({ agent })}
                  />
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
                <AgentSetup
                  agents={agents}
                  first={defaultAgent}
                  launch={settings.agentLaunch}
                  saved={settings.agentArgs}
                  onLaunch={(agentLaunch) => void props.onChange({ agentLaunch })}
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
                  <Select<EditorId | 'ask'>
                    label="Editor"
                    value={editors.chosen ?? 'ask'}
                    options={[
                      ...(editors.chosen === null
                        ? [{ value: 'ask' as const, label: 'Ask each time' }]
                        : []),
                      ...editors.found.map((editor) => ({ value: editor.id, label: editor.name })),
                    ]}
                    onChange={(editor) => {
                      if (editor !== 'ask') props.onChooseEditor(editor);
                    }}
                  />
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
        <div className={styles.fontPair}>
          <FontField
            label="Interface font"
            value={appearance.uiFont}
            fonts={uiFonts}
            onChange={(uiFont) => {
              onChange({ uiFont });
            }}
          />
          <SizeStepper
            label="Interface text size"
            value={appearance.uiSize}
            range={uiSizeRange}
            onChange={(uiSize) => {
              onChange({ uiSize });
            }}
          />
        </div>
      </Row>
      <Row label="Code font" hint="The terminal and diffs.">
        <div className={styles.fontPair}>
          <FontField
            label="Code font"
            value={appearance.monoFont}
            fonts={monoFonts}
            onChange={(monoFont) => {
              onChange({ monoFont });
            }}
          />
          <SizeStepper
            label="Code font size"
            value={appearance.monoSize}
            range={monoSizeRange}
            onChange={(monoSize) => {
              onChange({ monoSize });
            }}
          />
        </div>
      </Row>
    </>
  );
}

/** A size in pixels, a step at a time; arrow keys step it too. */
function SizeStepper(props: {
  label: string;
  value: number;
  range: { readonly min: number; readonly max: number };
  onChange: (size: number) => void;
}) {
  const { label, value, range, onChange } = props;
  const step = (by: number) => {
    const next = Math.min(range.max, Math.max(range.min, value + by));
    if (next !== value) onChange(next);
  };
  return (
    <div
      className={styles.stepper}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuetext={`${value} pixels`}
      onKeyDown={(event) => {
        const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
        if (by === undefined) return;
        event.preventDefault();
        step(by);
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Smaller ${label.toLowerCase()}`}
        disabled={value <= range.min}
        onClick={() => {
          step(-1);
        }}
      >
        <Minus aria-hidden />
      </button>
      <span className={styles.stepperValue}>{value}</span>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Larger ${label.toLowerCase()}`}
        disabled={value >= range.max}
        onClick={() => {
          step(1);
        }}
      >
        <Plus aria-hidden />
      </button>
    </div>
  );
}

const otherFont = ':other';

/**
 * A font family: one shipped with the app, each shown in its own face, or any installed family
 * named by hand after choosing Other.
 */
function FontField(props: {
  label: string;
  value: string;
  fonts: readonly { readonly name: string; readonly label: string; readonly family: string }[];
  onChange: (font: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // Focus after the closing list has handed focus back, or it takes the focus straight away.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => field.current?.focus(), 30);
    return () => {
      clearTimeout(timer);
    };
  }, [typing]);
  const shipped = props.fonts.some((font) => font.name === props.value);
  if (typing) {
    const commit = () => {
      const font = draft.trim();
      if (font && font !== props.value) props.onChange(font);
      setTyping(false);
    };
    return (
      <input
        ref={field}
        className={styles.input}
        aria-label={`${props.label}, an installed family`}
        placeholder="Installed family name"
        spellCheck={false}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            event.stopPropagation();
            setTyping(false);
          }
        }}
      />
    );
  }
  return (
    <Select
      label={props.label}
      value={props.value}
      options={[
        ...props.fonts.map((font) => ({ value: font.name, label: font.label, font: font.family })),
        ...(shipped ? [] : [{ value: props.value, label: props.value, font: `'${props.value}'` }]),
        { value: otherFont, label: 'Other installed font…' },
      ]}
      onChange={(font) => {
        if (font === otherFont) {
          setDraft(shipped ? '' : props.value);
          setTyping(true);
        } else props.onChange(font);
      }}
    />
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

/**
 * How one agent starts: its model, effort and access, and the raw arguments for anything else.
 * One agent is shown at a time, so the section stays short however many are installed.
 */
function AgentSetup(props: {
  agents: readonly AgentInfo[];
  first: AgentId;
  launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  saved: Readonly<Partial<Record<AgentId, string>>>;
  onLaunch: (change: NonNullable<SettingsChange['agentLaunch']>) => void;
  onSave: (id: AgentId, text: string) => Promise<string | undefined>;
}) {
  const [id, setId] = useState(props.first);
  const [error, setError] = useState<string>();
  const agent = props.agents.find((each) => each.id === id) ?? props.agents[0];
  if (!agent) return null;
  const choices = props.launch[agent.id] ?? defaultLaunch;
  const provider = agentProvider(agent.id);
  return (
    <>
      <Row label="Settings for" hint="Each agent keeps its own model, effort and access.">
        <Select
          label="Agent to configure"
          value={agent.id}
          options={props.agents.map((each) => ({ value: each.id, label: each.name }))}
          onChange={(next) => {
            setId(next);
            setError(undefined);
          }}
        />
      </Row>
      {(provider.model !== undefined || provider.effort !== undefined) && (
        <Row label="Model and effort" hint="Its own default until you pick one.">
          <div className={styles.launchPair}>
            <LaunchSelects
              agent={agent}
              choices={choices}
              variant="field"
              onChange={props.onLaunch}
            />
          </div>
        </Row>
      )}
      <Row
        label="Access"
        hint={
          provider.fullAccess
            ? choices.access === 'full'
              ? 'Edits and runs commands without asking.'
              : 'Asks as its own settings say.'
            : `${agent.name} has no full access switch; it asks as its own settings say.`
        }
      >
        {provider.fullAccess && (
          <Segmented
            label={`${agent.name} access`}
            options={[
              { value: 'full', label: 'Full access' },
              { value: 'ask', label: 'Ask first' },
            ]}
            value={choices.access}
            onChange={(access) => {
              props.onLaunch({ id: agent.id, access });
            }}
          />
        )}
      </Row>
      <Row label="Extra arguments" hint={error ?? 'Anything else, added after the command.'}>
        {/* Keyed by agent, so an unsaved draft never carries over to another. */}
        <ArgsField
          key={agent.id}
          id={agent.id}
          value={props.saved[agent.id] ?? ''}
          onSave={async (each, text) => {
            const failure = await props.onSave(each, text);
            setError(failure);
            return failure;
          }}
        />
      </Row>
    </>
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

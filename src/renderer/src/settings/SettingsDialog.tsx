import { Dialog } from '@base-ui/react/dialog';
import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SettingsChange } from '../../../preload/api';
import type { EditorChoice, EditorId } from '@shared/editor';
import type { Settings, Theme } from '@shared/settings';
import type { AgentId, AgentInfo } from '@shared/agents';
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
import { AgentList } from './AgentList';
import { Row, Segmented } from './controls';
import styles from './SettingsDialog.module.css';

interface SettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly settings: Settings;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
  readonly agents: readonly AgentInfo[];
  /** Installs a missing agent in a terminal; absent while no workspace can hold one. */
  readonly onInstall?: ((agent: AgentId) => void) | undefined;
  /** The installed agents may have changed: read them again. */
  readonly onAgentsChanged: () => void;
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
              <AgentList
                agents={agents}
                defaultAgent={defaultAgent}
                launch={settings.agentLaunch}
                saved={settings.agentArgs}
                onDefault={(agent) => void props.onChange({ agent })}
                onLaunch={(agentLaunch) => void props.onChange({ agentLaunch })}
                onSave={(id, text) => props.onChange({ agentArgs: { id, text } })}
                onInstall={props.onInstall}
                onAgentsChanged={props.onAgentsChanged}
              />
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
            <Section title="Sessions">
              <Row
                label="Keep running after quit"
                hint={
                  settings.persistentSessions.unavailable ??
                  'New terminals, agents and dev servers keep running when Disnodo quits or crashes, and come back when it opens. Experimental.'
                }
              >
                {settings.persistentSessions.unavailable === undefined && (
                  <OnOff
                    label="Keep sessions running after quit"
                    value={settings.persistentSessions.on}
                    onChange={(persistentSessions) => void props.onChange({ persistentSessions })}
                  />
                )}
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

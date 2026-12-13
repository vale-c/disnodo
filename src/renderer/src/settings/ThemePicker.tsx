import { Bot, Check, Download, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Appearance } from '@shared/appearance';
import type { SettingsChange } from '@shared/ipc';
import { resolveTheme } from '@shared/resolve-theme';
import { themeLibraryLimit, type InstalledTheme, type ThemeFile } from '@shared/theme-file';
import { themeFamilies, themeIdFor, themePalette, withAccent } from '@shared/themes';
import { useColorScheme } from '../theme';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { ThemePreview } from './ThemePreview';
import { ThemeSource } from './ThemeSource';
import styles from './ThemePicker.module.css';

function exportTheme(file: ThemeFile) {
  const blob = new Blob([JSON.stringify(file, null, 2) + '\n'], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${file.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'theme'}.json`;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function ThemePicker({
  appearance,
  onChange,
  onAskAgent,
}: {
  readonly appearance: Appearance;
  readonly onAskAgent?: (() => void) | undefined;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
}) {
  const scheme = useColorScheme();
  const active = themeIdFor(appearance, scheme);
  const library = appearance.themeLibrary;
  const [picked, setPicked] = useState<string>();
  const [source, setSource] = useState<'create' | 'import'>();
  const [draft, setDraft] = useState<ThemeFile>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const previewName = useRef<HTMLHeadingElement>(null);
  const selected = picked ?? active;
  const installed = library.find(({ id }) => id === selected);
  const file = draft ?? installed?.file;
  const mode = file?.type ?? scheme;
  const name = file?.name ?? themeFamilies.find(({ id }) => id === selected)?.name ?? 'Disnodo';
  const draftPalette = useMemo(
    () => draft && resolveTheme(draft, themeFamilies[0][draft.type], 'preview'),
    [draft],
  );
  const palette = withAccent(
    draftPalette ?? themePalette(selected, mode, library),
    appearance.accent,
  );
  const applied = !draft && themeIdFor(appearance, mode) === selected;
  const full = library.length >= themeLibraryLimit;

  const select = (id: string) => {
    setPicked(id);
    setDraft(undefined);
    setSource(undefined);
    setRemoving(false);
    setError('');
  };

  const persist = async (change: SettingsChange, done: () => void) => {
    setBusy(true);
    setError('');
    try {
      const problem = await onChange(change);
      if (problem) setError(problem);
      else done();
    } catch {
      setError('The theme settings could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const selection = (id: string) => (mode === 'light' ? { lightTheme: id } : { darkTheme: id });
  const switchMode = mode === scheme ? {} : { theme: mode };

  function apply() {
    void persist({ appearance: selection(selected), ...switchMode }, () => {
      setPicked(undefined);
    });
  }

  function add(file: ThemeFile, activate: boolean) {
    const duplicate = library.find((entry) => JSON.stringify(entry.file) === JSON.stringify(file));
    const theme: InstalledTheme = duplicate ?? { id: `custom-${crypto.randomUUID()}`, file };
    if (duplicate && !activate) {
      select(theme.id);
      return;
    }
    void persist(
      {
        appearance: {
          ...(!duplicate && { themeLibrary: [...library, theme] }),
          ...(activate && selection(theme.id)),
        },
        ...(activate && switchMode),
      },
      () => {
        select(theme.id);
      },
    );
  }

  function remove(theme: InstalledTheme) {
    void persist(
      { appearance: { themeLibrary: library.filter(({ id }) => id !== theme.id) } },
      () => {
        setPicked(undefined);
        setRemoving(false);
      },
    );
  }

  return (
    <div className={styles.picker}>
      <div className={styles.toolbar}>
        <h4>Colour theme</h4>
        <div className={styles.tools}>
          <Button
            disabled={busy || !onAskAgent}
            title={
              onAskAgent
                ? 'Open a new task with a theme request'
                : 'Install an agent to use this option'
            }
            onClick={onAskAgent}
          >
            <Bot /> Ask an agent
          </Button>
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => {
              setSource('import');
              setDraft(undefined);
              setRemoving(false);
            }}
          >
            <FileUp /> Import…
          </Button>
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => {
              setSource('create');
              setDraft(undefined);
              setRemoving(false);
            }}
          >
            <Plus /> Create…
          </Button>
        </div>
      </div>
      <div className={styles.shelf} aria-label="Theme library" role="group">
        {[
          ...themeFamilies.map((family) => ({ id: family.id, name: family.name, mode: scheme })),
          ...library.map(({ id, file }) => ({ id, name: file.name, mode: file.type })),
        ].map((item) => {
          const colours = themePalette(item.id, item.mode, library);
          const chosen = !draft && selected === item.id;
          const assigned = themeIdFor(appearance, item.mode) === item.id;
          return (
            <button
              type="button"
              className={styles.choice}
              key={item.id}
              aria-pressed={chosen}
              disabled={busy}
              title={item.name}
              onClick={() => {
                select(item.id);
              }}
            >
              <span
                className={styles.chip}
                aria-hidden
                style={{ background: colours.bg, color: colours.accent }}
              />
              <span className={styles.choiceName}>{item.name}</span>
              {assigned && (
                <Check className={styles.check} aria-label={`Applied in ${item.mode} mode`} />
              )}
            </button>
          );
        })}
      </div>
      {source && (
        <div hidden={Boolean(draft)}>
          <ThemeSource
            key={source}
            mode={source}
            scheme={scheme}
            onCancel={() => {
              setSource(undefined);
            }}
            onPreview={(file) => {
              setDraft(file);
              requestAnimationFrame(() => previewName.current?.focus());
            }}
          />
        </div>
      )}
      <div className={styles.detail}>
        <ThemePreview palette={palette} />
        <div className={styles.caption}>
          <div className={styles.identity}>
            <h4 ref={previewName} tabIndex={-1} title={name}>
              {name}
            </h4>
            <span>
              {mode === 'light' ? 'Light' : 'Dark'}
              {draft ? ' · Preview' : applied ? ' · Applied' : ''}
            </span>
          </div>
          <div className={styles.tools}>
            {draft ? (
              <>
                <IconButton
                  label="Edit theme JSON"
                  disabled={busy}
                  onClick={() => {
                    setDraft(undefined);
                  }}
                >
                  <Pencil />
                </IconButton>
                <Button
                  variant="quiet"
                  disabled={busy || full}
                  onClick={() => {
                    add(draft, false);
                  }}
                >
                  Add only
                </Button>
                <Button
                  disabled={busy || full}
                  onClick={() => {
                    add(draft, true);
                  }}
                >
                  Add &amp; apply
                </Button>
              </>
            ) : (
              <>
                {installed && (
                  <>
                    <IconButton
                      label="Export theme JSON"
                      disabled={busy}
                      onClick={() => {
                        exportTheme(installed.file);
                      }}
                    >
                      <Download />
                    </IconButton>
                    <IconButton
                      label="Remove theme"
                      disabled={busy}
                      onClick={() => {
                        setRemoving(!removing);
                      }}
                    >
                      <Trash2 />
                    </IconButton>
                  </>
                )}
                <Button disabled={busy || (applied && mode === scheme)} onClick={apply}>
                  {mode !== scheme ? `Use in ${mode} mode` : applied ? 'Applied' : 'Apply theme'}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      {draft && full && (
        <p className={styles.problem} role="status">
          Remove a theme to make room for a new one.
        </p>
      )}
      {removing && installed && (
        <div className={styles.removal} role="group" aria-label="Confirm theme removal">
          <span>Remove {installed.file.name} from this library?</span>
          <div className={styles.tools}>
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => {
                setRemoving(false);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                remove(installed);
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p className={styles.problem} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

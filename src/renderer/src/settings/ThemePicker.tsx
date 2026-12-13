import { Bot, Check, Copy, Download, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Appearance } from '@shared/appearance';
import type { SettingsChange } from '@shared/ipc';
import { resolveTheme } from '@shared/resolve-theme';
import { themeLibraryLimit, type InstalledTheme, type ThemeFile } from '@shared/theme-file';
import { themeFamilies, themeIdFor, themePalette, type Accent } from '@shared/themes';
import type { WorkspaceId } from '@shared/workspace';
import type { ThemeRefinement } from '../workspace/task-template';
import { previewTheme, useSavedScheme } from '../theme';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { AccentField } from './AccentField';
import { copyBuiltIn } from './theme-copy';
import { ThemeSource } from './ThemeSource';
import styles from './ThemePicker.module.css';

function exportTheme(file: ThemeFile) {
  const blob = new Blob([JSON.stringify(file, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${file.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'theme'}.json`;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

interface Editor {
  readonly mode: 'create' | 'import' | 'edit' | 'copy';
  readonly initial?: ThemeFile;
  readonly id?: string;
}

export function ThemePicker({
  appearance,
  workspaceId,
  onChange,
  onAskAgent,
}: {
  readonly appearance: Appearance;
  readonly workspaceId: WorkspaceId | null;
  readonly onAskAgent?: ((source?: ThemeRefinement) => void) | undefined;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
}) {
  const scheme = useSavedScheme();
  const active = themeIdFor(appearance, scheme);
  const library = appearance.themeLibrary;
  const [picked, setPicked] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  const [candidate, setCandidate] = useState<ThemeFile>();
  const [accentChoice, setAccent] = useState<Accent>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const caption = useRef<HTMLHeadingElement>(null);
  const open = useRef(false);

  const selected = picked ?? active;
  const installed = library.find(({ id }) => id === selected);
  const builtIn = themeFamilies.find(({ id }) => id === selected);
  const file = candidate ?? installed?.file;
  const mode = file?.type ?? scheme;
  const name = file?.name ?? builtIn?.name ?? 'Disnodo';
  const base = themePalette(selected, mode, library);
  const palette = useMemo(
    () => (candidate ? resolveTheme(candidate, themeFamilies[0][candidate.type], 'preview') : base),
    [base, candidate],
  );
  const accent = accentChoice ?? appearance.accent;
  const assigned = themeIdFor(appearance, mode) === selected;
  const activePreview = !!candidate || !assigned || mode !== scheme || accent !== appearance.accent;
  const changing = !!candidate || !assigned || accent !== appearance.accent;
  const full = library.length >= themeLibraryLimit;
  const canSave = !candidate || editor?.mode === 'edit' || !full;
  const editing = !!editor && !candidate;

  useLayoutEffect(() => {
    previewTheme(activePreview ? { palette, scheme: mode, accent } : undefined);
  }, [activePreview, palette, mode, accent]);
  useLayoutEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      previewTheme();
    };
  }, []);

  function reset() {
    setPicked(undefined);
    setEditor(undefined);
    setCandidate(undefined);
    setAccent(undefined);
    setRemoving(false);
    setError('');
    setNotice('');
  }

  async function persist(change: Partial<Appearance>, message = '') {
    setBusy(true);
    setError('');
    try {
      const problem = await onChange({ appearance: change });
      if (problem) setError(problem);
      else {
        reset();
        setNotice(message);
      }
    } catch {
      setError('The theme settings could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function apply(addOnly = false) {
    const duplicate =
      editor?.mode === 'import' && candidate
        ? library.find(({ file }) => JSON.stringify(file) === JSON.stringify(candidate))
        : undefined;
    const id = candidate
      ? (editor?.id ?? duplicate?.id ?? `custom-${crypto.randomUUID()}`)
      : selected;
    const commit =
      candidate && !duplicate
        ? {
            themeLibrary: editor?.id
              ? library.map((theme) => (theme.id === id ? { id, file: candidate } : theme))
              : [...library, { id, file: candidate }],
          }
        : {};
    const assignment = mode === 'light' ? { lightTheme: id } : { darkTheme: id };
    void persist(
      {
        ...commit,
        ...(!addOnly && { ...assignment, accent }),
      },
      addOnly ? 'Added to your library.' : mode !== scheme ? `Saved for ${mode} mode.` : '',
    );
  }

  async function makeCopy(refine = false) {
    setBusy(true);
    setError('');
    try {
      const initial = installed
        ? {
            ...installed.file,
            name: refine ? installed.file.name : `${installed.file.name.slice(0, 75)} copy`,
          }
        : await copyBuiltIn(name, mode, base);
      if (!open.current) return;
      if (refine) onAskAgent?.({ id: selected, file: { ...initial, name } });
      else setEditor({ mode: 'copy', initial });
    } catch {
      setError('This theme could not be prepared. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function remove(theme: InstalledTheme) {
    void persist({ themeLibrary: library.filter(({ id }) => id !== theme.id) });
  }

  return (
    <div className={styles.picker}>
      <div className={styles.toolbar}>
        <h4>Colour theme</h4>
        <div className={styles.tools}>
          <Button
            disabled={busy || !!editor || !onAskAgent}
            title={onAskAgent ? 'Open a theme task' : 'Install an agent to use this option'}
            onClick={() => {
              onAskAgent?.();
            }}
          >
            <Bot /> Ask an agent
          </Button>
          <Button
            variant="quiet"
            disabled={busy || !!editor}
            onClick={() => {
              setEditor({ mode: 'import' });
            }}
          >
            <FileUp /> Import…
          </Button>
          <Button
            variant="quiet"
            disabled={busy || !!editor || full}
            onClick={() => {
              setEditor({ mode: 'create' });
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
          return (
            <button
              type="button"
              className={styles.choice}
              key={item.id}
              aria-pressed={!candidate && selected === item.id}
              disabled={busy || !!editor}
              title={item.name}
              onClick={() => {
                setPicked(item.id);
                setRemoving(false);
                setNotice('');
              }}
            >
              <span
                className={styles.chip}
                aria-hidden
                style={{ background: colours.bg, color: colours.accent }}
              />
              <span className={styles.choiceName}>{item.name}</span>
              {themeIdFor(appearance, item.mode) === item.id && (
                <Check className={styles.check} aria-label={`Assigned to ${item.mode} mode`} />
              )}
            </button>
          );
        })}
      </div>
      {editor && (
        <div hidden={!editing}>
          <ThemeSource
            mode={editor.mode}
            scheme={mode}
            initial={editor.initial}
            workspaceId={workspaceId}
            onCancel={reset}
            onPreview={(file) => {
              setCandidate(file);
              requestAnimationFrame(() => {
                caption.current?.focus();
              });
            }}
          />
        </div>
      )}
      {!editing && (
        <div className={styles.detail}>
          <div className={styles.caption}>
            <div className={styles.identity}>
              <h4 ref={caption} tabIndex={-1} title={name}>
                {name}
              </h4>
              <span>
                {mode === 'light' ? 'Light' : 'Dark'}
                {activePreview ? ' · Live preview' : ' · Active'}
              </span>
            </div>
            <div className={styles.tools}>
              {candidate ? (
                <IconButton
                  label="Edit theme JSON"
                  disabled={busy}
                  onClick={() => {
                    setCandidate(undefined);
                  }}
                >
                  <Pencil />
                </IconButton>
              ) : (
                <>
                  <IconButton
                    label="Duplicate theme"
                    disabled={busy || full}
                    onClick={() => void makeCopy()}
                  >
                    <Copy />
                  </IconButton>
                  <IconButton
                    label="Refine with an agent"
                    disabled={busy || !onAskAgent}
                    onClick={() => void makeCopy(true)}
                  >
                    <Bot />
                  </IconButton>
                  {installed && (
                    <>
                      <IconButton
                        label="Edit theme JSON"
                        disabled={busy}
                        onClick={() => {
                          setEditor({ mode: 'edit', initial: installed.file, id: installed.id });
                          setRemoving(false);
                        }}
                      >
                        <Pencil />
                      </IconButton>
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
                </>
              )}
            </div>
          </div>
          <AccentField palette={palette} accent={accent} onChange={setAccent} disabled={busy} />
          {activePreview && (
            <div className={styles.previewActions}>
              <Button variant="quiet" disabled={busy} onClick={reset}>
                Cancel preview
              </Button>
              {candidate && editor?.mode !== 'edit' && (
                <Button
                  variant="quiet"
                  disabled={busy || !canSave}
                  onClick={() => {
                    apply(true);
                  }}
                >
                  Add only
                </Button>
              )}
              {changing && (
                <Button
                  variant="primary"
                  disabled={busy || !canSave}
                  onClick={() => {
                    apply();
                  }}
                >
                  {mode !== scheme
                    ? `Use for ${mode === 'light' ? 'Light' : 'Dark'}`
                    : candidate
                      ? 'Save & apply'
                      : 'Apply theme'}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {!canSave && (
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
      {notice && (
        <p className={styles.problem} role="status">
          {notice}
        </p>
      )}
    </div>
  );
}

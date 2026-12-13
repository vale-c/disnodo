import { ArrowUpRight, Bot, Copy, Download, Pencil, Trash2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Appearance } from '@shared/appearance';
import type { SettingsChange } from '@shared/ipc';
import { resolveTheme } from '@shared/resolve-theme';
import { themeLibraryLimit, type ColourScheme, type ThemeFile } from '@shared/theme-file';
import { themeFamilies, themeIdFor, themePalette, type Accent } from '@shared/themes';
import type { WorkspaceId } from '@shared/workspace';
import { refinementPrompt } from '@shared/theme-prompt';
import { previewTheme, useSavedScheme } from '../theme';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { AccentField } from './AccentField';
import { CommunityThemes } from './CommunityThemes';
import { copyBuiltIn, exportTheme } from './theme-copy';
import { assignTheme } from './theme-choices';
import { ThemeLibrary, ThemeRemoval } from './ThemeLibrary';
import { ThemeManageMenu } from './ThemeManageMenu';
import { ThemeSource, type ThemeEditor } from './ThemeSource';
import styles from './ThemePicker.module.css';

export function ThemePicker({
  appearance,
  workspaceId,
  onChange,
  onAskAgent,
  children,
}: {
  readonly appearance: Appearance;
  readonly children: ReactNode;
  readonly workspaceId: WorkspaceId | null;
  readonly onAskAgent?: ((prompt: string) => void) | undefined;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
}) {
  const scheme = useSavedScheme();
  const active = themeIdFor(appearance, scheme);
  const library = appearance.themeLibrary;
  const [browsing, setBrowsing] = useState(false);
  const [picked, setPicked] = useState<{ id: string; scheme: ColourScheme }>();
  const [editor, setEditor] = useState<ThemeEditor>();
  const [candidate, setCandidate] = useState<ThemeFile>();
  const [accentChoice, setAccent] = useState<Accent>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const picker = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLHeadingElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  const variantButton = useRef<HTMLButtonElement>(null);
  const open = useRef(false);

  const pickedImport = library.find(({ id }) => id === picked?.id);
  const selected = picked && (picked.scheme === scheme || pickedImport) ? picked.id : active;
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
  const duplicate =
    editor?.mode === 'import' && candidate
      ? library.find(({ file }) => JSON.stringify(file) === JSON.stringify(candidate))
      : undefined;
  const canSave = !candidate || !!duplicate || editor?.mode === 'edit' || !full;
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

  function cancelPreview() {
    if (browsing && !editing) variantButton.current?.focus();
    else if (!browsing && !editing) caption.current?.focus();
    else picker.current?.focus({ preventScroll: true });
    reset();
    if (editing) {
      requestAnimationFrame(() => {
        if (browsing) variantButton.current?.focus();
        else manageButton.current?.focus();
      });
    }
  }

  function backToLibrary() {
    picker.current?.focus({ preventScroll: true });
    reset();
    setBrowsing(false);
    requestAnimationFrame(() => browseButton.current?.focus());
  }

  function showPreview(file: ThemeFile) {
    setError('');
    setCandidate(file);
    requestAnimationFrame(() => {
      caption.current?.focus();
    });
  }

  async function persist(change: Partial<Appearance>, message = '') {
    if (browsing) picker.current?.focus({ preventScroll: true });
    else caption.current?.focus({ preventScroll: true });
    setBusy(true);
    setError('');
    try {
      const problem = await onChange({ appearance: change });
      if (problem) setError(problem);
      else {
        if (browsing) backToLibrary();
        else reset();
        setNotice(message);
      }
    } catch {
      setError('The theme settings could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function apply(addOnly = false) {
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
    const assignment = assignTheme(id, mode);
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
      if (refine) onAskAgent?.(refinementPrompt({ ...initial, name }));
      else setEditor({ mode: 'copy', initial });
    } catch {
      setError('This theme could not be prepared. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.picker} ref={picker} tabIndex={-1}>
      {!browsing && (
        <>
          {children}
          <div className={styles.toolbar}>
            <h3>Theme library</h3>
            <div className={styles.tools}>
              <ThemeManageMenu
                ref={manageButton}
                disabled={busy || !!editor}
                full={full}
                onEdit={(mode) => {
                  setEditor({ mode });
                }}
                onAskAgent={onAskAgent}
              />
              <Button
                ref={browseButton}
                disabled={busy || !!editor}
                onClick={() => {
                  reset();
                  setBrowsing(true);
                }}
              >
                Browse themes <ArrowUpRight aria-hidden />
              </Button>
            </div>
          </div>
        </>
      )}
      {browsing ? (
        <div hidden={editing}>
          <CommunityThemes
            onBackToLibrary={backToLibrary}
            scheme={scheme}
            candidate={candidate}
            disabled={busy}
            onClear={reset}
            onPreview={(file, trigger) => {
              variantButton.current = trigger;
              setEditor({ mode: 'import', initial: file });
              showPreview(file);
            }}
          />
        </div>
      ) : (
        <ThemeLibrary
          appearance={appearance}
          scheme={scheme}
          selected={candidate ? undefined : selected}
          disabled={busy || !!editor}
          onSelect={(id) => {
            setPicked({ id, scheme });
            setRemoving(false);
            setNotice('');
          }}
        />
      )}
      {editor && (!browsing || editing) && (
        <div hidden={!editing}>
          <ThemeSource
            mode={browsing ? 'edit' : editor.mode}
            scheme={mode}
            initial={editor.initial}
            workspaceId={workspaceId}
            onCancel={cancelPreview}
            onPreview={showPreview}
            editing={editing}
          />
        </div>
      )}
      {!editing && (!browsing || candidate) && (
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
                    if (browsing) {
                      setEditor({ mode: 'import', initial: candidate });
                    }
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
        </div>
      )}
      {!editing && activePreview && (
        <div className={styles.previewActions}>
          <Button variant="quiet" disabled={busy} onClick={cancelPreview}>
            Cancel preview
          </Button>
          {candidate && !duplicate && editor?.mode !== 'edit' && (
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
      {!canSave && (
        <p className={styles.problem} role="status">
          Remove a theme to make room for a new one.
        </p>
      )}
      {removing && installed && (
        <ThemeRemoval
          name={installed.file.name}
          disabled={busy}
          onCancel={() => {
            setRemoving(false);
          }}
          onRemove={() => {
            void persist({ themeLibrary: library.filter(({ id }) => id !== installed.id) });
          }}
        />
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

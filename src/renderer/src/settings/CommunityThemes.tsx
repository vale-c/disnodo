import { ArrowLeft, ChevronRight, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommunityThemePack, ThemePack } from '@shared/community-themes';
import type { CommandResult } from '@shared/ipc';
import { resolveTheme } from '@shared/resolve-theme';
import type { ColourScheme, ThemeFile } from '@shared/theme-file';
import { themeFamilies } from '@shared/themes';
import { Button } from '../ui/Button';
import { ThemeSwatch } from './ThemeSwatch';
import styles from './CommunityThemes.module.css';

const featured: readonly CommunityThemePack[] = [
  { namespace: 'sdras', name: 'night-owl', title: 'Night Owl' },
  { namespace: 'teabyii', name: 'ayu', title: 'Ayu' },
  { namespace: 'GitHub', name: 'github-vscode-theme', title: 'GitHub Theme' },
  { namespace: 'sainnhe', name: 'everforest', title: 'Everforest' },
  { namespace: 'dracula-theme', name: 'theme-dracula', title: 'Dracula' },
  { namespace: 'Catppuccin', name: 'catppuccin-vsc', title: 'Catppuccin' },
];

type Request<T> = () => Promise<CommandResult<T>>;

function useRequest<T>(load: Request<T> | undefined, delay = 0) {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{
    load: Request<T>;
    attempt: number;
    result: CommandResult<T>;
  }>();
  useEffect(() => {
    if (!load) return;
    let current = true;
    const finish = (result: CommandResult<T>) => {
      if (current) setSettled({ load, attempt, result });
    };
    const timer = window.setTimeout(() => {
      void load().then(finish, () => {
        finish({ ok: false, error: 'Could not reach Open VSX. Try again.' });
      });
    }, delay);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [load, attempt, delay]);
  return {
    result:
      settled && settled.load === load && settled.attempt === attempt ? settled.result : undefined,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

export function CommunityThemes({
  scheme,
  candidate,
  disabled,
  onPreview,
  onClear,
}: {
  readonly scheme: ColourScheme;
  readonly candidate: ThemeFile | undefined;
  readonly disabled: boolean;
  readonly onPreview: (file: ThemeFile, trigger: HTMLButtonElement) => void;
  readonly onClear: () => void;
}) {
  const [query, setQuery] = useState('');
  const [pack, setPack] = useState<CommunityThemePack>();
  const queryText = query.trim();
  const search = useRef<HTMLInputElement>(null);
  const searchThemes = useCallback(
    () => window.disnodo.settings.searchThemes(queryText),
    [queryText],
  );
  const { result, retry } = useRequest(queryText ? searchThemes : undefined, 300);

  useEffect(() => {
    if (!pack) search.current?.focus();
  }, [pack]);

  if (pack) {
    return (
      <div className={styles.browser}>
        <PackThemes
          pack={pack}
          scheme={scheme}
          candidate={candidate}
          disabled={disabled}
          onPreview={onPreview}
          onBack={() => {
            onClear();
            setPack(undefined);
          }}
        />
      </div>
    );
  }

  return (
    <div className={styles.browser}>
      <div className={styles.search}>
        <Search aria-hidden />
        <input
          ref={search}
          type="search"
          aria-label="Search community themes"
          placeholder="Search themes on Open VSX"
          value={query}
          maxLength={100}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
      </div>
      {queryText ? (
        <SearchResults result={result} onChoose={setPack} onRetry={retry} />
      ) : (
        <PackList title="Featured packs" packs={featured} onChoose={setPack} />
      )}
    </div>
  );
}

function SearchResults({
  result,
  onChoose,
  onRetry,
}: {
  readonly result: CommandResult<readonly CommunityThemePack[]> | undefined;
  readonly onChoose: (pack: CommunityThemePack) => void;
  readonly onRetry: () => void;
}) {
  if (!result) return <p role="status">Searching Open VSX…</p>;
  if (!result.ok) return <RequestError error={result.error} onRetry={onRetry} />;
  if (!result.value.length) return <p role="status">No themes found. Try a different name.</p>;
  return <PackList title="Search results" packs={result.value} onChoose={onChoose} />;
}

function PackList({
  title,
  packs,
  onChoose,
}: {
  readonly title: string;
  readonly packs: readonly CommunityThemePack[];
  readonly onChoose: (pack: CommunityThemePack) => void;
}) {
  return (
    <>
      <div className={styles.label}>{title}</div>
      <ul className={styles.packs} aria-label={title}>
        {packs.map((pack) => (
          <li key={pack.namespace + '/' + pack.name}>
            <button
              type="button"
              className={styles.pack}
              title={pack.title}
              onClick={() => {
                onChoose(pack);
              }}
            >
              <span>
                <strong>{pack.title}</strong>
                <small>{pack.namespace}</small>
              </span>
              <ChevronRight aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function PackThemes({
  pack,
  scheme,
  candidate,
  disabled,
  onPreview,
  onBack,
}: {
  readonly pack: CommunityThemePack;
  readonly scheme: ColourScheme;
  readonly candidate: ThemeFile | undefined;
  readonly disabled: boolean;
  readonly onPreview: (file: ThemeFile, trigger: HTMLButtonElement) => void;
  readonly onBack: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  const load = useCallback(
    () => window.disnodo.settings.loadThemePack(pack.namespace, pack.name),
    [pack],
  );
  const { result, retry } = useRequest<ThemePack>(load);
  const variants = useMemo(
    () =>
      result?.ok
        ? result.value.themes.map((file, index) => ({
            file,
            index,
            palette: resolveTheme(file, themeFamilies[0][file.type], 'swatch'),
          }))
        : [],
    [result],
  );
  return (
    <>
      <div className={styles.packHeader}>
        <Button ref={back} variant="quiet" disabled={disabled} onClick={onBack}>
          <ArrowLeft /> Packs
        </Button>
        <strong title={pack.title}>{pack.title}</strong>
      </div>
      {!result ? (
        <p role="status">Loading theme previews…</p>
      ) : !result.ok ? (
        <RequestError error={result.error} onRetry={retry} />
      ) : (
        <>
          <ul className={styles.packs} aria-label="Theme variants">
            {variants
              .toSorted((a, b) => Number(b.file.type === scheme) - Number(a.file.type === scheme))
              .map(({ file, index, palette }) => (
                <li key={index}>
                  <button
                    type="button"
                    className={styles.pack}
                    aria-pressed={candidate === file}
                    title={file.name}
                    disabled={disabled}
                    onClick={(event) => {
                      onPreview(file, event.currentTarget);
                    }}
                  >
                    <ThemeSwatch palette={palette} />
                    <span>
                      <strong>{file.name}</strong>
                      <small>{file.type === 'light' ? 'Light' : 'Dark'}</small>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
          {result.value.skipped > 0 && (
            <p role="status">Some variants in this pack could not be read.</p>
          )}
        </>
      )}
    </>
  );
}

function RequestError({
  error,
  onRetry,
}: {
  readonly error: string;
  readonly onRetry: () => void;
}) {
  return (
    <div className={styles.requestError}>
      <p role="alert">{error}</p>
      <Button variant="quiet" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

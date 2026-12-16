import { ArrowLeft, ChevronRight, Palette, Search } from 'lucide-react';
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
  {
    namespace: 'sdras',
    name: 'night-owl',
    title: 'Night Owl',
    iconUrl: 'https://open-vsx.org/api/sdras/night-owl/latest/file/owl-icon.png',
  },
  {
    namespace: 'teabyii',
    name: 'ayu',
    title: 'Ayu',
    iconUrl: 'https://open-vsx.org/api/teabyii/ayu/latest/file/logo.png',
  },
  {
    namespace: 'GitHub',
    name: 'github-vscode-theme',
    title: 'GitHub Theme',
    iconUrl: 'https://open-vsx.org/api/GitHub/github-vscode-theme/latest/file/icon.png',
  },
  { namespace: 'sainnhe', name: 'everforest', title: 'Everforest' },
  {
    namespace: 'dracula-theme',
    name: 'theme-dracula',
    title: 'Dracula',
    iconUrl: 'https://open-vsx.org/api/dracula-theme/theme-dracula/latest/file/icon.png',
  },
  {
    namespace: 'Catppuccin',
    name: 'catppuccin-vsc',
    title: 'Catppuccin',
    iconUrl: 'https://open-vsx.org/api/Catppuccin/catppuccin-vsc/latest/file/icon.png',
  },
  {
    namespace: 'arcticicestudio',
    name: 'nord-visual-studio-code',
    title: 'Nord',
    iconUrl:
      'https://open-vsx.org/api/arcticicestudio/nord-visual-studio-code/latest/file/extension-marketplace-icon.png',
  },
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
  onBackToLibrary,
}: {
  readonly scheme: ColourScheme;
  readonly candidate: ThemeFile | undefined;
  readonly disabled: boolean;
  readonly onPreview: (file: ThemeFile, trigger: HTMLButtonElement) => void;
  readonly onClear: () => void;
  readonly onBackToLibrary: () => void;
}) {
  const [query, setQuery] = useState('');
  const [pack, setPack] = useState<CommunityThemePack>();
  const queryText = query.trim();
  const search = useRef<HTMLInputElement>(null);
  const packTrigger = useRef<HTMLButtonElement>(null);
  const packBack = useRef<HTMLButtonElement>(null);
  const libraryBack = useRef<HTMLButtonElement>(null);
  const choosePack: ChoosePack = (chosen, trigger) => {
    packTrigger.current = trigger;
    setPack(chosen);
  };
  const searchThemes = useCallback(
    () => window.disnodo.settings.searchThemes(queryText),
    [queryText],
  );
  const { result, retry } = useRequest(queryText ? searchThemes : undefined, 300);

  useEffect(() => {
    search.current?.focus();
  }, []);

  useEffect(() => {
    if (pack) packBack.current?.focus();
  }, [pack]);

  return (
    <div className={styles.browser}>
      <div className={styles.trail} aria-label="Theme browser">
        <Button ref={libraryBack} variant="quiet" disabled={disabled} onClick={onBackToLibrary}>
          <ArrowLeft aria-hidden /> Back to library
        </Button>
        {pack && (
          <>
            <ChevronRight aria-hidden />
            <Button
              ref={packBack}
              variant="quiet"
              disabled={disabled}
              onClick={() => {
                libraryBack.current?.focus({ preventScroll: true });
                onClear();
                setPack(undefined);
                requestAnimationFrame(() => packTrigger.current?.focus());
              }}
            >
              Community themes
            </Button>
          </>
        )}
      </div>
      <div hidden={!!pack}>
        <h3 className={styles.heading}>Community themes</h3>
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
          <SearchResults result={result} onChoose={choosePack} onRetry={retry} />
        ) : (
          <PackList title="Featured packs" packs={featured} onChoose={choosePack} />
        )}
      </div>
      {pack && (
        <PackThemes
          pack={pack}
          scheme={scheme}
          candidate={candidate}
          disabled={disabled}
          onPreview={onPreview}
        />
      )}
    </div>
  );
}

type ChoosePack = (pack: CommunityThemePack, trigger: HTMLButtonElement) => void;

function PackIcon({ iconUrl }: { readonly iconUrl?: string | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <span className={styles.packIcon} aria-hidden>
      {iconUrl && failedUrl !== iconUrl ? (
        <img
          src={iconUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => {
            setFailedUrl(iconUrl);
          }}
        />
      ) : (
        <Palette />
      )}
    </span>
  );
}

function SearchResults({
  result,
  onChoose,
  onRetry,
}: {
  readonly result: CommandResult<readonly CommunityThemePack[]> | undefined;
  readonly onChoose: ChoosePack;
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
  readonly onChoose: ChoosePack;
}) {
  return (
    <>
      <h4 className={styles.label}>{title}</h4>
      <ul className={styles.packs} aria-label={title}>
        {packs.map((pack) => (
          <li key={pack.namespace + '/' + pack.name}>
            <button
              type="button"
              className={styles.pack}
              title={pack.title}
              onClick={(event) => {
                onChoose(pack, event.currentTarget);
              }}
            >
              <PackIcon iconUrl={pack.iconUrl} />
              <span className={styles.packName}>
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
}: {
  readonly pack: CommunityThemePack;
  readonly scheme: ColourScheme;
  readonly candidate: ThemeFile | undefined;
  readonly disabled: boolean;
  readonly onPreview: (file: ThemeFile, trigger: HTMLButtonElement) => void;
}) {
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
      <h3 className={`${styles.heading} ${styles.packIdentity}`}>
        <PackIcon iconUrl={pack.iconUrl} />
        {pack.title}
      </h3>
      {!result ? (
        <p role="status">Loading theme previews…</p>
      ) : !result.ok ? (
        <RequestError error={result.error} onRetry={retry} />
      ) : (
        <>
          <ul className={`${styles.packs} ${styles.variants}`} aria-label="Theme variants">
            {variants
              .toSorted((a, b) => Number(b.file.type === scheme) - Number(a.file.type === scheme))
              .map(({ file, index, palette }) => (
                <li key={index}>
                  <button
                    type="button"
                    className={styles.variant}
                    aria-pressed={candidate === file}
                    title={file.name}
                    disabled={disabled}
                    onClick={(event) => {
                      onPreview(file, event.currentTarget);
                    }}
                  >
                    <ThemeSwatch palette={palette} />
                    <span className={styles.packName}>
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

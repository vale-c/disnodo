import { ArrowLeft, FolderGit2, FolderOpen, Link } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CommandResult } from '@shared/ipc';
import type { ProjectInfo } from '@shared/workspace';
import { Kbd } from '../ui/Kbd';
import styles from './AddProject.module.css';

type Answer = Promise<CommandResult<ProjectInfo | null>>;

interface Source {
  readonly id: 'folder' | 'url' | 'github' | 'new';
  readonly title: string;
  readonly detail: string;
  readonly icon: ReactNode;
  /** For a source that needs text: what to type, and what Enter does with it. */
  readonly ask?: {
    readonly placeholder: string;
    readonly hint: string;
    readonly busy: string;
    readonly valid: (text: string) => boolean;
    readonly run: (text: string) => Answer;
  };
}

const api = () => window.disnodo.workspaces;
const looksLikeUrl = (text: string) =>
  /^(https?|ssh|git):\/\/\S+\/\S+$/.test(text) || /^[\w.-]+@[\w.-]+:\S+$/.test(text);
const looksLikeShorthand = (text: string) => /^[\w.-]+\/[\w.-]+$/.test(text);

const sources: readonly Source[] = [
  {
    id: 'folder',
    title: 'Local folder',
    detail: 'A repository already on this computer',
    icon: <FolderOpen />,
  },
  {
    id: 'url',
    title: 'Git URL',
    detail: 'Clone from an https or ssh URL',
    icon: <Link />,
    ask: {
      placeholder: 'https://example.com/owner/repo.git or git@host:owner/repo',
      hint: 'Enter asks where to clone it.',
      busy: 'Cloning…',
      valid: looksLikeUrl,
      run: (text) => api().cloneProject(text),
    },
  },
  {
    id: 'github',
    title: 'GitHub repository',
    detail: 'Clone owner/repo from GitHub',
    icon: <GitHubMark />,
    ask: {
      placeholder: 'owner/repo',
      hint: 'Enter asks where to clone it.',
      busy: 'Cloning…',
      valid: looksLikeShorthand,
      run: (text) => api().cloneProject(text),
    },
  },
  {
    id: 'new',
    title: 'New project',
    detail: 'Start a new Git repository from a name',
    icon: <FolderGit2 />,
    ask: {
      placeholder: 'project-name',
      hint: 'Enter asks where to create it.',
      busy: 'Creating…',
      valid: (text) => /^[\w][\w.-]*$/.test(text),
      run: (text) => api().createProject(text),
    },
  },
];

interface AddProjectProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Called with the project once it is added; not called when a choice was cancelled. */
  readonly onAdded: (project: ProjectInfo) => void;
}

/**
 * Where a project comes from: a folder, a URL, GitHub or nothing yet. Keyboard first, like
 * the palette: arrows choose, Enter takes, Backspace on an empty field goes back.
 */
export function AddProject({ open, onClose, onAdded }: AddProjectProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Source>();
  const [text, setText] = useState('');
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const query = text.trim().toLowerCase();
  const matches = step
    ? []
    : sources.filter((source) => `${source.title} ${source.detail}`.toLowerCase().includes(query));
  const active = matches[Math.min(selected, matches.length - 1)];

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setStep(undefined);
      setText('');
      setSelected(0);
      setError(undefined);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [step]);

  const finish = async (call: () => Answer) => {
    setBusy(true);
    setError(undefined);
    const result = await call();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
    } else if (result.value) {
      dialogRef.current?.close();
      onAdded(result.value);
    }
  };

  const take = (source: Source) => {
    if (!source.ask) {
      void finish(() => api().addProject());
      return;
    }
    // A URL pasted into the search goes straight to the step that clones it.
    const pasted = text.trim();
    setStep(source);
    setText(source.ask.valid(pasted) ? pasted : '');
    setError(undefined);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (busy) return;
    if (step?.ask) {
      if (event.key === 'Enter') {
        event.preventDefault();
        const { ask } = step;
        const value = text.trim();
        if (ask.valid(value)) void finish(() => ask.run(value));
        else setError(`That does not look like ${ask.placeholder}.`);
      } else if (event.key === 'Backspace' && text === '') {
        event.preventDefault();
        setStep(undefined);
        setError(undefined);
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = matches.length - 1;
      setSelected((now) =>
        event.key === 'ArrowDown' ? Math.min(now + 1, last) : Math.max(now - 1, 0),
      );
    } else if (event.key === 'Enter' && active) {
      event.preventDefault();
      take(active);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label="Add a project"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) dialogRef.current?.close();
      }}
    >
      <div className={styles.head}>
        {step && (
          <button
            type="button"
            className={styles.back}
            aria-label="Back to sources"
            disabled={busy}
            onClick={() => {
              setStep(undefined);
              setText('');
              setError(undefined);
            }}
          >
            <ArrowLeft />
          </button>
        )}
        <input
          ref={inputRef}
          className={styles.input}
          aria-label={step ? step.title : 'Find a source'}
          placeholder={step?.ask?.placeholder ?? 'Add a project from…'}
          spellCheck={false}
          autoComplete="off"
          value={text}
          disabled={busy}
          onChange={(event) => {
            setText(event.target.value);
            setSelected(0);
            setError(undefined);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {step ? (
        <div className={styles.step}>
          <span className={styles.stepIcon}>{step.icon}</span>
          <div>
            <div className={styles.optionTitle}>{step.title}</div>
            <div className={styles.optionDetail} data-error={!busy && error ? '' : undefined}>
              {busy ? step.ask?.busy : (error ?? step.ask?.hint)}
            </div>
          </div>
        </div>
      ) : (
        <ul className={styles.list} role="listbox" aria-label="Sources">
          {matches.map((source, index) => (
            <li
              key={source.id}
              role="option"
              aria-selected={source === active}
              className={styles.option}
              onPointerMove={() => {
                if (index !== selected) setSelected(index);
              }}
              onClick={() => {
                if (!busy) take(source);
              }}
            >
              <span className={styles.optionIcon}>{source.icon}</span>
              <span>
                <span className={styles.optionTitle}>{source.title}</span>
                <span className={styles.optionDetail}>{source.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && !step && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {step && error && (
        <span className={styles.srOnly} role="alert">
          {error}
        </span>
      )}
      <footer className={styles.foot}>
        {step ? (
          <>
            <Hint keys={['Enter']} word={step.id === 'new' ? 'Create' : 'Clone'} />
            <Hint keys={['Backspace']} word="Back" />
          </>
        ) : (
          <>
            <Hint keys={['↑', '↓']} word="Choose" />
            <Hint keys={['Enter']} word="Select" />
          </>
        )}
        <Hint keys={['Esc']} word="Close" />
      </footer>
    </dialog>
  );
}

function Hint({ keys, word }: { readonly keys: readonly string[]; readonly word: string }) {
  return (
    <span className={styles.hint}>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
      {word}
    </span>
  );
}

/** GitHub's mark, from Octicons (MIT); lucide no longer ships brand icons. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

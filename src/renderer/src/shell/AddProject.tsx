import { ArrowLeft, FolderGit2, FolderOpen, GitBranchPlus } from 'lucide-react';
import { cloneTarget } from '@shared/clone';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CommandResult } from '@shared/ipc';
import type { ProjectInfo } from '@shared/workspace';
import { Kbd } from '../ui/Kbd';
import styles from './AddProject.module.css';

type Answer = Promise<CommandResult<ProjectInfo | null>>;

interface Source {
  readonly id: 'folder' | 'clone' | 'new';
  readonly title: string;
  readonly detail: string;
  readonly icon: ReactNode;
  /** For a source that needs text: what to type, and what Enter does with it. */
  readonly ask?: {
    readonly placeholder: string;
    /** Said under the field while typing: what Enter will do with `text`. */
    readonly hint: (text: string) => string;
    readonly busy: string;
    readonly valid: (text: string) => boolean;
    readonly run: (text: string) => Answer;
  };
}

const api = () => window.disnodo.workspaces;
const projectName = /^[\w][\w.-]*$/;

/** The repository a clone source names, as host/path, e.g. github.com/vale-c/disnodo. */
function cloneLabel(text: string): string | undefined {
  const target = cloneTarget(text);
  if (!target) return undefined;
  return target.url
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^[\w.-]+@([\w.-]+):/, '$1/')
    .replace(/^[^@/]+@/, '')
    .replace(/\.git\/*$|\/+$/, '');
}

const clone: Source = {
  id: 'clone',
  title: 'Clone a repository',
  detail: 'From a URL or GitHub owner/repo',
  icon: <GitBranchPlus />,
  ask: {
    placeholder: 'owner/repo or https://…/repo.git',
    hint: (text) => {
      const label = cloneLabel(text.trim());
      if (label) return `Clones ${label} · Enter asks where`;
      return text.trim()
        ? 'Paste a URL, git@host:path or owner/repo'
        : 'Enter asks where to clone it.';
    },
    busy: 'Cloning…',
    valid: (text) => cloneTarget(text) !== undefined,
    run: (text) => api().cloneProject(text),
  },
};

const sources: readonly Source[] = [
  {
    id: 'folder',
    title: 'Local folder',
    detail: 'A repository already on this computer',
    icon: <FolderOpen />,
  },
  clone,
  {
    id: 'new',
    title: 'New project',
    detail: 'Start a new Git repository from a name',
    icon: <FolderGit2 />,
    ask: {
      placeholder: 'project-name',
      hint: (text) =>
        text.trim() && !projectName.test(text.trim())
          ? 'Letters, digits, dots, dashes and underscores'
          : 'Enter asks where to create it.',
      busy: 'Creating…',
      valid: (text) => projectName.test(text),
      run: (text) => api().createProject(text),
    },
  },
];

interface AddProjectProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Called with the project once it is added; not called when a choice was cancelled. */
  readonly onAdded: (project: ProjectInfo) => void;
  /** Opens straight at this source's step, chosen elsewhere. */
  readonly start?: 'clone' | 'new' | undefined;
}

/**
 * Where a project comes from: a folder, a clone or nothing yet. Keyboard first, like
 * the palette: arrows choose, Enter takes, Backspace on an empty field goes back.
 */
export function AddProject({ open, onClose, onAdded, start }: AddProjectProps) {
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
      setStep(sources.find((source) => source.id === start));
      setText('');
      setSelected(0);
      setError(undefined);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, start]);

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
    // Text typed in the search comes along when it already fits the step.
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
            const value = event.target.value;
            setText(value);
            setSelected(0);
            setError(undefined);
            // A repository pasted or typed into the search is a clone; no source names one.
            if (!step && value.includes('/') && cloneTarget(value)) setStep(clone);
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
              {busy ? step.ask?.busy : (error ?? step.ask?.hint(text))}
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

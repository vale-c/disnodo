import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs';
import { FileDiff } from '@pierre/diffs/react';
import { ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ChangedFile, WorkspaceChanges } from '@shared/workspace';
import type { ChangesState } from './useChanges';
import styles from './ChangesView.module.css';

export type DiffStyle = 'unified' | 'split';

interface ChangesViewProps {
  readonly state: ChangesState;
  readonly diffStyle: DiffStyle;
}

/** The workspace's work against its base branch: a list of files, then each file's diff. */
export function ChangesView({ state, diffStyle }: ChangesViewProps) {
  if (state.kind === 'loading') return <div className={styles.empty} />;
  if (state.kind === 'failed') {
    return (
      <p className={styles.empty} role="alert">
        {state.error}
      </p>
    );
  }
  const { changes } = state;
  if (changes.files.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No changes</p>
        <p>Nothing differs from {changes.base} yet, committed or not.</p>
      </div>
    );
  }
  return <Changes changes={changes} diffStyle={diffStyle} />;
}

function Changes({ changes, diffStyle }: { changes: WorkspaceChanges; diffStyle: DiffStyle }) {
  const diffs = useMemo(() => {
    const byName = new Map<string, FileDiffMetadata>();
    for (const parsed of parsePatchFiles(changes.patch)) {
      for (const file of parsed.files) byName.set(file.name, file);
    }
    return byName;
  }, [changes.patch]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const sections = useRef(new Map<string, HTMLElement>());

  const toggle = (path: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  return (
    <div className={styles.scroller}>
      <ul className={styles.files} aria-label="Changed files">
        {changes.files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className={styles.fileRow}
              onClick={() => {
                sections.current.get(file.path)?.scrollIntoView({ block: 'start' });
              }}
            >
              <StatusMark status={file.status} />
              <FileName file={file} />
              <Counts file={file} />
            </button>
          </li>
        ))}
      </ul>
      {changes.truncated && (
        <p className={styles.note}>
          This change set is too large to show in full. Some files are listed without their diff.
        </p>
      )}
      {changes.files.map((file) => {
        const diff = diffs.get(file.path);
        const open = !collapsed.has(file.path);
        return (
          <section
            key={file.path}
            className={styles.section}
            ref={(element) => {
              if (element) sections.current.set(file.path, element);
              else sections.current.delete(file.path);
            }}
          >
            <button
              type="button"
              className={styles.sectionHeader}
              aria-expanded={open}
              onClick={() => {
                toggle(file.path);
              }}
            >
              <ChevronRight className={styles.chevron} data-open={open ? '' : undefined} />
              <StatusMark status={file.status} />
              <FileName file={file} />
              <Counts file={file} />
            </button>
            {open &&
              (diff && diff.hunks.length > 0 ? (
                <FileDiff
                  fileDiff={diff}
                  options={{
                    diffStyle,
                    themeType: 'system',
                    disableFileHeader: true,
                    overflow: 'wrap',
                    lineDiffType: 'word',
                    hunkSeparators: 'line-info',
                  }}
                />
              ) : (
                <p className={styles.binary}>
                  {file.additions === null ? 'Binary file' : 'No content changes'}
                </p>
              ))}
          </section>
        );
      })}
    </div>
  );
}

const statusLetters: Record<ChangedFile['status'], string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
};

function StatusMark({ status }: { status: ChangedFile['status'] }) {
  return (
    <span className={styles.status} data-status={status} title={status}>
      {statusLetters[status]}
    </span>
  );
}

function FileName({ file }: { file: ChangedFile }) {
  const slash = file.path.lastIndexOf('/');
  const folder = slash === -1 ? '' : file.path.slice(0, slash + 1);
  const name = file.path.slice(slash + 1);
  return (
    <span
      className={styles.name}
      title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
    >
      <span className={styles.base}>{name}</span>
      {folder && <span className={styles.folder}>{folder}</span>}
    </span>
  );
}

function Counts({ file }: { file: Pick<ChangedFile, 'additions' | 'deletions'> }) {
  if (file.additions === null || file.deletions === null) return <span className={styles.counts} />;
  return <LineCounts additions={file.additions} deletions={file.deletions} />;
}

export function LineCounts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className={styles.counts}>
      {additions > 0 && <span className={styles.added}>+{additions}</span>}
      {deletions > 0 && <span className={styles.deleted}>−{deletions}</span>}
    </span>
  );
}

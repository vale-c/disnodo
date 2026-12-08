import { File } from '@pierre/diffs/react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ChangedFile, WorkspaceId } from '@shared/workspace';
import { StatusMark } from '../changes/ChangesView';
import { usePalette } from '../theme';
import { useFileContent, useFiles } from './useFiles';
import styles from './FilesView.module.css';

/** Matches shown while filtering; past this, typing more narrows them. */
const matchLimit = 200;

interface FilesViewProps {
  readonly workspaceId: WorkspaceId;
  /** Changed files by path, to mark them in the tree. */
  readonly changed: ReadonlyMap<string, ChangedFile['status']>;
  /** The file being read, or none for the tree. */
  readonly open: string | undefined;
  readonly onOpen: (path: string | undefined) => void;
  /** Shows the file's diff in Changes. */
  readonly onShowChange: (path: string) => void;
}

/** The workspace's files: a tree to find one, then the file to read. Nothing here edits. */
export function FilesView(props: FilesViewProps) {
  return props.open ? <FileReader {...props} path={props.open} /> : <FileTree {...props} />;
}

interface Folder {
  readonly folders: Map<string, Folder>;
  readonly files: string[];
}

function treeOf(paths: readonly string[]): Folder {
  const root: Folder = { folders: new Map(), files: [] };
  for (const path of paths) {
    const parts = path.split('/');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      let next = folder.folders.get(part);
      if (!next) {
        next = { folders: new Map(), files: [] };
        folder.folders.set(part, next);
      }
      folder = next;
    }
    folder.files.push(path);
  }
  return root;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

function FileTree({ workspaceId, changed, onOpen }: FilesViewProps) {
  const files = useFiles(workspaceId);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const paths = files.kind === 'ready' ? files.value.paths : undefined;
  const tree = useMemo(() => (paths ? treeOf(paths) : undefined), [paths]);
  // Folders that hold a changed file, so the work is easy to find.
  const changedFolders = useMemo(() => {
    const folders = new Set<string>();
    for (const path of changed.keys()) {
      for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
        folders.add(path.slice(0, slash));
      }
    }
    return folders;
  }, [changed]);
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!paths || !needle) return [];
    const found = paths.filter((path) => path.toLowerCase().includes(needle));
    // A name that matches comes before a folder that does.
    found.sort(
      (a, b) =>
        Number(!nameOf(b).toLowerCase().includes(needle)) -
          Number(!nameOf(a).toLowerCase().includes(needle)) || a.length - b.length,
    );
    return found;
  }, [paths, needle]);

  const toggle = (folder: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });
  };

  const fileRow = (path: string, depth: number, showFolder: boolean) => {
    const status = changed.get(path);
    return (
      <li key={path}>
        <button
          type="button"
          className={styles.row}
          style={{ paddingLeft: rowIndent(depth) }}
          title={path}
          onClick={() => {
            onOpen(path);
          }}
        >
          <span className={styles.twisty} />
          <span className={styles.label} data-changed={status ? '' : undefined}>
            {nameOf(path)}
          </span>
          {showFolder && <span className={styles.folderHint}>{folderOf(path)}</span>}
          {status && <StatusMark status={status} />}
        </button>
      </li>
    );
  };

  const folderRows = (folder: Folder, prefix: string, depth: number): React.ReactNode[] => [
    ...[...folder.folders.entries()]
      .sort(([a], [b]) => byName(a, b))
      .map(([name, child]) => {
        const path = prefix + name;
        const open = expanded.has(path);
        return (
          <li key={`${path}/`}>
            <button
              type="button"
              className={styles.row}
              style={{ paddingLeft: rowIndent(depth) }}
              aria-expanded={open}
              onClick={() => {
                toggle(path);
              }}
            >
              <ChevronRight className={styles.twisty} data-open={open ? '' : undefined} />
              <span className={styles.label} data-folder="">
                {name}
              </span>
              {changedFolders.has(path) && <span className={styles.dot} title="Has changes" />}
            </button>
            {open && <ul className={styles.list}>{folderRows(child, `${path}/`, depth + 1)}</ul>}
          </li>
        );
      }),
    ...folder.files
      .sort((a, b) => byName(nameOf(a), nameOf(b)))
      .map((path) => fileRow(path, depth, false)),
  ];

  return (
    <div className={styles.files}>
      <label className={styles.filter}>
        <Search aria-hidden />
        <input
          type="search"
          placeholder="Find a file"
          aria-label="Find a file"
          value={query}
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && matches[0]) onOpen(matches[0]);
            if (event.key === 'Escape' && query) {
              event.stopPropagation();
              setQuery('');
            }
          }}
        />
      </label>
      <div className={styles.scroller}>
        {files.kind === 'failed' ? (
          <p className={styles.quiet} role="alert">
            {files.error}
          </p>
        ) : !tree ? null : needle ? (
          matches.length === 0 ? (
            <p className={styles.quiet}>No file matches “{query.trim()}”.</p>
          ) : (
            <ul className={styles.list} aria-label="Matching files">
              {matches.slice(0, matchLimit).map((path) => fileRow(path, 0, true))}
            </ul>
          )
        ) : (
          <ul className={styles.list} aria-label="Files">
            {folderRows(tree, '', 0)}
          </ul>
        )}
        {files.kind === 'ready' && files.value.truncated && !needle && (
          <p className={styles.quiet}>
            Only the first {files.value.paths.length} files are listed.
          </p>
        )}
      </div>
    </div>
  );
}

const rowIndent = (depth: number) => `calc(var(--space-2) + ${depth * 12}px)`;

function FileReader({
  workspaceId,
  path,
  changed,
  onOpen,
  onShowChange,
}: FilesViewProps & { readonly path: string }) {
  const content = useFileContent(workspaceId, path);
  const { palette } = usePalette();
  const status = changed.get(path);
  const file = useMemo(
    () =>
      content.kind === 'ready' && content.value.kind === 'text'
        ? { name: path, contents: content.value.text }
        : undefined,
    [content, path],
  );
  return (
    <div className={styles.files}>
      <div className={styles.readerBar}>
        <button
          type="button"
          className={styles.back}
          aria-label="Back to files"
          title="Back to files (Esc)"
          autoFocus
          onClick={() => {
            onOpen(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onOpen(undefined);
          }}
        >
          <ChevronLeft />
        </button>
        <span className={styles.path} title={path}>
          <span className={styles.pathFolder}>{folderOf(path)}</span>
          <span className={styles.pathName}>{nameOf(path)}</span>
        </span>
        {status && (
          <button
            type="button"
            className={styles.showChange}
            onClick={() => {
              onShowChange(path);
            }}
          >
            <StatusMark status={status} />
            View change
          </button>
        )}
      </div>
      <div className={styles.scroller}>
        {content.kind === 'failed' ? (
          <p className={styles.quiet} role="alert">
            {content.error}
          </p>
        ) : content.kind === 'loading' ? null : content.value.kind === 'binary' ? (
          <p className={styles.quiet}>Binary file, not shown.</p>
        ) : content.value.kind === 'too-large' ? (
          <p className={styles.quiet}>
            Too large to show here ({Math.round(content.value.size / 1024)} KB).
          </p>
        ) : (
          file && (
            <File
              file={file}
              options={{ theme: palette.syntax, disableFileHeader: true, overflow: 'scroll' }}
            />
          )
        )}
      </div>
    </div>
  );
}

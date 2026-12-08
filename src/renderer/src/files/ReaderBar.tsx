import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ChangedFile } from '@shared/workspace';
import { StatusMark } from '../changes/ChangesView';
import styles from './FilesView.module.css';

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

interface ReaderBarProps {
  readonly path: string;
  readonly status: ChangedFile['status'] | undefined;
  /** Edits to the file that are not saved. */
  readonly unsaved?: boolean;
  /** Takes the keyboard when nothing else in the file view can. */
  readonly autoFocus?: boolean;
  readonly onBack: () => void;
  readonly onShowChange: (path: string) => void;
  /** The file's own controls, before View change. */
  readonly children?: ReactNode;
}

/** The open file's row: the way back, its path, and what can be done with it. */
export function ReaderBar(props: ReaderBarProps) {
  const { path, status } = props;
  return (
    <div className={styles.readerBar}>
      <button
        type="button"
        className={styles.back}
        aria-label="Back to files"
        title="Back to files (Esc)"
        autoFocus={props.autoFocus}
        onClick={props.onBack}
        onKeyDown={(event) => {
          if (event.key === 'Escape') props.onBack();
        }}
      >
        <ChevronLeft />
      </button>
      <span className={styles.path} title={path}>
        <span className={styles.pathFolder}>{folderOf(path)}</span>
        <span className={styles.pathName}>{nameOf(path)}</span>
        {props.unsaved && (
          <span
            className={styles.unsaved}
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes"
          />
        )}
      </span>
      {props.children}
      {status && (
        <button
          type="button"
          className={styles.showChange}
          onClick={() => {
            props.onShowChange(path);
          }}
        >
          <StatusMark status={status} />
          View change
        </button>
      )}
    </div>
  );
}

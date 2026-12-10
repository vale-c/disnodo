import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ChangedFile } from '@shared/workspace';
import { StatusMark } from '../changes/ChangesView';
import styles from './FilesView.module.css';

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

export function UnsavedDot() {
  return (
    <span
      className={styles.unsaved}
      role="img"
      aria-label="Unsaved changes"
      title="Unsaved changes"
    />
  );
}

interface ReaderBarProps {
  readonly path: string;
  readonly status: ChangedFile['status'] | undefined;
  readonly unsaved?: boolean;
  readonly autoFocus?: boolean;
  readonly onBack: () => void;
  readonly onShowChange: (path: string) => void;
  readonly children?: ReactNode;
}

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
        {props.unsaved && <UnsavedDot />}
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

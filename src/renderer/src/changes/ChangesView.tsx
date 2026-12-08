import { parsePatchFiles, type DiffLineAnnotation, type FileDiffMetadata } from '@pierre/diffs';
import { FileDiff } from '@pierre/diffs/react';
import { ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { formatReview, signature, type Review, type ReviewComment, type Side } from './review';
import type { ChangedFile, WorkspaceChanges } from '@shared/workspace';
import type { ChangesState } from './useChanges';
import styles from './ChangesView.module.css';

export type DiffStyle = 'unified' | 'split';

interface ChangesViewProps {
  readonly state: ChangesState;
  readonly diffStyle: DiffStyle;
  readonly review: Review;
  /** Sends the review to the workspace's agent; false when there is no agent to take it. */
  readonly onSend: (text: string) => boolean;
}

/** The workspace's work against its base branch: a list of files, then each file's diff. */
export function ChangesView({ state, diffStyle, review, onSend }: ChangesViewProps) {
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
  return <Changes changes={changes} diffStyle={diffStyle} review={review} onSend={onSend} />;
}

/** Lines a comment is being written on. */
interface Draft {
  readonly path: string;
  readonly side: Side;
  readonly start: number;
  readonly end: number;
}

type Note = { kind: 'comment'; comment: ReviewComment } | { kind: 'draft'; draft: Draft };

function Changes({
  changes,
  diffStyle,
  review,
  onSend,
}: {
  changes: WorkspaceChanges;
  diffStyle: DiffStyle;
  review: Review;
  onSend: (text: string) => boolean;
}) {
  const [draft, setDraft] = useState<Draft>();
  const diffs = useMemo(() => {
    const byName = new Map<string, FileDiffMetadata>();
    for (const parsed of parsePatchFiles(changes.patch)) {
      for (const file of parsed.files) byName.set(file.name, file);
    }
    return byName;
  }, [changes.patch]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const sections = useRef(new Map<string, HTMLElement>());
  const signatures = useMemo(() => {
    const byPath = new Map<string, string>();
    for (const [path, diff] of diffs) byPath.set(path, signature(JSON.stringify(diff.hunks)));
    return byPath;
  }, [diffs]);
  const comments = review.comments;

  const send = () => {
    if (comments.length === 0) return;
    if (onSend(formatReview(comments))) review.clear();
  };

  const notesFor = (path: string): DiffLineAnnotation<Note>[] => [
    ...comments
      .filter((comment) => comment.path === path)
      .map((comment) => ({
        side: comment.side,
        lineNumber: comment.end,
        metadata: { kind: 'comment' as const, comment },
      })),
    ...(draft?.path === path
      ? [{ side: draft.side, lineNumber: draft.end, metadata: { kind: 'draft' as const, draft } }]
      : []),
  ];

  const toggle = (path: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  return (
    <div className={styles.scroller}>
      {comments.length > 0 && (
        <div className={styles.reviewBar} role="region" aria-label="Review">
          <span className={styles.reviewCount}>
            {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
          </span>
          <Button variant="quiet" onClick={review.clear}>
            Discard
          </Button>
          <Button variant="primary" onClick={send}>
            Send to agent
          </Button>
        </div>
      )}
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
              {review.isReviewed(file.path, signatures.get(file.path) ?? '') && (
                <span className={styles.reviewedMark}>Reviewed</span>
              )}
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
        const fileSignature = signatures.get(file.path) ?? '';
        const reviewed = review.isReviewed(file.path, fileSignature);
        // A reviewed file folds away until it changes again or is opened.
        const open = reviewed ? collapsed.has(file.path) : !collapsed.has(file.path);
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
            <label className={styles.reviewed}>
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(event) => {
                  review.setReviewed(file.path, fileSignature, event.target.checked);
                  setCollapsed((previous) => {
                    const next = new Set(previous);
                    next.delete(file.path);
                    return next;
                  });
                }}
              />
              Reviewed
            </label>
            {open &&
              (diff && diff.hunks.length > 0 ? (
                <FileDiff<Note>
                  fileDiff={diff}
                  lineAnnotations={notesFor(file.path)}
                  renderAnnotation={(annotation) =>
                    annotation.metadata.kind === 'comment' ? (
                      <CommentNote comment={annotation.metadata.comment} onRemove={review.remove} />
                    ) : (
                      <DraftNote
                        draft={annotation.metadata.draft}
                        onCancel={() => {
                          setDraft(undefined);
                        }}
                        onSave={(text, andSend) => {
                          const made = { ...draftOf(annotation.metadata), text };
                          setDraft(undefined);
                          if (andSend) {
                            if (onSend(formatReview([...comments, { ...made, id: '' }]))) {
                              review.clear();
                            } else review.add(made);
                          } else review.add(made);
                        }}
                      />
                    )
                  }
                  options={{
                    enableGutterUtility: true,
                    enableLineSelection: true,
                    onGutterUtilityClick: (range) => {
                      const side = range.side ?? 'additions';
                      setDraft({
                        path: file.path,
                        side,
                        start: Math.min(range.start, range.end),
                        end: Math.max(range.start, range.end),
                      });
                    },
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

function CommentNote({
  comment,
  onRemove,
}: {
  comment: ReviewComment;
  onRemove: (id: string) => void;
}) {
  return (
    <div className={styles.commentBox} data-kind="comment">
      <p className={styles.noteText}>{comment.text}</p>
      <button
        type="button"
        className={styles.noteRemove}
        aria-label="Delete comment"
        onClick={() => {
          onRemove(comment.id);
        }}
      >
        Delete
      </button>
    </div>
  );
}

function DraftNote({
  draft,
  onCancel,
  onSave,
}: {
  draft: Draft;
  onCancel: () => void;
  onSave: (text: string, andSend: boolean) => void;
}) {
  const [text, setText] = useState('');
  const lines =
    draft.start === draft.end ? `line ${draft.start}` : `lines ${draft.start}–${draft.end}`;
  const save = (andSend: boolean) => {
    if (text.trim()) onSave(text.trim(), andSend);
  };
  return (
    <div className={styles.commentBox} data-kind="draft">
      <textarea
        className={styles.noteInput}
        aria-label={`Comment on ${lines}`}
        placeholder={`Comment on ${lines} for the agent`}
        value={text}
        autoFocus
        rows={2}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save(event.shiftKey);
          }
        }}
      />
      <div className={styles.noteActions}>
        <Button variant="quiet" shortcut="Esc" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          disabled={!text.trim()}
          onClick={() => {
            save(true);
          }}
        >
          Send now
        </Button>
        <Button
          variant="primary"
          shortcut="Ctrl+Enter"
          disabled={!text.trim()}
          onClick={() => {
            save(false);
          }}
        >
          Add comment
        </Button>
      </div>
    </div>
  );
}

const draftOf = (note: Note): Draft => {
  if (note.kind !== 'draft') throw new Error('Not a draft');
  return note.draft;
};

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

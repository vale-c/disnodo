import { parsePatchFiles, type DiffLineAnnotation, type FileDiffMetadata } from '@pierre/diffs';
import { usePalette } from '../theme';
import { FileDiff } from '@pierre/diffs/react';
import { ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  /** A file to scroll to, open, once its diff is on screen. */
  readonly reveal?: string | undefined;
  readonly onRevealed?: () => void;
  /** Sends the review to the workspace's agent; false when there is no agent to take it. */
  readonly onSend: (text: string) => Promise<boolean>;
  /** Puts a file back as it is on the base branch; answers Git's error when it could not. */
  readonly onDiscard: (path: string) => Promise<string | undefined>;
}

/** The workspace's work against its base branch: a list of files, then each file's diff. */
export function ChangesView(props: ChangesViewProps) {
  const { state } = props;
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
  return <Changes {...props} changes={changes} />;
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
  reveal,
  onRevealed,
  onSend,
  onDiscard,
}: ChangesViewProps & { readonly changes: WorkspaceChanges }) {
  /** The file whose discard is being asked about, and Git's refusal if it came. */
  const [discarding, setDiscarding] = useState<{ path: string; error?: string }>();
  const [draft, setDraft] = useState<Draft>();
  const { palette } = usePalette();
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

  // A file asked for from elsewhere opens, even a reviewed one, and comes into view.
  const [revealed, setRevealed] = useState<string>();
  if (reveal !== revealed) {
    setRevealed(reveal);
    if (reveal) {
      setCollapsed((previous) => {
        const next = new Set(previous);
        // A reviewed file is folded unless the set names it; any other, unless the set does.
        if (review.isReviewed(reveal, signatures.get(reveal) ?? '')) next.add(reveal);
        else next.delete(reveal);
        return next;
      });
    }
  }
  useEffect(() => {
    if (!reveal) return;
    sections.current.get(reveal)?.scrollIntoView({ block: 'start' });
    onRevealed?.();
  }, [reveal, onRevealed]);

  const send = async () => {
    if (comments.length === 0) return;
    if (await onSend(formatReview(comments))) review.clear();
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
          <Button variant="primary" onClick={() => void send()}>
            Send to agent
          </Button>
        </div>
      )}
      {/* One file's diff header already names it; the index earns its place from two. */}
      {changes.files.length > 1 && (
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
      )}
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
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.discard}
                onClick={() => {
                  setDiscarding({ path: file.path });
                }}
              >
                Discard…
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
            </div>
            {discarding?.path === file.path && (
              <div
                className={styles.confirm}
                role="alertdialog"
                aria-label={`Discard ${file.path}`}
              >
                <p>{discardQuestion(file, changes.base)}</p>
                {discarding.error && (
                  <p className={styles.confirmError} role="alert">
                    {discarding.error}
                  </p>
                )}
                <div className={styles.noteActions}>
                  <Button
                    variant="quiet"
                    shortcut="Esc"
                    autoFocus
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setDiscarding(undefined);
                    }}
                    onClick={() => {
                      setDiscarding(undefined);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      void onDiscard(file.path).then((error) => {
                        setDiscarding(error ? { path: file.path, error } : undefined);
                      });
                    }}
                  >
                    Discard changes
                  </Button>
                </div>
              </div>
            )}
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
                            void onSend(formatReview([...comments, { ...made, id: '' }])).then(
                              (sent) => {
                                if (sent) review.clear();
                                else review.add(made);
                              },
                            );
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
                    theme: palette.syntax,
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

/** What discarding a file loses and what it keeps, in a sentence. */
function discardQuestion(file: ChangedFile, base: string): string {
  const lines = [
    file.additions ? `${file.additions} added` : '',
    file.deletions ? `${file.deletions} removed` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const lost = lines ? `${lines} lines are lost` : 'its changes are lost';
  if (file.status === 'added') return `Delete ${file.path}? It is new in this work, so ${lost}.`;
  if (file.status === 'renamed') {
    return `Put ${file.path} back as ${file.oldPath ?? ''} on ${base}? The rename and ${lost}.`;
  }
  return `Put ${file.path} back as it is on ${base}? ${lost[0]?.toUpperCase() ?? ''}${lost.slice(1)}, committed or not. Other files keep their changes.`;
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

export function StatusMark({ status }: { status: ChangedFile['status'] }) {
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

import { EditorState, Text, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangedFile, FileContent, WorkspaceId } from '@shared/workspace';
import { platform } from '../platform';
import { draftOf, setDraft } from './drafts';
import {
  editorExtensions,
  type EditorHandlers,
  languageFor,
  languageSlot,
  readOnlySlot,
} from './editorSetup';
import { nameOf, ReaderBar } from './ReaderBar';
import styles from './FilesView.module.css';

type TextContent = Extract<FileContent, { kind: 'text' }>;

/** The file on disk: its text and the version a save must still find there. */
interface OnDisk {
  readonly text: string;
  readonly version: string;
}

interface FileEditorProps {
  readonly workspaceId: WorkspaceId;
  readonly path: string;
  /** The file as last read from disk; it moves on when an agent writes it. */
  readonly content: TextContent;
  readonly status: ChangedFile['status'] | undefined;
  readonly onBack: () => void;
  readonly onShowChange: (path: string) => void;
}

const saveLabel = platform === 'darwin' ? '⌘S' : 'Ctrl+S';
const api = window.disnodo.workspaces;

/**
 * One file, editable. Saving is explicit and conditional: it writes only over the version the
 * edits began from. While there are no edits, an agent's writes show as they land; once there
 * are, a write on disk stops the save and asks which text to keep.
 */
export default function FileEditor(props: FileEditorProps) {
  const { workspaceId, path, content } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  /** What the edits start from; a save compares against it. */
  const base = useRef<OnDisk>(undefined);
  /**
   * Versions a save replaced. A read that began before the save may still return one, so it is
   * ignored until a read returns the saved version; after that the same bytes are a real write.
   */
  const replaced = useRef(new Set<string>());
  const saving = useRef(false);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The disk's text, when it moved on under unsaved edits. */
  const [conflict, setConflict] = useState<OnDisk>();
  const conflictRef = useRef<OnDisk>(undefined);
  const readOnly = content.readOnly;
  const handlers = useRef<EditorHandlers>({ save: () => false, back: () => false });

  const textOf = (editor: EditorView) => editor.state.sliceDoc();
  /** Keeps the unsaved state, and the draft that outlives this editor, in step with the text. */
  const remember = (text: string) => {
    const from = base.current;
    if (!from) return;
    setUnsaved(text !== from.text);
    setDraft(workspaceId, path, { text, baseText: from.text, baseVersion: from.version });
  };
  const moveBase = (next: OnDisk) => {
    base.current = next;
  };

  const save = async () => {
    const editor = view.current;
    const from = base.current;
    if (!editor || !from || readOnly || saving.current || conflictRef.current) return;
    const text = textOf(editor);
    if (text === from.text) return;
    saving.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await api.writeFile(workspaceId, path, text, from.version);
      if (!result.ok) {
        setProblem(result.error);
        return;
      }
      if (result.value.kind === 'conflict') {
        // Someone else wrote the file first: show what is there now and let the developer choose.
        const fresh = await api.readFile(workspaceId, path);
        if (fresh.ok && fresh.value.kind === 'text') {
          setConflict({ text: fresh.value.text, version: fresh.value.version });
        } else {
          setProblem('The file changed on disk and can no longer be read here. Nothing was saved.');
        }
        return;
      }
      replaced.current.add(from.version);
      moveBase({ text, version: result.value.version });
      // A read that landed during the save may have shown this very version as someone else's.
      const saved = result.value.version;
      setConflict((shown) => (shown?.version === saved ? undefined : shown));
      remember(textOf(editor));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  // The editor's keys call the latest handlers, which close over this render.
  useLayoutEffect(() => {
    conflictRef.current = conflict;
    handlers.current = {
      save: () => {
        void save();
        return true;
      },
      back: () => {
        props.onBack();
        return true;
      },
    };
  });

  useLayoutEffect(() => {
    if (!host.current) return;
    const draft = draftOf(workspaceId, path);
    base.current = draft
      ? { text: draft.baseText, version: draft.baseVersion }
      : { text: content.text, version: content.version };
    const doc = draft?.text ?? content.text;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc,
        extensions: [
          editorExtensions(doc, content.readOnly !== null, {
            save: () => handlers.current.save(),
            back: () => handlers.current.back(),
          }),
          EditorView.contentAttributes.of({ 'aria-label': `Contents of ${nameOf(path)}` }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) remember(textOf(update.view));
          }),
        ],
      }),
    });
    view.current = editor;
    setUnsaved(draft !== undefined);
    editor.focus();
    let current = true;
    void languageFor(path).then((language) => {
      if (current) editor.dispatch({ effects: languageSlot.reconfigure(language) });
    });
    return () => {
      current = false;
      // The draft is already kept, so leaving loses nothing.
      editor.destroy();
      view.current = undefined;
    };
    // The editor is made once per file; later reads arrive through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new read of the disk: follow it when there are no edits, or hold it beside them.
  useEffect(() => {
    const editor = view.current;
    const from = base.current;
    if (!editor || !from) return;
    editor.dispatch({
      effects: readOnlySlot.reconfigure(EditorState.readOnly.of(readOnly !== null)),
    });
    if (content.version === from.version) {
      replaced.current.clear();
      return;
    }
    if (replaced.current.has(content.version)) return;
    const disk = { text: content.text, version: content.version };
    const text = textOf(editor);
    if (text === disk.text) {
      // The disk already says what the editor does.
      moveBase(disk);
      setConflict(undefined);
      remember(text);
    } else if (text === from.text) {
      moveBase(disk);
      replaceQuietly(editor, disk.text);
    } else {
      setConflict(disk);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  const keepDisk = () => {
    const editor = view.current;
    if (!editor || !conflict) return;
    moveBase(conflict);
    setConflict(undefined);
    // An ordinary edit, so undo brings the developer's text back.
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: conflict.text },
      userEvent: 'input.replace',
    });
    editor.focus();
  };
  const keepMine = () => {
    const editor = view.current;
    if (!editor || !conflict) return;
    // The next save overwrites what is on disk now, by the developer's choice.
    moveBase(conflict);
    setConflict(undefined);
    remember(textOf(editor));
    editor.focus();
  };

  return (
    <>
      <ReaderBar
        path={path}
        status={props.status}
        unsaved={unsaved}
        onBack={props.onBack}
        onShowChange={props.onShowChange}
      >
        {readOnly !== null ? (
          <span className={styles.readOnly} title={readOnly}>
            Read only
          </span>
        ) : (
          unsaved && (
            <button
              type="button"
              className={styles.save}
              title={`Save (${saveLabel})`}
              disabled={busy || conflict !== undefined}
              onClick={() => void save()}
            >
              Save
            </button>
          )
        )}
      </ReaderBar>
      {conflict && (
        <div className={styles.notice} role="alert">
          <span className={styles.noticeText}>
            {nameOf(path)} changed on disk while you were editing. Nothing was overwritten.
          </span>
          <span className={styles.noticeActions}>
            <button type="button" className={styles.noticeButton} onClick={keepDisk}>
              Use disk version
            </button>
            <button type="button" className={styles.noticeButton} onClick={keepMine}>
              Keep my edits
            </button>
          </span>
        </div>
      )}
      {problem && !conflict && (
        <div className={styles.notice} role="alert" data-tone="danger">
          <span className={styles.noticeText}>{problem}</span>
          <span className={styles.noticeActions}>
            <button
              type="button"
              className={styles.noticeButton}
              onClick={() => {
                setProblem(undefined);
              }}
            >
              Dismiss
            </button>
          </span>
        </div>
      )}
      <div ref={host} className={styles.editor} data-testid="file-editor" />
    </>
  );
}

/** Replaces only the lines that differ, outside undo, so the cursor and scroll stay put. */
function replaceQuietly(editor: EditorView, next: string): void {
  // Compared line by line, so the file's own line ending never enters the comparison.
  const now = editor.state.doc.toString();
  const target = next.replaceAll('\r\n', '\n');
  let start = 0;
  const shortest = Math.min(now.length, target.length);
  while (start < shortest && now[start] === target[start]) start += 1;
  let end = 0;
  while (end < shortest - start && now[now.length - 1 - end] === target[target.length - 1 - end]) {
    end += 1;
  }
  editor.dispatch({
    changes: {
      from: start,
      to: now.length - end,
      // Lines, not a string, so the editor keeps its own line ending whatever it is.
      insert: Text.of(target.slice(start, target.length - end).split('\n')),
    },
    annotations: Transaction.addToHistory.of(false),
  });
}

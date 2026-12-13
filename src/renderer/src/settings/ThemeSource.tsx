import { ClipboardCopy, FileUp } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  parseThemeImport,
  themeFileLimit,
  type ColourScheme,
  type ThemeFile,
} from '@shared/theme-file';
import { themePrompt } from '@shared/theme-prompt';
import type { WorkspaceId } from '@shared/workspace';
import { Button } from '../ui/Button';
import styles from './ThemePicker.module.css';

export interface ThemeEditor {
  readonly mode: 'create' | 'import' | 'edit' | 'copy';
  readonly initial?: ThemeFile;
  readonly id?: string;
}

function starter(type: ColourScheme): ThemeFile {
  return {
    name: 'My theme',
    type,
    colors:
      type === 'dark'
        ? { 'editor.background': '#171c28', 'editor.foreground': '#e6eaf2', focusBorder: '#b7aaff' }
        : {
            'editor.background': '#f5f2eb',
            'editor.foreground': '#272330',
            focusBorder: '#6343a6',
          },
  };
}

export function ThemeSource({
  mode,
  scheme,
  initial,
  workspaceId,
  onPreview,
  onCancel,
  editing,
}: {
  readonly mode: ThemeEditor['mode'];
  readonly scheme: ColourScheme;
  readonly initial: ThemeFile | undefined;
  readonly workspaceId: WorkspaceId | null;
  readonly onPreview: (file: ThemeFile) => void;
  readonly onCancel: () => void;
  readonly editing: boolean;
}) {
  const [source, setSource] = useState(() =>
    mode === 'import' ? '' : JSON.stringify(initial ?? starter(scheme), null, 2),
  );
  const [problem, setProblem] = useState('');
  const [reading, setReading] = useState(false);
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  function preview(text: string) {
    try {
      onPreview(parseThemeImport(text));
      setProblem('');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The theme could not be read.');
    }
  }

  async function chooseFile() {
    setReading(true);
    try {
      const result = await window.disnodo.settings.pickTheme(workspaceId);
      if (!result.ok) setProblem(result.error);
      else if (result.value) {
        setSource(JSON.stringify(result.value, null, 2));
        setProblem('');
        onPreview(result.value);
      }
    } catch {
      setProblem('The file could not be read. Try opening it again.');
    } finally {
      setReading(false);
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(themePrompt);
      setCopied(true);
      setProblem('');
    } catch {
      setProblem('Clipboard access is unavailable.');
    }
  }

  return (
    <div className={styles.source}>
      <div className={styles.sourceHead}>
        <label htmlFor="theme-source">{mode === 'import' ? 'Import a theme' : 'Theme JSON'}</label>
        {mode === 'import' ? (
          <Button variant="quiet" disabled={reading} onClick={() => void chooseFile()}>
            <FileUp /> Choose file…
          </Button>
        ) : (
          mode === 'create' && (
            <Button variant="quiet" onClick={() => void copyPrompt()}>
              <ClipboardCopy /> {copied ? 'Prompt copied' : 'Copy agent prompt'}
            </Button>
          )
        )}
      </div>
      <textarea
        id="theme-source"
        ref={field}
        value={source}
        disabled={reading}
        maxLength={themeFileLimit}
        aria-invalid={Boolean(problem)}
        placeholder="Paste a VS Code or Disnodo theme JSON file"
        spellCheck={false}
        onChange={(event) => {
          setSource(event.target.value);
          setProblem('');
        }}
      />
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.actions}>
        <Button variant="quiet" onClick={onCancel} disabled={reading}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            preview(source);
          }}
          disabled={!source.trim() || reading}
        >
          Preview theme
        </Button>
      </div>
    </div>
  );
}

import { ClipboardCopy, FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  parseThemeImport,
  themeFileLimit,
  type ColourScheme,
  type ThemeFile,
} from '@shared/theme-file';
import { Button } from '../ui/Button';
import styles from './ThemePicker.module.css';

const starter = (type: ColourScheme) =>
  JSON.stringify(
    {
      name: 'My theme',
      type,
      colors:
        type === 'dark'
          ? {
              'editor.background': '#171c28',
              'editor.foreground': '#e6eaf2',
              focusBorder: '#b7aaff',
            }
          : {
              'editor.background': '#f5f2eb',
              'editor.foreground': '#272330',
              focusBorder: '#6343a6',
            },
    },
    null,
    2,
  );

const agentPrompt = `Design a custom colour theme for Disnodo using a self-contained VS Code colour-theme JSON file.
Ask me what mood or references I want. Give the theme a name and a type of light or dark.
Use hex colours. Include editor.background, editor.foreground, sideBar.background, focusBorder,
descriptionForeground, panel.border, gitDecoration.addedResourceForeground and
gitDecoration.deletedResourceForeground. Include terminal.background, terminal.foreground
and the 16 terminal.ansi colours (including Bright). Use inline TextMate tokenColors for
comments, strings, keywords, constants, functions and types. Keep body text and syntax readable
against the editor, sidebar and diff backgrounds. Output a single .json file with no includes.
I'll preview it in Disnodo under Settings → Appearance → Import.`;

export function ThemeSource({
  mode,
  scheme,
  onPreview,
  onCancel,
}: {
  readonly mode: 'create' | 'import';
  readonly scheme: ColourScheme;
  readonly onPreview: (file: ThemeFile) => void;
  readonly onCancel: () => void;
}) {
  const [source, setSource] = useState(() => (mode === 'create' ? starter(scheme) : ''));
  const [filename, setFilename] = useState<string>();
  const [problem, setProblem] = useState('');
  const [reading, setReading] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function preview(text: string, name?: string) {
    try {
      onPreview(parseThemeImport(text, name));
      setProblem('');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The theme could not be read.');
    }
  }

  async function read(file: File | undefined) {
    if (!file) return;
    if (file.size > themeFileLimit) {
      setProblem('Choose a theme file under 256 KB.');
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      setFilename(file.name);
      setSource(text);
      preview(text, file.name);
    } catch {
      setProblem('The file could not be read. Try opening it again.');
    } finally {
      setReading(false);
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(agentPrompt);
      setCopied(true);
      setProblem('');
    } catch {
      setProblem('Clipboard access is unavailable.');
    }
  }

  return (
    <div className={styles.source}>
      <div className={styles.sourceHead}>
        <label htmlFor="theme-source">
          {mode === 'create' ? 'Create a theme' : 'Import a theme'}
        </label>
        {mode === 'create' ? (
          <Button variant="quiet" onClick={() => void copyPrompt()}>
            <ClipboardCopy /> {copied ? 'Prompt copied' : 'Copy prompt for an agent'}
          </Button>
        ) : (
          <Button variant="quiet" disabled={reading} onClick={() => input.current?.click()}>
            <FileUp /> Choose file…
          </Button>
        )}
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,.jsonc,application/json"
          aria-label="Theme file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void read(file);
          }}
        />
      </div>
      <textarea
        id="theme-source"
        value={source}
        disabled={reading}
        maxLength={themeFileLimit}
        aria-invalid={Boolean(problem)}
        placeholder="Paste a VS Code colour theme or Disnodo theme JSON"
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
            preview(source, filename);
          }}
          disabled={!source.trim() || reading}
        >
          Preview theme
        </Button>
      </div>
    </div>
  );
}

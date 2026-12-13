import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { hexColour } from '@shared/theme-colour';
import { accentNames, isCustomAccent, withAccent, type Accent, type Palette } from '@shared/themes';
import { IconButton } from '../ui/IconButton';
import styles from './ThemePicker.module.css';

export function AccentField({
  palette,
  accent,
  onChange,
  disabled,
}: {
  palette: Palette;
  accent: Accent;
  onChange: (accent: Accent) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState<string>();
  const authored = isCustomAccent(accent) ? accent : withAccent(palette, accent).accent;
  const parse = (input: string) => {
    const value = hexColour(input.trim().replace(/^#?/, '#'));
    return value && isCustomAccent(value) ? value : undefined;
  };
  return (
    <div className={styles.accentRow}>
      <span className={styles.accentLabel}>Accent</span>
      <div className={styles.tools} role="group" aria-label="Accent">
        {accentNames.slice(1).map((name) => (
          <button
            type="button"
            className={styles.swatch}
            key={name}
            aria-label={name}
            title={name}
            aria-pressed={accent === name}
            disabled={disabled}
            style={{ background: withAccent(palette, name).accent }}
            onClick={() => {
              onChange(name);
            }}
          />
        ))}
        <input
          type="color"
          className={styles.colourPicker}
          aria-label="Pick custom accent"
          value={authored}
          disabled={disabled}
          onChange={(event) => {
            const value = event.target.value;
            if (isCustomAccent(value)) onChange(value);
          }}
        />
        <input
          type="text"
          className={styles.hexInput}
          aria-label="Accent hex colour"
          value={text ?? authored}
          maxLength={7}
          spellCheck={false}
          disabled={disabled}
          aria-invalid={text !== undefined && !parse(text)}
          onBlur={() => {
            setText(undefined);
          }}
          onChange={(event) => {
            const value = event.target.value;
            setText(value);
            const colour = parse(value);
            if (colour && value.replace(/^#/, '').length === 6) onChange(colour);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || text === undefined) return;
            const colour = parse(text);
            if (colour) {
              onChange(colour);
              setText(undefined);
            }
          }}
        />
        <IconButton
          label="Restore theme accent"
          disabled={disabled || accent === 'theme'}
          onClick={() => {
            onChange('theme');
          }}
        >
          <RotateCcw />
        </IconButton>
      </div>
    </div>
  );
}

import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fontFamilyFor, isFontName, monoFonts, uiFonts } from '@shared/appearance-fonts';
import { monoSizeRange, uiSizeRange, type Appearance } from '@shared/appearance';
import { useFontFallback } from '../theme';
import { Select } from '../ui/Select';
import { ArtworkSettings } from './ArtworkSettings';
import { Row, Segmented } from './controls';
import styles from './SettingsDialog.module.css';

export function InterfaceSettings({
  appearance,
  onChange,
}: {
  appearance: Appearance;
  onChange: (change: Partial<Appearance>) => void;
}) {
  const uiFallback = useFontFallback('font-ui');
  const monoFallback = useFontFallback('font-mono');
  return (
    <>
      <h3 className={styles.groupTitle}>Typography</h3>
      <Row
        label="Interface font"
        hint={uiFallback && <span role="status">Using {uiFallback} for standard text.</span>}
      >
        <div className={styles.fontPair}>
          <FontField
            label="Interface font"
            value={appearance.uiFont}
            fonts={uiFonts}
            onChange={(uiFont) => {
              onChange({ uiFont });
            }}
          />
          <SizeStepper
            label="Interface text size"
            value={appearance.uiSize}
            range={uiSizeRange}
            onChange={(uiSize) => {
              onChange({ uiSize });
            }}
          />
        </div>
      </Row>
      <Row
        label="Code font"
        hint={
          monoFallback ? (
            <span role="status">Using {monoFallback} for standard text.</span>
          ) : (
            'The terminal, diffs and editor.'
          )
        }
      >
        <div className={styles.fontPair}>
          <FontField
            label="Code font"
            value={appearance.monoFont}
            fonts={monoFonts}
            onChange={(monoFont) => {
              onChange({ monoFont });
            }}
          />
          <SizeStepper
            label="Code font size"
            value={appearance.monoSize}
            range={monoSizeRange}
            onChange={(monoSize) => {
              onChange({ monoSize });
            }}
          />
        </div>
      </Row>
      <h3 className={styles.groupTitle}>Layout</h3>
      <Row label="Density">
        <Segmented
          label="Density"
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'cozy', label: 'Cozy' },
          ]}
          value={appearance.density}
          onChange={(density) => {
            onChange({ density });
          }}
        />
      </Row>
      <h3 className={styles.groupTitle}>New task artwork</h3>
      <ArtworkSettings
        artwork={appearance.artwork}
        onChange={(artwork) => {
          onChange({ artwork });
        }}
      />
    </>
  );
}

function SizeStepper(props: {
  label: string;
  value: number;
  range: { readonly min: number; readonly max: number };
  onChange: (size: number) => void;
}) {
  const { label, value, range, onChange } = props;
  const step = (by: number) => {
    const next = Math.min(range.max, Math.max(range.min, value + by));
    if (next !== value) onChange(next);
  };
  return (
    <div
      className={styles.stepper}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuetext={`${value} pixels`}
      onKeyDown={(event) => {
        const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
        if (by === undefined) return;
        event.preventDefault();
        step(by);
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Smaller ${label.toLowerCase()}`}
        disabled={value <= range.min}
        onClick={() => {
          step(-1);
        }}
      >
        <Minus aria-hidden />
      </button>
      <span className={styles.stepperValue}>{value}</span>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Larger ${label.toLowerCase()}`}
        disabled={value >= range.max}
        onClick={() => {
          step(1);
        }}
      >
        <Plus aria-hidden />
      </button>
    </div>
  );
}

const otherFont = ':other\n';

function FontField(props: {
  label: string;
  value: string;
  fonts: readonly { readonly name: string; readonly label: string; readonly family: string }[];
  onChange: (font: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // Wait for the closing list to hand focus back, or it takes the focus away again.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => field.current?.focus(), 30);
    return () => {
      clearTimeout(timer);
    };
  }, [typing]);
  const shipped = props.fonts.some((font) => font.name === props.value);
  if (typing) {
    const commit = () => {
      const font = draft.trim();
      if (font && !isFontName(font)) {
        setInvalid(true);
        return;
      }
      if (font && font !== props.value) props.onChange(font);
      setTyping(false);
    };
    return (
      <div>
        <input
          ref={field}
          className={styles.input}
          aria-label={`${props.label}, an installed family`}
          aria-invalid={invalid || undefined}
          placeholder="Installed family name"
          spellCheck={false}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
            if (event.key === 'Escape') {
              event.stopPropagation();
              setTyping(false);
            }
          }}
        />
        {invalid && (
          <div className={styles.hint} role="status">
            Use 1–80 printable characters.
          </div>
        )}
      </div>
    );
  }
  return (
    <Select
      label={props.label}
      value={props.value}
      options={[
        ...props.fonts.map((font) => ({ value: font.name, label: font.label, font: font.family })),
        ...(shipped
          ? []
          : [{ value: props.value, label: props.value, font: fontFamilyFor(props.value) }]),
        { value: otherFont, label: 'Other installed font…' },
      ]}
      onChange={(font) => {
        if (font === otherFont) {
          setDraft(shipped ? '' : props.value);
          setInvalid(false);
          setTyping(true);
        } else props.onChange(font);
      }}
    />
  );
}

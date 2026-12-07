import { CornerUpLeft } from 'lucide-react';
import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { DocketPart } from '../workspace/docket';
import { needGlyphs } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import styles from './RequestButtons.module.css';

interface RequestButtonProps {
  /** The chord, written for this platform. */
  readonly shortcut: string | undefined;
  readonly onPress: () => void;
  /** Called when the button goes away while it holds focus, so focus is not left to the page. */
  readonly onHandOffFocus: () => void;
}

/** Removing the focused element sends focus to the page. Hand it on while the element is still there. */
function useHandOffFocus(onHandOff: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  const handOff = useEffectEvent(onHandOff);
  useLayoutEffect(
    () => () => {
      if (ref.current && ref.current === document.activeElement) handOff();
    },
    [],
  );
  return ref;
}

/** The title is the accessible name and the chord, as an icon button writes it. */
const titled = (name: string, shortcut: string | undefined) =>
  shortcut ? `${name} (${shortcut})` : name;

/** How many requests wait, and the way to the next one. Drawn only while some do. */
export function DocketButton({
  parts,
  shortcut,
  onPress,
  onHandOffFocus,
}: RequestButtonProps & { readonly parts: readonly DocketPart[] }) {
  const ref = useHandOffFocus(onHandOffFocus);
  const name = `Next request: ${parts.map(({ count, word }) => `${count} ${word}`).join(', ')}`;
  return (
    <button
      ref={ref}
      type="button"
      className={styles.docket}
      aria-label={name}
      title={titled(name, shortcut)}
      onClick={() => {
        // With no terminal to take focus, it goes to the page, not back to this button.
        ref.current?.blur();
        onPress();
      }}
    >
      {parts.map(({ level, count, word }) => (
        <span key={level} className={styles.part}>
          <Glyph state={level === 'later' ? 'later' : needGlyphs[level]} />
          <span className={styles.count}>{count}</span> <span className={styles.word}>{word}</span>
        </span>
      ))}
    </button>
  );
}

/** Returns to where Next first left from, named by that place. */
export function BackButton({
  name,
  shortcut,
  onPress,
  onHandOffFocus,
}: RequestButtonProps & { readonly name: string }) {
  const ref = useHandOffFocus(onHandOffFocus);
  const label = `Back to ${name}`;
  return (
    <button
      ref={ref}
      type="button"
      className={styles.back}
      aria-label={label}
      title={titled(label, shortcut)}
      onClick={() => {
        ref.current?.blur();
        onPress();
      }}
    >
      <CornerUpLeft />
      <span className={styles.backName}>{name}</span>
    </button>
  );
}

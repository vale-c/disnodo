import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { DocketCount } from '../workspace/docket';
import { needGlyphs } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import styles from './RequestButtons.module.css';

interface RequestButtonProps {
  readonly shortcut: string | undefined;
  readonly onPress: () => void;
  readonly onHandOffFocus: () => void;
}

/** Removing the focused element drops focus to the page; hand it on while the element is still there. */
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

const titled = (name: string, shortcut: string | undefined) =>
  shortcut ? `${name} (${shortcut})` : name;

const words = { blocked: 'waiting', ready: 'ready' } as const;

export function DocketButton({
  docket: { level, count },
  shortcut,
  onPress,
  onHandOffFocus,
}: RequestButtonProps & { readonly docket: DocketCount }) {
  const ref = useHandOffFocus(onHandOffFocus);
  const word = words[level];
  const name = `Next request: ${count} ${word}`;
  return (
    <button
      ref={ref}
      type="button"
      className={styles.docket}
      aria-label={name}
      title={titled(name, shortcut)}
      onClick={onPress}
    >
      <span className={styles.part} data-part={level}>
        <Glyph state={needGlyphs[level]} />
        <span className={styles.count}>{count}</span> <span className={styles.word}>{word}</span>
      </span>
    </button>
  );
}

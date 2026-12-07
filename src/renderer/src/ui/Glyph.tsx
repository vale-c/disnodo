import styles from './Glyph.module.css';

/**
 * The state vocabulary shared by every surface. Each state has its own shape,
 * so it reads without colour; colour only reinforces it.
 */
export type GlyphState =
  | 'live'
  | 'active'
  /** A request that blocks an agent: a filled diamond. */
  | 'attention'
  | 'success'
  | 'failure'
  | 'idle'
  | 'unknown'
  /** An agent waits on the user. */
  | 'paused'
  /** A program says it works and has printed nothing for a long while. */
  | 'quiet'
  /** Something to look at, from the ready level: a hollow diamond. */
  | 'need-ready'
  /** A report nothing confirms: a dashed hollow diamond. */
  | 'need-claim';

interface GlyphProps {
  readonly state: GlyphState;
  /** Accessible name; omit when adjacent text already states it. */
  readonly label?: string;
}

export function Glyph({ state, label }: GlyphProps) {
  return (
    <svg
      className={styles.glyph}
      data-state={state}
      viewBox="0 0 12 12"
      width="12"
      height="12"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {shapes[state]}
    </svg>
  );
}

const diamond = {
  x: 2.9,
  y: 2.9,
  width: 6.2,
  height: 6.2,
  rx: 0.8,
  transform: 'rotate(45 6 6)',
};

const shapes: Record<GlyphState, React.ReactNode> = {
  live: <circle cx="6" cy="6" r="3" />,
  active: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle className={styles.halo} cx="6" cy="6" r="5.25" />
    </>
  ),
  attention: <rect x="2.6" y="2.6" width="6.8" height="6.8" rx="1" transform="rotate(45 6 6)" />,
  success: <path className={styles.stroke} d="M2.75 6.25 5 8.5l4.25-5" />,
  failure: <path className={styles.stroke} d="m3.25 3.25 5.5 5.5m0-5.5-5.5 5.5" />,
  idle: <circle className={styles.ring} cx="6" cy="6" r="3.25" />,
  unknown: <circle className={`${styles.ring} ${styles.dashed}`} cx="6" cy="6" r="3.75" />,
  paused: (
    <>
      <rect x="3" y="2.75" width="2.1" height="6.5" rx="0.6" />
      <rect x="6.9" y="2.75" width="2.1" height="6.5" rx="0.6" />
    </>
  ),
  quiet: (
    <>
      <circle className={styles.ring} cx="6" cy="6" r="4" />
      <path className={styles.hand} d="M6 3.7V6l1.6 1" />
    </>
  ),
  'need-ready': <rect className={styles.outline} {...diamond} />,
  // A path length of 12 with dashes of 2 and 1 puts one gap on each side.
  'need-claim': (
    <rect className={styles.outline} {...diamond} pathLength={12} strokeDasharray="2 1" />
  ),
};

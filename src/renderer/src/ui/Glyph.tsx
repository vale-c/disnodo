import styles from './Glyph.module.css';

/** Each state has its own shape, so it reads without colour. */
export type GlyphState =
  | 'live'
  | 'active'
  | 'attention'
  | 'success'
  | 'failure'
  | 'idle'
  | 'unknown'
  | 'paused'
  | 'need-ready';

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

const frames = 8;

/** One of two threads that cross while work runs: eight frames of 12px, side by side. */
function thread(side: 1 | -1): string {
  let path = '';
  for (let frame = 0; frame < frames; frame++)
    for (let x = 0; x < 12; x++) {
      const turn = (x / 16 + (frame + 1) / frames) * Math.PI * 2;
      path += `M${frame * 12 + x} ${Math.round(4.5 + side * 4 * Math.sin(turn))}h1v3h-1z`;
    }
  return path;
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
    <g className={styles.threads} shapeRendering="crispEdges">
      <path className={styles.behind} d={thread(-1)} />
      <path d={thread(1)} />
    </g>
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
  'need-ready': <rect className={styles.outline} {...diamond} />,
};

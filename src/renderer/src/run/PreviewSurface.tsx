import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  frameViewport,
  type PreviewState,
  type Viewport,
  type ViewportFrame,
} from '@shared/preview';
import { Button } from '../ui/Button';
import styles from './RunPane.module.css';

interface PreviewSurfaceProps {
  readonly state: PreviewState | null | undefined;
  /** Under a `partial` overlay the native view steps aside and a still image stands in. */
  readonly overlay: Overlay;
  readonly viewport: Viewport;
  readonly onFrame: (frame: ViewportFrame | undefined) => void;
  readonly onShowOutput: () => void;
}

export type Overlay = 'none' | 'partial';

/** The page is a native view drawn over this element, kept aligned with it here. */
export function PreviewSurface({
  state,
  overlay,
  viewport,
  onFrame,
  onShowOutput,
}: PreviewSurfaceProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [frame, setFrame] = useState<ViewportFrame>();
  const showsPage = Boolean(state?.target) && !state?.error;
  const api = window.disnodo.preview;

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !showsPage || overlay !== 'none') return;
    const report = () => {
      const rect = surface.getBoundingClientRect();
      const next =
        rect.width >= 1 && rect.height >= 1
          ? frameViewport(
              { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
              viewport,
            )
          : undefined;
      api.setBounds(next?.bounds ?? null);
      setFrame(
        next && {
          ...next,
          bounds: { ...next.bounds, x: next.bounds.x - rect.x, y: next.bounds.y - rect.y },
        },
      );
    };
    const observer = new ResizeObserver(report);
    observer.observe(surface);
    observer.observe(document.body);
    report();
    const clearSnapshot = requestAnimationFrame(() => {
      setSnapshot(null);
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(clearSnapshot);
    };
  }, [api, showsPage, overlay, viewport]);

  useEffect(() => {
    if (overlay !== 'partial' || !showsPage) return;
    let current = true;
    void api.capture().then((image) => {
      if (!current) return;
      setSnapshot(image);
      api.setBounds(null);
    });
    return () => {
      current = false;
    };
  }, [api, overlay, showsPage]);

  useEffect(() => {
    if (!showsPage) api.setBounds(null);
  }, [api, showsPage]);

  useEffect(
    () => () => {
      api.setBounds(null);
    },
    [api],
  );

  useEffect(() => {
    onFrame(frame);
  }, [frame, onFrame]);

  const framed = frame && frame.bounds.x >= 1 ? frame.bounds : undefined;

  return (
    <div
      ref={surfaceRef}
      className={styles.surface}
      data-testid="preview-surface"
      data-framed={framed ? '' : undefined}
    >
      {framed && (
        <div className={styles.viewportEdge} style={{ left: framed.x, width: framed.width }} />
      )}
      {snapshot && (
        <img
          className={styles.snapshot}
          src={snapshot}
          alt=""
          style={frame && { left: frame.bounds.x, width: frame.bounds.width, right: 'auto' }}
        />
      )}
      {state?.error && (
        <div className={styles.status} role="alert">
          <p className={styles.headline}>The page failed to load</p>
          <p className={styles.detail}>{state.error}</p>
          <div className={styles.actions}>
            <Button onClick={() => void api.reload()}>Try again</Button>
            <Button onClick={onShowOutput}>Show logs</Button>
          </div>
        </div>
      )}
    </div>
  );
}

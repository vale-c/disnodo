import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PreviewState } from '@shared/preview';
import { Button } from '../ui/Button';
import styles from './RunPane.module.css';

interface PreviewSurfaceProps {
  readonly state: PreviewState | null | undefined;
  /**
   * What lies over the pane, for which the native view must step aside. Under a `partial`
   * overlay a still image stands in for the page. A `full` one hides the page at once.
   */
  readonly overlay: Overlay;
  /** Shows the service's output, where a server usually prints its address. */
  readonly onShowOutput: () => void;
}

export type Overlay = 'none' | 'partial' | 'full';

/**
 * The service's page. The page itself is a native view the runtime draws
 * over this element; the surface keeps it aligned and swaps in a still image
 * whenever an overlay needs the space.
 */
export function PreviewSurface({ state, overlay, onShowOutput }: PreviewSurfaceProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const showsPage = Boolean(state?.target) && !state?.error;
  const api = window.disnodo.preview;

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !showsPage || overlay !== 'none') return;
    const report = () => {
      const rect = surface.getBoundingClientRect();
      api.setBounds(
        rect.width >= 1 && rect.height >= 1
          ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
          : null,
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
  }, [api, showsPage, overlay]);

  // Before the frame that covers the page is painted: the native view draws over everything.
  useLayoutEffect(() => {
    if (overlay === 'full') api.setBounds(null);
  }, [api, overlay]);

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

  return (
    <div ref={surfaceRef} className={styles.surface} data-testid="preview-surface">
      {snapshot && <img className={styles.snapshot} src={snapshot} alt="" />}
      {state?.error && (
        <div className={styles.status} role="alert">
          <p className={styles.headline}>The page failed to load</p>
          <p className={styles.detail}>{state.error}</p>
          <div className={styles.actions}>
            <Button onClick={() => void api.reload()}>Try again</Button>
            <Button onClick={onShowOutput}>Show output</Button>
          </div>
        </div>
      )}
    </div>
  );
}

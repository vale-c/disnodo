import { Bug, PanelRightClose, RotateCw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PreviewState } from '@shared/preview';
import { shortcutLabel } from '../platform';
import { Glyph, type GlyphState } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import styles from './PreviewPane.module.css';

interface PreviewPaneProps {
  readonly state: PreviewState | null | undefined;
  /** An overlay covers the pane; the native view must step aside for it. */
  readonly obscured: boolean;
  readonly onCollapse: () => void;
}

function previewGlyph(state: PreviewState | null | undefined): {
  glyph: GlyphState;
  label: string;
} {
  if (!state?.target) return { glyph: 'idle', label: 'No service' };
  if (state.error) return { glyph: 'failure', label: 'Failed to load' };
  if (state.loading) return { glyph: 'active', label: 'Loading' };
  return { glyph: 'live', label: 'Loaded' };
}

/** "127.0.0.1:5173/settings" from a full URL. */
function displayUrl(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname === '/' ? '' : parsed.pathname;
  return `${parsed.host}${path}${parsed.search}`;
}

/**
 * The running service's page. The page itself is a native view the runtime
 * draws over `surface`; this pane keeps it aligned and swaps in a still image
 * whenever an overlay needs the space.
 */
export function PreviewPane({ state, obscured, onCollapse }: PreviewPaneProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const showsPage = Boolean(state?.target) && !state?.error;
  const api = window.disnodo.preview;

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !showsPage || obscured) return;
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
  }, [api, showsPage, obscured]);

  useEffect(() => {
    if (!obscured || !showsPage) return;
    let current = true;
    void api.capture().then((image) => {
      if (!current) return;
      setSnapshot(image);
      api.setBounds(null);
    });
    return () => {
      current = false;
    };
  }, [api, obscured, showsPage]);

  useEffect(() => {
    if (!showsPage) api.setBounds(null);
  }, [api, showsPage]);

  useEffect(
    () => () => {
      api.setBounds(null);
    },
    [api],
  );

  const { glyph, label } = previewGlyph(state);
  const url = state?.url ?? state?.target;

  return (
    <section className={styles.pane} aria-label="Preview">
      <header className={styles.toolbar}>
        <Glyph state={glyph} label={label} />
        <span className={styles.address} title={url ?? undefined}>
          {url ? displayUrl(url) : 'Preview'}
        </span>
        <IconButton
          label="Reload preview"
          shortcut={shortcutLabel('preview.reload')}
          disabled={!state?.target}
          onClick={() => void api.reload()}
        >
          <RotateCw />
        </IconButton>
        <IconButton
          label="Preview developer tools"
          disabled={!showsPage}
          onClick={() => void api.toggleDevTools()}
        >
          <Bug />
        </IconButton>
        <IconButton
          label="Hide preview"
          shortcut={shortcutLabel('preview.toggle')}
          onClick={onCollapse}
        >
          <PanelRightClose />
        </IconButton>
      </header>
      <div ref={surfaceRef} className={styles.surface} data-testid="preview-surface">
        {snapshot && <img className={styles.snapshot} src={snapshot} alt="" />}
        {!state?.target && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>No service to preview</p>
            <p className={styles.emptyBody}>
              When this workspace runs a development server, its page appears here.
            </p>
          </div>
        )}
        {state?.error && (
          <div className={styles.empty} role="alert">
            <p className={styles.emptyTitle}>The page failed to load</p>
            <p className={styles.emptyBody}>{state.error}</p>
            <button type="button" className={styles.retry} onClick={() => void api.reload()}>
              Try again
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

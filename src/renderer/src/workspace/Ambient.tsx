import { useEffect, useRef, type RefObject } from 'react';
import type { TaskArtwork } from '@shared/task-artwork';
import { useColorScheme, usePalette } from '../theme';
import { mountArtwork } from './mount-artwork';
import styles from './Ambient.module.css';

export function Ambient({
  scene,
  around,
  preview = false,
}: {
  readonly scene: Exclude<TaskArtwork, 'off'>;
  readonly around: RefObject<HTMLElement | null>;
  readonly preview?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { palette } = usePalette();
  const scheme = useColorScheme();
  const ink = palette.fg;
  const accent = palette.accent;
  const paint = useRef<ReturnType<typeof mountArtwork>>(undefined);

  useEffect(() => {
    const element = canvas.current;
    const clearing = around.current;
    if (!element || !clearing) return;
    const artwork = mountArtwork(element, clearing, scene, preview);
    paint.current = artwork;
    return () => {
      paint.current = undefined;
      artwork?.dispose();
    };
  }, [around, preview, scene]);

  useEffect(() => {
    paint.current?.setColors(ink, accent);
  }, [around, preview, scene, ink, accent]);

  return (
    <canvas
      ref={canvas}
      className={styles.canvas}
      data-artwork={scene}
      data-scheme={scheme}
      aria-hidden
    />
  );
}

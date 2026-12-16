import { useEffect, useRef, type RefObject } from 'react';
import type { Artwork } from '@shared/artwork';
import { usePalette } from '../theme';
import { mountArtwork } from './mount-artwork';
import styles from './Ambient.module.css';

const mostTasks = 8;

/** The project's threads, with one bright thread for each open task and one for the next. */
export function Ambient({
  artwork,
  project,
  openTasks,
  around,
  preview = false,
}: {
  readonly artwork: Artwork;
  readonly project: string;
  readonly openTasks: number;
  readonly around: RefObject<HTMLElement | null>;
  readonly preview?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { palette } = usePalette();
  const mounted = useRef<ReturnType<typeof mountArtwork>>(undefined);
  const tasks = Math.min(mostTasks, openTasks + 1);
  const off = artwork.form === 'off';

  useEffect(() => {
    const element = canvas.current;
    const clearing = around.current;
    if (!element || !clearing) return;
    const drawing = mountArtwork(element, clearing, preview);
    mounted.current = drawing;
    return () => {
      mounted.current = undefined;
      drawing?.dispose();
    };
  }, [around, preview, off]);

  useEffect(() => {
    const { form } = artwork;
    if (form === 'off') return;
    const { fg: ink, accent, blue, magenta, red, orange, green, cyan } = palette;
    const hues = [red, orange, green, cyan, blue, magenta];
    mounted.current?.show({
      ...artwork,
      form,
      project,
      tasks,
      ink,
      accent,
      hues,
    });
  }, [around, preview, artwork, project, tasks, palette]);

  if (off) return null;
  return (
    <canvas
      ref={canvas}
      className={styles.canvas}
      data-artwork={artwork.form}
      data-texture={artwork.texture}
      data-tasks={tasks}
      aria-hidden
    />
  );
}

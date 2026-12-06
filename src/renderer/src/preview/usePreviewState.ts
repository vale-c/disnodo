import { useEffect, useState } from 'react';
import type { PreviewState } from '@shared/preview';

/** The window's preview state, re-queried whenever the runtime reports a change. */
export function usePreviewState(): PreviewState | null | undefined {
  const [state, setState] = useState<PreviewState | null>();

  useEffect(() => {
    let current = true;
    const refresh = () => {
      void window.disnodo.preview.state().then((next) => {
        if (current) setState(next);
      });
    };
    const stop = window.disnodo.preview.onChanged(refresh);
    refresh();
    return () => {
      current = false;
      stop();
    };
  }, []);

  return state;
}

import { useEffect, useState } from 'react';
import type { RowAction } from '../ui/RowMenu';

interface Notice {
  readonly tone: 'failure' | 'done';
  readonly text: string;
  readonly action?: RowAction;
  readonly lasting?: true;
}

export function useNotice() {
  const [notice, setNotice] = useState<Notice>();
  useEffect(() => {
    if (!notice) return;
    const confirms = notice.tone === 'done' && !notice.action && !notice.lasting;
    const timer = setTimeout(
      () => {
        setNotice(undefined);
      },
      confirms ? 2_500 : 8_000,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);
  return [notice, setNotice] as const;
}

export function backgroundTaskNotice(name: string, open: (() => void) | undefined) {
  return {
    tone: 'done' as const,
    text: `Started ${name} in the background.`,
    ...(open && { action: { id: 'open', title: 'Open', run: open } }),
  };
}

import { useEffect, useState } from 'react';
import type { TerminalSessionInfo } from '@shared/terminal';

/**
 * The runtime's session list, re-queried whenever the runtime reports a
 * change. `undefined` until the first answer arrives.
 */
export function useTerminalSessions(): readonly TerminalSessionInfo[] | undefined {
  const [sessions, setSessions] = useState<readonly TerminalSessionInfo[]>();

  useEffect(() => {
    let current = true;
    const refresh = () => {
      void window.disnodo.terminal.list().then((list) => {
        if (current) setSessions(list);
      });
    };
    const stop = window.disnodo.terminal.onChanged(refresh);
    refresh();
    return () => {
      current = false;
      stop();
    };
  }, []);

  return sessions;
}

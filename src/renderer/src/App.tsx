import { useEffect } from 'react';
import { TerminalView } from './terminal/TerminalView';
import { useTerminalSessions } from './terminal/useTerminalSessions';

/** sessionStorage survives reloads, so a reload never starts another shell. */
const startedKey = 'disnodo:started-initial-terminal';

export function App() {
  const sessions = useTerminalSessions();

  useEffect(() => {
    if (!sessions || sessions.length > 0 || sessionStorage.getItem(startedKey)) return;
    sessionStorage.setItem(startedKey, '1');
    void window.disnodo.terminal.create({ size: { cols: 80, rows: 24 } });
  }, [sessions]);

  const session = sessions?.[0];
  return (
    <main style={{ height: '100%' }}>
      {session && <TerminalView sessionId={session.id} focused />}
    </main>
  );
}

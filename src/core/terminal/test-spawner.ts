import type { SessionSpawner } from './terminal-host';
import { TerminalSession } from './terminal-session';

/** For tests: runs sessions in this process, as the session runtime does in its own. */
export const spawnHere: SessionSpawner = (id, spec, size, onChange) =>
  Promise.resolve(new TerminalSession(id, spec, size, onChange));

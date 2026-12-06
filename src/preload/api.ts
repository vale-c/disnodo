import type { CreateTerminalRequest } from '../shared/ipc';
import type {
  TerminalEvent,
  TerminalSessionId,
  TerminalSessionInfo,
  TerminalSize,
} from '../shared/terminal';

export interface TerminalApi {
  create(request: CreateTerminalRequest): Promise<TerminalSessionInfo>;
  list(): Promise<TerminalSessionInfo[]>;
  /** Starts the session's event stream; the first event is a `reset`. */
  attach(id: TerminalSessionId): Promise<void>;
  detach(id: TerminalSessionId): Promise<void>;
  input(id: TerminalSessionId, data: string): void;
  resize(id: TerminalSessionId, size: TerminalSize): void;
  /** Acknowledges output the terminal has finished parsing. */
  ack(id: TerminalSessionId, chars: number): void;
  kill(id: TerminalSessionId): Promise<void>;
  close(id: TerminalSessionId): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
  /** The session list changed; query it again. */
  onChanged(listener: () => void): () => void;
}

/** The narrow API the preload script exposes to the renderer as `window.disnodo`. */
export interface DisnodoApi {
  readonly platform: 'darwin' | 'linux' | 'win32' | 'other';
  readonly terminal: TerminalApi;
}

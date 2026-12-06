import type { CreateTerminalRequest, WorkspaceSummary } from '../shared/ipc';
import type { CommandId, Platform } from '../shared/keymap';
import type { PreviewBounds, PreviewState } from '../shared/preview';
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
  /** Raw bytes as one character each, e.g. legacy mouse reports xterm emits as binary. */
  inputBinary(id: TerminalSessionId, data: string): void;
  resize(id: TerminalSessionId, size: TerminalSize): void;
  /** Acknowledges output the terminal has finished parsing. */
  ack(id: TerminalSessionId, chars: number): void;
  kill(id: TerminalSessionId): Promise<void>;
  /** Closes the session; false when the user chose to keep a running job. */
  close(id: TerminalSessionId): Promise<boolean>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
  /** The session list changed; query it again. */
  onChanged(listener: () => void): () => void;
}

export interface PreviewApi {
  state(): Promise<PreviewState | null>;
  /** Places the native preview over this rectangle; null hides it. */
  setBounds(bounds: PreviewBounds | null): void;
  /** A still image of the visible page as a data URL, or null. */
  capture(): Promise<string | null>;
  reload(): Promise<void>;
  toggleDevTools(): Promise<void>;
  onChanged(listener: () => void): () => void;
}

/** The narrow API the preload script exposes to the renderer as `window.disnodo`. */
export interface DisnodoApi {
  readonly platform: Platform;
  readonly terminal: TerminalApi;
  readonly preview: PreviewApi;
  workspace(): Promise<WorkspaceSummary>;
  toggleDevTools(): Promise<void>;
  /** Commands triggered by shortcuts pressed while a native view had focus. */
  onCommand(listener: (command: CommandId) => void): () => void;
}

import type { TerminalSize } from './terminal';

/** Every IPC channel between the renderer and the desktop runtime. */
export const channels = {
  terminalCreate: 'terminal:create',
  terminalList: 'terminal:list',
  terminalAttach: 'terminal:attach',
  terminalDetach: 'terminal:detach',
  terminalInput: 'terminal:input',
  terminalResize: 'terminal:resize',
  terminalAck: 'terminal:ack',
  terminalKill: 'terminal:kill',
  terminalClose: 'terminal:close',
  /** Runtime → renderer: ordered output for attached sessions. */
  terminalEvent: 'terminal:event',
  /** Runtime → renderer: the session list changed; query it again. */
  terminalChanged: 'terminal:changed',
} as const;

export interface CreateTerminalRequest {
  readonly size: TerminalSize;
}

export interface SessionRequest {
  readonly id: string;
}

export interface TerminalInputRequest extends SessionRequest {
  readonly data: string;
}

export interface TerminalResizeRequest extends SessionRequest {
  readonly size: TerminalSize;
}

export interface TerminalAckRequest extends SessionRequest {
  readonly chars: number;
}

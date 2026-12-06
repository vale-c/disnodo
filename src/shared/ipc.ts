import type { CommandId } from './keymap';
import type { TerminalEvent, TerminalSize } from './terminal';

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
  workspaceCurrent: 'workspace:current',
  appToggleDevTools: 'app:toggle-dev-tools',
  /** Runtime → renderer: run an application command (a shortcut pressed in a native view). */
  appCommand: 'app:command',
  previewState: 'preview:state',
  previewCapture: 'preview:capture',
  previewSetBounds: 'preview:set-bounds',
  previewReload: 'preview:reload',
  previewToggleDevTools: 'preview:toggle-dev-tools',
  /** Runtime → renderer: the preview state changed; query it again. */
  previewChanged: 'preview:changed',
} as const;

/** The directory terminals open in, until workspaces are modelled (M1). */
export interface WorkspaceSummary {
  readonly name: string;
  /** Absolute path with the home directory abbreviated to `~`. */
  readonly displayPath: string;
}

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

/** Payloads the runtime sends to the renderer, by channel. */
export interface RendererEvents {
  [channels.terminalEvent]: TerminalEvent;
  [channels.terminalChanged]: undefined;
  [channels.previewChanged]: undefined;
  [channels.appCommand]: CommandId;
}

import type { TerminalSessionId } from './terminal';
import type { ProjectId } from './workspace';

declare const attachmentId: unique symbol;
export type AttachmentId = string & { readonly [attachmentId]: true };

export type AttachmentTarget =
  | {
      readonly kind: 'draft';
      readonly projectId: ProjectId | null;
      readonly draftId?: string | undefined;
    }
  | { readonly kind: 'terminal'; readonly sessionId: TerminalSessionId };

export interface Attachment {
  readonly id: AttachmentId;
  readonly name: string;
  readonly kind: 'image' | 'file';
  readonly thumbnail?: string;
}

export type AttachmentInput =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'screenshot'; readonly bytes: Uint8Array };

export type AttachmentPaste =
  | { readonly kind: 'files'; readonly items: Attachment[] }
  | { readonly kind: 'text'; readonly text: string };

export function terminalPasteShortcut(event: {
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly key: string;
}): boolean {
  return event.ctrlKey && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'v';
}

export const attachmentLimit = 12;
export const screenshotBytes = 24 * 1024 * 1024;

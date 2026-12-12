/// <reference lib="dom" />

import { webUtils } from 'electron';
import {
  attachmentLimit,
  screenshotBytes,
  terminalPasteShortcut,
  type AttachmentInput,
} from '../shared/attachments';
import type { DisnodoApi, ipc } from '../shared/ipc';

export function attachmentTransfer(
  prepare: NonNullable<typeof ipc.attachments.prepare.call>,
): DisnodoApi['attachTransfer'] {
  let transfer: { readonly event: Event; readonly files: File[] } | undefined;

  const capture = (event: Event, files: FileList | undefined) => {
    if (!event.isTrusted || !files?.length) return;
    const captured = { event, files: Array.from(files) };
    transfer = captured;
    setTimeout(() => {
      if (transfer === captured) transfer = undefined;
    }, 0);
  };
  window.addEventListener(
    'paste',
    (event) => {
      capture(event, event.clipboardData?.files);
    },
    true,
  );
  window.addEventListener(
    'drop',
    (event) => {
      capture(event, event.dataTransfer?.files);
    },
    true,
  );

  return async (target) => {
    // The request must come from the handler of the same native event.
    const current = transfer;
    if (!current || current.event.eventPhase === Event.NONE) {
      return { ok: false, error: 'There are no files in this paste or drop.' };
    }
    transfer = undefined;
    try {
      if (current.files.length > attachmentLimit)
        throw new Error(`Attach up to ${attachmentLimit} files at a time.`);
      let bytes = 0;
      const inputs: AttachmentInput[] = [];
      for (const file of current.files) {
        const path = webUtils.getPathForFile(file);
        if (path) {
          inputs.push({ kind: 'path', path });
          continue;
        }
        if (current.event.type !== 'paste' || file.type !== 'image/png' || file.size === 0)
          throw new Error('This item is not a local file or a clipboard screenshot.');
        bytes += file.size;
        if (bytes > screenshotBytes) throw new Error('The pasted images exceed 24 MB.');
        inputs.push({ kind: 'screenshot', bytes: new Uint8Array(await file.arrayBuffer()) });
      }
      return await prepare(target, inputs);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
}

export function attachmentClipboard(
  paste: DisnodoApi['attachClipboard'],
): DisnodoApi['attachClipboard'] {
  let keydown: KeyboardEvent | undefined;
  window.addEventListener(
    'keydown',
    (event) => {
      keydown = event.isTrusted && terminalPasteShortcut(event) ? event : undefined;
    },
    true,
  );
  return (sessionId) => {
    const event = keydown;
    keydown = undefined;
    if (event && event.eventPhase !== Event.NONE) return paste(sessionId);
    return Promise.resolve({ ok: false, error: 'Use the terminal paste shortcut.' });
  };
}

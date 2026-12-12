import { fileURLToPath } from 'node:url';
import { clipboard } from 'electron';
import { attachmentLimit, screenshotBytes, type AttachmentInput } from '@shared/attachments';
import { WorkspaceError } from '../core/workspace/errors';

export async function readAttachmentClipboard(): Promise<
  { kind: 'files'; inputs: AttachmentInput[] } | { kind: 'text'; text: string }
> {
  const items = await clipboard.read();
  for (const type of [
    'text/uri-list',
    'electron application/osclipboard;format="text/uri-list"',
    'electron application/osclipboard;format="x-special/gnome-copied-files"',
  ] as const) {
    const item = items.find(({ types }) => types.includes(type));
    if (!item) continue;
    const inputs = localFiles(await (await item.getType(type)).text());
    if (inputs.length > 0) return { kind: 'files', inputs };
  }

  const image = items.find(({ types }) => types.includes('image/png'));
  if (image) {
    const blob = await image.getType('image/png');
    if (blob.size > screenshotBytes) throw new WorkspaceError('The pasted images exceed 24 MB.');
    return {
      kind: 'files',
      inputs: [{ kind: 'screenshot', bytes: new Uint8Array(await blob.arrayBuffer()) }],
    };
  }
  const text = items.find(({ types }) => types.includes('text/plain'));
  return { kind: 'text', text: text ? await (await text.getType('text/plain')).text() : '' };
}

function localFiles(data: string): AttachmentInput[] {
  const inputs: AttachmentInput[] = [];
  for (const line of data.split(/\r?\n/)) {
    if (!line.startsWith('file://')) continue;
    try {
      inputs.push({ kind: 'path', path: fileURLToPath(line) });
    } catch {
      continue;
    }
    if (inputs.length > attachmentLimit)
      throw new WorkspaceError(`Attach up to ${attachmentLimit} files at a time.`);
  }
  return inputs;
}

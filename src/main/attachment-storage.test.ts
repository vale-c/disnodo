import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { AttachmentId } from '@shared/attachments';
import { AttachmentStorage } from './attachment-storage';

let folder: string | undefined;
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true });
});

// Sending an attachment refuses a path that resolves elsewhere, so a pasted image would never send.
it('names a copy by its real path when the data folder is behind a symlink', async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'disnodo-attachments-')));
  await mkdir(join(folder, 'real'));
  await symlink(join(folder, 'real'), join(folder, 'link'));
  const id = randomUUID() as AttachmentId;
  const saved = await new AttachmentStorage(join(folder, 'link', 'attachments')).save(
    id,
    '.png',
    Buffer.from('png'),
  );
  expect(saved).toBe(join(folder, 'real', 'attachments', id, 'image.png'));
});

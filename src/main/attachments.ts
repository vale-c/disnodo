import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, open, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, sep } from 'node:path';
import { nativeImage } from 'electron';
import {
  attachmentLimit,
  screenshotBytes,
  type Attachment,
  type AttachmentId,
  type AttachmentInput,
  type AttachmentTarget,
} from '@shared/attachments';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId } from '@shared/workspace';
import { WorkspaceError } from '../core/workspace/errors';
import type { AttachmentStorage } from './attachment-storage';

export interface AttachmentPage {
  open: boolean;
}

interface Scope {
  readonly page: AttachmentPage;
  readonly target: AttachmentTarget;
  readonly active: () => boolean;
}

interface Prepared {
  readonly descriptor: Attachment;
  readonly path: string;
  readonly owner: 'original' | 'copy';
}

type Entry = Prepared & Scope;

const maxPath = 4_096;
const maxFileBytes = 128 * 1024 * 1024;
const imageFormats = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif']);
const controlCharacter = /\p{Cc}/u;

export class Attachments {
  readonly #storage: AttachmentStorage;
  readonly #temp: string;
  readonly #drafts = new Map<AttachmentId, Entry>();
  readonly #busy = new Set<Entry>();

  constructor(storage: AttachmentStorage, temp: string) {
    this.#storage = storage;
    this.#temp = temp;
  }

  async prepare(
    scope: Scope,
    inputs: readonly AttachmentInput[],
    source: 'picker' | 'transfer',
  ): Promise<Attachment[]> {
    const added: Prepared[] = [];
    try {
      const bytes = inputs.reduce(
        (total, input) => total + (input.kind === 'screenshot' ? input.bytes.byteLength : 0),
        0,
      );
      if (bytes > screenshotBytes) throw new WorkspaceError('The pasted images exceed 24 MB.');
      for (const input of inputs) {
        added.push(await this.#prepare(input, source));
      }
      const count = [...this.#drafts.values()].filter((entry) => matches(entry, scope)).length;
      if (!scope.active())
        throw new WorkspaceError('This attachment destination is no longer open.');
      if (count + added.length > attachmentLimit)
        throw new WorkspaceError(`Attach up to ${attachmentLimit} files.`);
      for (const item of added) this.#drafts.set(item.descriptor.id, { ...scope, ...item });
      return added.map(({ descriptor }) => descriptor);
    } catch (error) {
      await Promise.all(added.map((item) => this.#removeCopy(item)));
      throw error;
    }
  }

  async #prepare(input: AttachmentInput, source: 'picker' | 'transfer'): Promise<Prepared> {
    const id = randomUUID() as AttachmentId;
    if (input.kind === 'screenshot') {
      const bytes = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
      const thumbnail = screenshotThumbnail(bytes);
      const path = await this.#storage.save(id, '.png', bytes);
      return {
        descriptor: { id, name: 'Screenshot.png', kind: 'image', thumbnail },
        path,
        owner: 'copy',
      };
    }
    const name = basename(input.path);
    const path = await readableFile(input.path, name);
    const extension = extname(path).toLowerCase();
    const kind = imageFormats.has(extension) ? 'image' : 'file';
    const descriptor = { id, name, kind } as const;
    if (kind === 'image' && source === 'transfer' && (await this.#temporaryScreenshot(path))) {
      const bytes = await readTemporaryImage(path, name);
      return { descriptor, path: await this.#storage.save(id, extension, bytes), owner: 'copy' };
    }
    return { descriptor, path, owner: 'original' };
  }

  async #temporaryScreenshot(path: string): Promise<boolean> {
    // Older desktop screenshot tools offer a named image from the OS temporary directory.
    if (!/^screen[ _-]?(shot|capture)/i.test(basename(path))) return false;
    const temp = await realpath(this.#temp).catch(() => this.#temp);
    const rel = relative(temp, path);
    return rel !== '' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  }

  async use<T>(
    scope: Scope,
    ids: readonly AttachmentId[],
    use: (entries: Entry[]) => Promise<T>,
  ): Promise<T> {
    const entries = ids.map((id) => {
      const entry = this.#drafts.get(id);
      if (!entry || !matches(entry, scope) || this.#busy.has(entry))
        throw new WorkspaceError('An attachment is no longer available.');
      return entry;
    });
    for (const entry of entries) this.#busy.add(entry);
    try {
      await Promise.all(entries.map(validate));
      if (!scope.active())
        throw new WorkspaceError('This attachment destination is no longer open.');
      return await use(entries);
    } finally {
      for (const entry of entries) this.#busy.delete(entry);
      if (!scope.active()) await this.discard(scope, ids);
    }
  }

  deliver<T>(entries: Entry[], session: TerminalSessionId, send: () => T): T {
    const owned = entries
      .filter(({ owner }) => owner === 'copy')
      .map(({ descriptor }) => descriptor.id);
    const result = this.#storage.deliver(owned, session, send);
    for (const { descriptor } of entries) this.#drafts.delete(descriptor.id);
    return result;
  }

  close(session: TerminalSessionId): Promise<void> {
    return this.#storage.close(session);
  }

  async discard(scope: Scope, ids: readonly AttachmentId[]): Promise<void> {
    await Promise.all(
      ids.map(async (id) => {
        const entry = this.#drafts.get(id);
        if (entry && matches(entry, scope) && !this.#busy.has(entry)) await this.#discard(entry);
      }),
    );
  }

  dropPage(page: AttachmentPage): void {
    page.open = false;
    for (const entry of this.#drafts.values()) {
      if (entry.page === page && !this.#busy.has(entry)) void this.#discard(entry);
    }
  }

  dropForgottenDrafts(exists: (id: ProjectId | null) => boolean): void {
    for (const entry of this.#drafts.values()) {
      if (
        entry.target.kind === 'draft' &&
        !this.#busy.has(entry) &&
        !exists(entry.target.projectId)
      )
        void this.#discard(entry);
    }
  }

  #discard(entry: Entry): Promise<void> {
    this.#drafts.delete(entry.descriptor.id);
    return this.#removeCopy(entry);
  }

  async #removeCopy(item: Prepared): Promise<void> {
    if (item.owner === 'copy') await this.#storage.discard(item.descriptor.id);
  }
}

function matches(entry: Entry, scope: Scope): boolean {
  if (entry.page !== scope.page) return false;
  const { target } = entry;
  return target.kind === 'draft'
    ? scope.target.kind === 'draft' &&
        target.projectId === scope.target.projectId &&
        target.draftId === scope.target.draftId
    : scope.target.kind === 'terminal' && target.sessionId === scope.target.sessionId;
}

async function readableFile(path: string, name: string): Promise<string> {
  if (!isAbsolute(path) || path.length > maxPath || controlCharacter.test(path))
    throw new WorkspaceError('An attachment has an unsupported file path.');
  let resolved: string;
  let info;
  try {
    resolved = await realpath(path);
    info = await stat(resolved);
    await access(resolved, constants.R_OK);
  } catch {
    throw new WorkspaceError(`“${name}” is missing or unreadable.`);
  }
  if (resolved.length > maxPath || controlCharacter.test(resolved))
    throw new WorkspaceError('An attachment has an unsupported file path.');
  if (!info.isFile()) throw new WorkspaceError(`“${name}” is not a regular file.`);
  if (info.size > maxFileBytes) throw new WorkspaceError(`“${name}” exceeds 128 MB.`);
  return resolved;
}

export async function validate(item: Prepared): Promise<void> {
  if ((await readableFile(item.path, item.descriptor.name)) !== item.path)
    throw new WorkspaceError(`“${item.descriptor.name}” now points to a different file.`);
}

export const fileReference = ({ path }: Prepared): string => JSON.stringify(path);

async function readTemporaryImage(path: string, name: string): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size === 0 || info.size > screenshotBytes)
      throw new WorkspaceError(`“${name}” is empty or exceeds 24 MB.`);
    const bytes = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== bytes.length) throw new WorkspaceError(`“${name}” changed while being read.`);
    return bytes;
  } finally {
    await file.close();
  }
}

function screenshotThumbnail(bytes: Buffer): string {
  const signature = '89504e470d0a1a0a';
  if (
    bytes.length < 24 ||
    bytes.toString('hex', 0, 8) !== signature ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  )
    throw new WorkspaceError('The clipboard screenshot is not a PNG image.');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width === 0 || height === 0 || width * height > 32_000_000)
    throw new WorkspaceError('The clipboard screenshot exceeds 32 megapixels.');
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new WorkspaceError('The clipboard screenshot could not be opened.');
  return image.resize(width >= height ? { width: 96 } : { height: 96 }).toDataURL();
}

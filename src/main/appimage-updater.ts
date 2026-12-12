import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  closeSync,
  constants,
  copyFileSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { Socket } from 'node:net';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { AppImageUpdater } from 'electron-updater';

const elfMagic = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const appImageMagic = Buffer.from([0x41, 0x49, 0x02]);

function isAppImage(fd: number): boolean {
  const header = Buffer.alloc(11);
  return (
    fstatSync(fd).isFile() &&
    readSync(fd, header, 0, header.length, 0) === header.length &&
    header.subarray(0, 4).equals(elfMagic) &&
    header.subarray(8).equals(appImageMagic)
  );
}

export function runningAppImage(): string | undefined {
  const { APPDIR, APPIMAGE } = process.env;
  if (!APPDIR || !APPIMAGE || !isAbsolute(APPDIR) || !isAbsolute(APPIMAGE)) return undefined;
  try {
    const resources = relative(realpathSync(APPDIR), realpathSync(process.resourcesPath));
    if (resources === '..' || resources.startsWith(`..${sep}`) || isAbsolute(resources))
      return undefined;
    const image = realpathSync(APPIMAGE);
    const fd = openSync(image, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      return isAppImage(fd) ? image : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

export class AtomicAppImageUpdater extends AppImageUpdater {
  constructor(private readonly image: string) {
    super();
  }

  protected override doInstall(): boolean {
    try {
      const installer = this.installerPath;
      if (!installer || runningAppImage() !== this.image)
        throw new Error('The AppImage or its downloaded update is missing.');
      replaceAppImage(installer, this.image);
      return true;
    } catch (error) {
      // We call BaseUpdater.install directly so this app controls shutdown.
      this.quitAndInstallCalled = false;
      throw error;
    }
  }
}

function replaceAppImage(installer: string, image: string): void {
  // The upstream downloader has verified the installer. Put the copy on the target filesystem.
  const staged = join(dirname(image), `.disnodo-update-${randomUUID()}`);
  copyFileSync(installer, staged, constants.COPYFILE_EXCL);
  try {
    const fd = openSync(staged, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!isAppImage(fd)) throw new Error('The downloaded file is not an AppImage.');
      fchmodSync(fd, 0o755);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(staged, image);
  } catch (error) {
    rmSync(staged, { force: true });
    throw error;
  }
}

export async function relaunchAppImage(image: string): Promise<void> {
  // Chromium's relauncher can lose the ability to mount an AppImage. A Node child keeps it
  // and waits for EOF after authorization, so the old process can exit and release the lock.
  const child = spawn(
    '/bin/sh',
    [
      '-c',
      'read -r ready && [ "$ready" = restart ] || exit\nread -r _ || exec "$@"',
      '--',
      image,
      ...process.argv.slice(1),
    ],
    { cwd: dirname(image), detached: true, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  const pipe = child.stdin;
  child.unref();
  if (pipe instanceof Socket) pipe.unref();
  await once(child, 'spawn');
  await new Promise<void>((resolve, reject) => {
    pipe.once('error', reject);
    pipe.write('restart\n', (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

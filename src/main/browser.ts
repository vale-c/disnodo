import { shell } from 'electron';
import { WorkspaceError } from '../core/workspace/errors';
import { webAddress } from '@shared/web-address';

/** The one way out to the default browser: only http and https, as parsed here, not as given. */
export async function openInBrowser(raw: string): Promise<void> {
  const address = webAddress(raw);
  if (address === undefined) throw new WorkspaceError('Disnodo opens only http and https links.');
  try {
    await shell.openExternal(address);
  } catch (error) {
    throw new WorkspaceError(
      `The browser did not open: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

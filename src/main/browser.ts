import { shell } from 'electron';
import { WorkspaceError } from '../core/workspace/errors';
import { webAddress } from '@shared/web-address';

/**
 * The one way anything leaves Disnodo for the default browser. Whatever asks, a link printed
 * in a terminal or a workspace's page, only an `http` or `https` address is handed over, and
 * it is the address as parsed here, not the text that came in.
 */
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

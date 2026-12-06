import { useEffect, useState } from 'react';
import { outputLimit, type WorkspaceId } from '@shared/workspace';

interface Output {
  readonly id: WorkspaceId;
  readonly text: string;
}

/**
 * A workspace's setup and service output as raw text, following it as it
 * grows. Like the runtime, it keeps only the last `outputLimit` characters.
 */
export function useWorkspaceOutput(id: WorkspaceId | undefined): string {
  const [output, setOutput] = useState<Output>();

  useEffect(() => {
    if (!id) return;
    const api = window.disnodo.workspaces;
    let current = true;
    let end = 0;
    let text = '';
    let pulling = false;
    let again = false;

    const pull = async () => {
      if (pulling) {
        again = true;
        return;
      }
      pulling = true;
      do {
        again = false;
        const slice = await api.output(id, end);
        if (!current) return;
        if (slice.end < end) {
          // A new environment replaced the one this text came from.
          end = 0;
          text = '';
          again = true;
          continue;
        }
        // When older text was dropped, the slice starts after what was read.
        text = (slice.start === end ? text + slice.text : slice.text).slice(-outputLimit);
        end = slice.end;
      } while (again);
      pulling = false;
      setOutput({ id, text });
    };

    const stop = api.onOutput((changed) => {
      if (changed === id) void pull();
    });
    void pull();
    return () => {
      current = false;
      stop();
    };
  }, [id]);

  return output && output.id === id ? output.text : '';
}

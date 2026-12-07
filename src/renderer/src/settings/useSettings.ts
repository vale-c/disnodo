import { useEffect, useState } from 'react';
import type { SettingsChange } from '../../../preload/api';
import type { Settings } from '@shared/settings';

const initial: Settings = { theme: 'system', agent: null, agentArgs: { claude: '', codex: '' } };

/** The runtime's settings, and a way to change them that answers with an error or nothing. */
export function useSettings(): {
  readonly settings: Settings;
  readonly change: (change: SettingsChange) => Promise<string | undefined>;
} {
  const [settings, setSettings] = useState(initial);
  useEffect(() => {
    let current = true;
    void window.disnodo.settings.get().then((read) => {
      if (current) setSettings(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const [change] = useState(() => async (update: SettingsChange) => {
    const result = await window.disnodo.settings.set(update);
    if (!result.ok) return result.error;
    setSettings(result.value);
    return undefined;
  });
  return { settings, change };
}

import { useEffect, useState } from 'react';
import type { SettingsChange } from '../../../preload/api';
import { defaultNotify, type Settings } from '@shared/settings';
import { currentAppearance, setAppearance } from '../theme';

const initial: Settings = {
  theme: 'system',
  agent: null,
  agentArgs: {},
  agentLaunch: {},
  appearance: currentAppearance(),
  notify: defaultNotify,
  persistentSessions: { on: false },
};

/** The runtime's settings, and a way to change them that answers with an error or nothing. */
export function useSettings(): {
  readonly settings: Settings;
  readonly change: (change: SettingsChange) => Promise<string | undefined>;
} {
  const [settings, setSettings] = useState(initial);
  useEffect(() => {
    let current = true;
    void window.disnodo.settings.get().then((read) => {
      if (!current) return;
      setSettings(read);
      setAppearance(read.appearance);
    });
    return () => {
      current = false;
    };
  }, []);
  const [change] = useState(() => async (update: SettingsChange) => {
    const result = await window.disnodo.settings.set(update);
    if (!result.ok) return result.error;
    setSettings(result.value);
    setAppearance(result.value.appearance);
    return undefined;
  });
  return { settings, change };
}

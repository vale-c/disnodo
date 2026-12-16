import { useLayoutEffect, useState } from 'react';
import type { Appearance } from '@shared/appearance';
import type { SettingsChange } from '@shared/ipc';
import { themeIdFor, themePalette } from '@shared/themes';
import { accountCommands } from '../accounts/account-commands';
import { useAccounts } from '../accounts/useAccounts';
import { assignTheme, themeChoices } from '../settings/theme-choices';
import { previewTheme, useSavedScheme } from '../theme';
import { CommandPalette, type PaletteCommand, type PaletteWords } from './CommandPalette';

const themeWords: PaletteWords = {
  label: 'Change theme',
  placeholder: 'Search themes…',
  list: 'Themes',
  empty: 'No matching themes',
  accept: 'Apply',
  dismiss: 'Cancel',
};

export function AppPalette({
  open,
  onClose,
  commands,
  appearance,
  onChange,
  onManageAccounts,
  onSwitched,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly commands: readonly PaletteCommand[];
  readonly appearance: Appearance;
  readonly onChange: (update: SettingsChange) => Promise<string | undefined>;
  readonly onManageAccounts: () => void;
  readonly onSwitched: (notice: { tone: 'done' | 'failure'; text: string }) => void;
}) {
  const accounts = useAccounts();
  const [choosingTheme, setChoosingTheme] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const scheme = useSavedScheme();
  const active = themeIdFor(appearance, scheme);
  const { themeLibrary, accent } = appearance;
  const close = () => {
    setChoosingTheme(false);
    setError(undefined);
    onClose();
  };

  useLayoutEffect(() => {
    if (choosingTheme)
      return () => {
        previewTheme();
      };
  }, [choosingTheme]);

  async function apply(id: string) {
    if (id === active) {
      close();
      return;
    }
    setSaving(true);
    try {
      const problem = await onChange({ appearance: assignTheme(id, scheme) });
      if (problem) setError(problem);
      else close();
    } catch {
      setError('The theme settings could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const themes = themeChoices(scheme, themeLibrary)
    .filter(({ mode }) => mode === scheme)
    .sort((a, b) => Number(b.id === active) - Number(a.id === active))
    .map(({ id, name }) => ({
      id,
      title: name,
      note: id === active ? 'Current' : undefined,
      keepOpen: true,
      run: () => void apply(id),
    }));

  return (
    <CommandPalette
      open={open}
      onClose={close}
      words={choosingTheme ? themeWords : undefined}
      busy={saving}
      error={error}
      onHighlight={
        choosingTheme
          ? (id) => {
              previewTheme(
                id && id !== active
                  ? { palette: themePalette(id, scheme, themeLibrary), scheme, accent }
                  : undefined,
              );
            }
          : undefined
      }
      commands={
        choosingTheme
          ? themes
          : [
              ...commands,
              ...accountCommands(accounts, onManageAccounts, onSwitched),
              {
                id: 'theme.change',
                title: 'Change theme',
                keywords: 'appearance color colour themes scheme',
                keepOpen: true,
                run: () => {
                  setChoosingTheme(true);
                },
              },
            ]
      }
    />
  );
}

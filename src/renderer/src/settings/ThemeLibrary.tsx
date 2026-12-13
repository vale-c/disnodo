import { Check } from 'lucide-react';
import { useId } from 'react';
import type { Appearance } from '@shared/appearance';
import type { ColourScheme } from '@shared/theme-file';
import { themeIdFor, themePalette } from '@shared/themes';
import { Button } from '../ui/Button';
import { themeChoices } from './theme-choices';
import { ThemeSwatch } from './ThemeSwatch';
import styles from './ThemePicker.module.css';

const themeGroups = [
  { id: 'core', label: 'Core' },
  { id: 'atmospheric', label: 'Atmospheric' },
  { id: 'installed', label: 'Installed' },
] as const;

export function ThemeLibrary({
  appearance,
  scheme,
  selected,
  disabled,
  onSelect,
}: {
  readonly appearance: Appearance;
  readonly scheme: ColourScheme;
  readonly selected: string | undefined;
  readonly disabled: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const { themeLibrary } = appearance;
  const choices = themeChoices(scheme, themeLibrary);
  const libraryId = useId();
  return (
    <div className={styles.shelf} aria-label="Theme library" role="group">
      {themeGroups.map(({ id: groupId, label }) => {
        const groupChoices = choices.filter(({ group }) => group === groupId);
        if (groupChoices.length === 0) return null;
        const labelId = `${libraryId}-${groupId}`;
        return (
          <div key={groupId} role="group" aria-labelledby={labelId}>
            <h4 id={labelId} className={styles.groupLabel}>
              {label}
            </h4>
            <div className={styles.choices}>
              {groupChoices.map(({ id, name, mode }) => (
                <button
                  type="button"
                  className={styles.choice}
                  key={id}
                  aria-pressed={selected === id}
                  disabled={disabled}
                  title={name}
                  onClick={() => {
                    onSelect(id);
                  }}
                >
                  <ThemeSwatch palette={themePalette(id, mode, themeLibrary)} />
                  <span className={styles.choiceLabel}>
                    <span className={styles.choiceName}>{name}</span>
                    {themeIdFor(appearance, mode) === id && (
                      <Check className={styles.check} aria-label={`Assigned to ${mode} mode`} />
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ThemeRemoval({
  name,
  disabled,
  onCancel,
  onRemove,
}: {
  readonly name: string;
  readonly disabled: boolean;
  readonly onCancel: () => void;
  readonly onRemove: () => void;
}) {
  return (
    <div className={styles.removal} role="group" aria-label="Confirm theme removal">
      <span>Remove {name} from this library?</span>
      <div className={styles.tools}>
        <Button variant="quiet" disabled={disabled} onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={disabled} onClick={onRemove}>
          Remove
        </Button>
      </div>
    </div>
  );
}

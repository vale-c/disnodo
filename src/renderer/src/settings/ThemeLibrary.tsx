import { Check } from 'lucide-react';
import type { Appearance } from '@shared/appearance';
import type { ColourScheme } from '@shared/theme-file';
import { themeIdFor, themePalette } from '@shared/themes';
import { Button } from '../ui/Button';
import { themeChoices } from './theme-choices';
import { ThemeSwatch } from './ThemeSwatch';
import styles from './ThemePicker.module.css';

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
  const choices = themeChoices(scheme, themeIdFor(appearance, scheme), themeLibrary);
  return (
    <div className={styles.shelf} aria-label="Theme library" role="group">
      {choices.map(({ id, name, mode }) => (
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
          <span className={styles.choiceName}>{name}</span>
          {themeIdFor(appearance, mode) === id && (
            <Check className={styles.check} aria-label={`Assigned to ${mode} mode`} />
          )}
        </button>
      ))}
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

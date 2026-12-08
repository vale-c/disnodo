import { Select as Base } from '@base-ui/react/select';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';
import styles from './Select.module.css';

export interface SelectOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** A quieter word after the label, such as "default" or a shortcut. */
  readonly detail?: string;
  /** What the closed control shows when this option is chosen, where the label is too long. */
  readonly short?: string;
  /** A CSS font family to show the label in, for a list of fonts. */
  readonly font?: string;
  /** A small picture before the label, such as an agent's logo, shown in the list and when chosen. */
  readonly mark?: ReactNode;
}

interface SelectProps<Value extends string> {
  /** Names the control for assistive technology, such as "Model". */
  readonly label: string;
  readonly value: Value;
  readonly options: readonly SelectOption<Value>[];
  readonly onChange: (value: Value) => void;
  /** `chip` sits in a toolbar and shows only its value; `field` is a bordered form control. */
  readonly variant?: 'chip' | 'field';
  readonly icon?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  /** Where the keyboard goes when the list closes, such as the field the choice serves. */
  readonly returnFocus?: RefObject<HTMLElement | null> | undefined;
}

/**
 * A choice from a short list, drawn in the app's own surfaces in both appearances, where a native
 * list would draw the operating system's. Opens by pointer and by keys: Space, Enter or the arrows
 * open it, typing jumps to a match, and Esc closes it without a change.
 */
export function Select<Value extends string>(props: SelectProps<Value>) {
  const { label, value, options, onChange, variant = 'field', icon, disabled, returnFocus } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Base.Root
      value={value}
      items={options.map((option) => ({
        value: option.value,
        label: option.short ?? option.label,
      }))}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <Base.Trigger
        ref={trigger}
        className={variant === 'chip' ? styles.chip : styles.field}
        aria-label={label}
        title={variant === 'chip' ? label : undefined}
        onKeyDown={(event) => {
          // A closed list would take a letter as a choice and change it unseen. Where the
          // keyboard has somewhere to go back to, the letter goes there instead, as typed.
          const letter =
            event.key.length === 1 &&
            event.key !== ' ' &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey;
          if (!letter || !returnFocus?.current || trigger.current?.hasAttribute('data-popup-open'))
            return;
          event.preventBaseUIHandler();
          returnFocus.current.focus();
        }}
      >
        {options.find((option) => option.value === value)?.mark ?? icon}
        <Base.Value className={styles.value} />
        <Base.Icon className={styles.icon}>
          <ChevronsUpDown aria-hidden />
        </Base.Icon>
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner
          className={styles.positioner}
          sideOffset={4}
          align="start"
          alignItemWithTrigger={false}
        >
          <Base.Popup
            ref={popup}
            className={styles.popup}
            // Straight back where the keyboard belongs, unless it has already moved on, such as to
            // another list opened meanwhile.
            finalFocus={() => {
              const still = document.activeElement;
              const here =
                still === null ||
                still === document.body ||
                still === trigger.current ||
                popup.current?.contains(still) === true;
              return here ? (returnFocus?.current ?? true) : false;
            }}
          >
            <Base.List className={styles.list}>
              {options.map((option) => (
                <Base.Item key={option.value} value={option.value} className={styles.item}>
                  {option.mark}
                  <Base.ItemText
                    className={styles.itemText}
                    style={option.font ? { fontFamily: option.font } : undefined}
                  >
                    {option.label}
                  </Base.ItemText>
                  {option.detail && <span className={styles.detail}>{option.detail}</span>}
                  <Base.ItemIndicator className={styles.indicator}>
                    <Check aria-hidden />
                  </Base.ItemIndicator>
                </Base.Item>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

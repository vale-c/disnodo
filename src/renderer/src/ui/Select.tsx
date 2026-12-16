import { Select as Base } from '@base-ui/react/select';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';
import styles from './Select.module.css';

export interface SelectOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly detail?: string;
  /** Shown on the closed control instead of the label. */
  readonly short?: string;
  readonly font?: string;
  readonly mark?: ReactNode;
}

interface SelectProps<Value extends string> {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly SelectOption<Value>[];
  readonly onChange: (value: Value) => void;
  readonly variant?: 'chip' | 'field';
  readonly icon?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  /** Shortens before the choices beside it. */
  readonly yields?: boolean | undefined;
  /** Where the keyboard goes when the list closes. */
  readonly returnFocus?: RefObject<HTMLElement | null> | undefined;
}

export function Select<Value extends string>(props: SelectProps<Value>) {
  const { label, value, options, onChange, variant = 'field', icon, disabled, returnFocus } = props;
  const chosen = options.find((option) => option.value === value);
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
        title={variant === 'chip' ? `${label}: ${chosen?.label ?? value}` : undefined}
        data-yields={props.yields ? '' : undefined}
        onKeyDown={(event) => {
          // A closed list takes a letter as an unseen choice; send it to returnFocus.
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
        {chosen?.mark ?? icon}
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
            // Unless focus has already moved on, such as to another list opened meanwhile.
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

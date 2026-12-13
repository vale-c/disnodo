import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';
import styles from './SettingsDialog.module.css';

export function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <span className={styles.label}>{label}</span>
        {hint && <span className={styles.hint}>{hint}</span>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

export function Segmented<Value extends string>(props: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <RadioGroup
      className={styles.segmented}
      aria-label={props.label}
      value={props.value}
      onValueChange={(value) => {
        props.onChange(value);
      }}
    >
      {props.options.map((option) => (
        <Radio.Root
          key={option.value}
          render={<button />}
          nativeButton
          value={option.value}
          className={styles.segment}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import styles from './RenameField.module.css';

interface RenameFieldProps {
  readonly label: string;
  readonly name: string;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
  /** False when the text is refused; the field then stays. */
  readonly onCommit: (text: string) => boolean;
  readonly onEnd: (ending: 'done' | 'focus-left') => void;
}

/** A name edited where it is read: `Enter` commits, `Esc` or leaving keeps the old name. */
export function RenameField(props: RenameFieldProps) {
  const { label, name, placeholder, className, onCommit, onEnd } = props;
  // A title that changes mid-edit must not replace what was typed.
  const [text, setText] = useState(name);
  const [began] = useState(name);
  const [refused, setRefused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  // A removed field reports no blur.
  const onGone = useEffectEvent(() => {
    onEnd('focus-left');
  });
  useEffect(() => {
    const field = input.current;
    return () => {
      // Strict mode runs this once on a field that stays.
      if (!field?.isConnected) onGone();
    };
  }, []);

  return (
    <input
      ref={input}
      className={className ? `${styles.field} ${className}` : styles.field}
      type="text"
      aria-label={label}
      aria-invalid={refused || undefined}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      maxLength={200}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        setRefused(false);
      }}
      onKeyDown={(event) => {
        // No key typed here is a shortcut for the row, the tree or the terminal.
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          onEnd('done');
        } else if (event.key === 'Enter') {
          event.preventDefault();
          if (text.trim() === began.trim()) onEnd('done');
          else setRefused(!onCommit(text));
        }
      }}
      onBlur={(event) => {
        // The window lost focus, not the field: the edit waits.
        if (document.activeElement === event.currentTarget) return;
        onEnd('focus-left');
      }}
    />
  );
}

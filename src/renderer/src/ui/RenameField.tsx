import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import styles from './RenameField.module.css';

interface RenameFieldProps {
  /** Names the field, such as "Name of fix-login". */
  readonly label: string;
  /** The name as it is read now. The edit starts from it. */
  readonly name: string;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
  /** The voice the name is read in, so the field sets it in the same type. */
  readonly voice?: 'name' | undefined;
  /** Called once the field holds the keyboard, with what held it before. */
  readonly onTook: (from: Element | null) => void;
  /** Takes the text as the new name. False when it is refused; the field then stays. */
  readonly onCommit: (text: string) => boolean;
  /** The edit ended without a new name: `Esc`, the same text, or the keyboard left. */
  readonly onEnd: (ending: 'done' | 'focus-left') => void;
}

/**
 * A name edited where it is read. `Enter` keeps the new name, and `Esc` or leaving the field
 * keeps the old one. While it holds the keyboard, no key reaches anything else.
 */
export function RenameField(props: RenameFieldProps) {
  const { label, name, placeholder, className, voice, onTook, onCommit, onEnd } = props;
  // Set once: a title that changes while it is edited must not replace what was typed.
  const [text, setText] = useState(name);
  const [began] = useState(name);
  const [refused, setRefused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const took = useEffectEvent(onTook);
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    took(document.activeElement);
    field.focus();
    field.select();
  }, []);

  // A row that goes away takes its field with it, and no blur is reported for it.
  const onGone = useEffectEvent(() => {
    onEnd('focus-left');
  });
  useEffect(
    () => () => {
      onGone();
    },
    [],
  );

  return (
    <input
      ref={input}
      className={className ? `${styles.field} ${className}` : styles.field}
      type="text"
      data-voice={voice}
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
        // Nothing typed here is a key for the row, the tree or the terminal.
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
        // The window lost the keyboard, not the field: the edit waits for it to come back.
        if (document.activeElement === event.currentTarget) return;
        onEnd('focus-left');
      }}
    />
  );
}

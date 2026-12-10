import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { localAddress, type PreviewState } from '@shared/preview';
import { shortcutLabel } from '../platform';
import { Glyph, type GlyphState } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import styles from './RunPane.module.css';

interface AddressBarProps {
  readonly preview: PreviewState | null | undefined;
  readonly status: { readonly glyph: GlyphState; readonly text: string; readonly label: string };
  readonly focusRequested: boolean;
  readonly onFocused: () => void;
  readonly onOpen: () => void;
}

export function AddressBar(props: AddressBarProps) {
  const { preview, status, focusRequested, onFocused, onOpen } = props;
  const api = window.disnodo.preview;
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const url = preview?.url ?? preview?.target ?? null;
  const target = Boolean(preview?.target);

  useEffect(() => {
    if (!focusRequested) return;
    input.current?.focus();
    onFocused();
  }, [focusRequested, onFocused]);

  const [glyph, label]: [GlyphState, string] = !target
    ? [status.glyph, status.label]
    : preview?.error
      ? ['failure', 'failed to load']
      : preview?.loading
        ? ['active', 'loading']
        : ['live', 'loaded'];

  const submit = () => {
    const address = localAddress(draft ?? (url ? displayUrl(url) : ''));
    if (!address) {
      setInvalid(true);
      return;
    }
    setDraft(undefined);
    setInvalid(false);
    input.current?.blur();
    onOpen();
    void api.open(address);
  };

  return (
    <>
      <IconButton label="Back" disabled={!preview?.canGoBack} onClick={() => void api.back()}>
        <ArrowLeft />
      </IconButton>
      <IconButton
        label="Forward"
        disabled={!preview?.canGoForward}
        onClick={() => void api.forward()}
      >
        <ArrowRight />
      </IconButton>
      <IconButton
        label="Reload"
        shortcut={shortcutLabel('preview.reload')}
        disabled={!target}
        onClick={() => void api.reload()}
      >
        <RotateCw />
      </IconButton>
      <label className={styles.urlField} data-invalid={invalid ? '' : undefined}>
        <Glyph state={glyph} label={label} />
        <input
          ref={input}
          className={styles.url}
          aria-label="Address"
          aria-invalid={invalid}
          title={
            invalid
              ? 'The preview opens local addresses only: localhost, 127.0.0.1 or [::1]'
              : (url ?? status.text)
          }
          spellCheck={false}
          autoComplete="off"
          placeholder="Enter a local address, such as localhost:3000"
          value={draft ?? (url ? displayUrl(url) : '')}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          onBlur={() => {
            setDraft(undefined);
            setInvalid(false);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit();
            if (event.key === 'Escape') {
              event.stopPropagation();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
    </>
  );
}

/** "localhost:5173/settings" from a full URL. */
export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

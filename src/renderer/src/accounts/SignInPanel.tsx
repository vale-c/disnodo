import { useState } from 'react';
import type { SignIn } from '@shared/accounts';
import { agentName } from '@shared/agents';
import { Button } from '../ui/Button';
import styles from './Accounts.module.css';

export function SignInPanel({
  signIn: { agent, adding, state, output, link, asksCode },
  onRetry,
}: {
  readonly signIn: SignIn;
  readonly onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState('');
  const api = window.disnodo;
  const failed = state === 'failed';
  return (
    <div className={styles.signIn} role="group" aria-label={`${agentName(agent)} sign-in`}>
      <p className={styles.signInTitle} role="status" data-attention={failed || undefined}>
        {failed
          ? 'The sign-in did not finish.'
          : state === 'checking'
            ? 'Checking the sign-in…'
            : link
              ? 'Finish in your browser'
              : `Starting ${agentName(agent)}…`}
      </p>
      {!failed && link && (
        <p className={styles.note}>
          {adding
            ? 'The page signs in whoever your browser is signed in as. For someone else, copy the link into a private window.'
            : 'If no page opened, open it here.'}
        </p>
      )}
      {output && <pre className={styles.output}>{output}</pre>}
      {!failed && asksCode && (
        <form
          className={styles.code}
          onSubmit={(event) => {
            event.preventDefault();
            if (!code.trim()) return;
            void api.accounts.answer(code.trim());
            setCode('');
          }}
        >
          <input
            className={styles.codeField}
            type="password"
            aria-label="Code from the page"
            placeholder="Code, if the page shows one"
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
          <Button type="submit" className={styles.small} disabled={!code.trim()}>
            Send
          </Button>
        </form>
      )}
      <div className={styles.signInActions}>
        {failed ? (
          <Button className={styles.small} onClick={onRetry}>
            Try again
          </Button>
        ) : (
          link && (
            <>
              <Button className={styles.small} onClick={() => void api.openLink(link)}>
                Open page
              </Button>
              <Button
                className={styles.small}
                onClick={() => {
                  void navigator.clipboard.writeText(link).then(() => {
                    setCopied(true);
                  });
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </>
          )
        )}
        <Button
          variant="quiet"
          className={styles.small}
          onClick={() => void api.accounts.cancelSignIn()}
        >
          {failed ? 'Dismiss' : 'Cancel'}
        </Button>
      </div>
    </div>
  );
}

import { Button } from '../ui/Button';
import styles from '../workspace/Placeholder.module.css';

interface WelcomeProps {
  /** What the last action said: why it failed, or what it did. */
  readonly notice: { readonly tone: 'failure' | 'done'; readonly text: string } | undefined;
  readonly onAddProject: () => void;
}

/** The first run: nothing to show until there is a project. */
export function Welcome({ notice, onAddProject }: WelcomeProps) {
  return (
    <main className={styles.welcome}>
      <div className={styles.view}>
        <h1 className={styles.title}>Add a project</h1>
        <p className={styles.detail}>
          Open a repository on this computer, clone one, or start a new one. Each workspace gets its
          own worktree and branch, so your checkout stays as it is.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onAddProject}>
            Add a project…
          </Button>
        </div>
        {notice?.tone === 'failure' && (
          <p className={styles.error} role="alert">
            {notice.text}
          </p>
        )}
        {notice?.tone === 'done' && (
          <p className={styles.detail} role="status">
            {notice.text}
          </p>
        )}
      </div>
    </main>
  );
}

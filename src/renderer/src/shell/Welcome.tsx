import { Button } from '../ui/Button';
import styles from '../workspace/Placeholder.module.css';

interface WelcomeProps {
  readonly error: string | undefined;
  readonly onAddProject: () => void;
}

/** The first run: nothing to show until there is a project. */
export function Welcome({ error, onAddProject }: WelcomeProps) {
  return (
    <main className={styles.welcome}>
      <div className={styles.view}>
        <h1 className={styles.title} data-voice="label">
          Add a project
        </h1>
        <p className={styles.detail}>
          Choose any folder in a Git repository. Each workspace gets its own worktree and branch, so
          your checkout stays as it is.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onAddProject}>
            Choose folder…
          </Button>
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}

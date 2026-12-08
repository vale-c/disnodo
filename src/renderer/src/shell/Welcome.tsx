import { ChevronRight, FolderGit2, FolderOpen, GitBranchPlus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AgentInfo } from '@shared/agents';
import { AgentLogo } from '../ui/AgentLogo';
import styles from './Welcome.module.css';

interface WelcomeProps {
  /** What the last action said: why it failed, or what it did. */
  readonly notice: { readonly tone: 'failure' | 'done'; readonly text: string } | undefined;
  readonly agents: readonly AgentInfo[];
  readonly onOpenFolder: () => void;
  readonly onClone: () => void;
  readonly onCreate: () => void;
}

/** The first run: one thing to do, which is to point Disnodo at a project. */
export function Welcome({ notice, agents, onOpenFolder, onClone, onCreate }: WelcomeProps) {
  const shown = agents.slice(0, 5);
  const named = agents.slice(0, 2);
  return (
    <main className={styles.welcome}>
      <div className={styles.view}>
        <svg className={styles.mark} viewBox="0.5 0 16 16" aria-hidden>
          <path
            fill="currentColor"
            d="M1 11V6.5A5.5 5.5 0 0 1 12 6.5V9H9V6.5A2.5 2.5 0 0 0 4 6.5V11ZM16 5V9.5A5.5 5.5 0 0 1 5 9.5V7H8V9.5A2.5 2.5 0 0 0 13 9.5V5Z"
          />
        </svg>
        <h1 className={styles.title}>Start with a project</h1>
        <p className={styles.lede}>
          Give an agent a task and it works on its own branch, in its own folder. Your checkout
          stays exactly as it is.
        </p>
        <div className={styles.choices}>
          <Choice
            icon={<FolderOpen />}
            title="Open a folder"
            detail="A Git repository already on this computer"
            onClick={onOpenFolder}
            autoFocus
          />
          <Choice
            icon={<GitBranchPlus />}
            title="Clone a repository"
            detail="From a URL or GitHub owner/repo"
            onClick={onClone}
          />
          <Choice
            icon={<FolderGit2 />}
            title="Create a new project"
            detail="An empty repository, ready for a first task"
            onClick={onCreate}
          />
        </div>
        {notice?.tone === 'failure' && (
          <p className={styles.error} role="alert">
            {notice.text}
          </p>
        )}
        {notice?.tone === 'done' && (
          <p className={styles.note} role="status">
            {notice.text}
          </p>
        )}
        <p className={styles.agents}>
          {agents.length === 0 ? (
            'No coding agents found on your PATH yet. You can install one from Settings.'
          ) : (
            <>
              <span className={styles.logos} aria-hidden>
                {shown.map((agent) => (
                  <AgentLogo key={agent.id} agent={agent.id} name={agent.name} />
                ))}
              </span>
              Ready with {named.map((agent) => agent.name).join(agents.length > 2 ? ', ' : ' and ')}
              {agents.length > 2 && ` and ${agents.length - 2} more`}
            </>
          )}
        </p>
      </div>
    </main>
  );
}

function Choice(props: {
  icon: ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.choice}
      onClick={props.onClick}
      autoFocus={props.autoFocus}
    >
      <span className={styles.choiceIcon}>{props.icon}</span>
      <span className={styles.choiceText}>
        <span className={styles.choiceTitle}>{props.title}</span>
        <span className={styles.choiceDetail}>{props.detail}</span>
      </span>
      <ChevronRight aria-hidden className={styles.chevron} />
    </button>
  );
}

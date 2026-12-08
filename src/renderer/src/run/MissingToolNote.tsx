import { explainMissingTool, runsCommand, type MissingTool } from '@shared/missing-tool';
import type { RecipeDraft } from '@shared/workspace';
import styles from './RunPane.module.css';

/** The missing tool, when the recipe's setup or run command starts with it. */
export function missingFor(
  tool: MissingTool | null | undefined,
  recipe: Pick<RecipeDraft, 'setup' | 'run'>,
): MissingTool | null {
  if (!tool) return null;
  return runsCommand(recipe.setup, tool.command) || runsCommand(recipe.run, tool.command)
    ? tool
    : null;
}

/** Which command is missing, why the project wants it and the fix. Saving and editing stay open. */
export function MissingToolNote({ tool }: { readonly tool: MissingTool }) {
  const { problem, why, fix } = explainMissingTool(tool);
  return (
    <div className={styles.notice} role="note" aria-label={`${tool.command} not found`}>
      <p>
        <code>{tool.command}</code>
        {problem.slice(tool.command.length)}
        {why && ` ${why}`}
      </p>
      <p className={styles.noticeFix}>{withCode(fix, 'corepack enable')}</p>
    </div>
  );
}

function withCode(text: string, command: string) {
  const at = text.indexOf(command);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <code>{command}</code>
      {text.slice(at + command.length)}
    </>
  );
}

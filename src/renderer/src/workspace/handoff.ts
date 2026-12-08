import type {
  ChangedFile,
  PullRequestInfo,
  WorkspaceChanges,
  WorkspaceCommits,
} from '@shared/workspace';

/** Files listed by name in the note; past this, the rest are counted. */
const fileLimit = 40;

/** What Disnodo saw of the workspace when the handoff was asked for. Unread parts are null. */
export interface ObservedWorkspace {
  readonly branch: string;
  readonly changes: WorkspaceChanges | null;
  readonly commits: WorkspaceCommits | null;
  readonly pr: PullRequestInfo | undefined;
  readonly at: Date;
}

/** The sections the developer fills in. They start empty: nothing is taken from the session. */
const noteSections = ['Objective', 'Done', 'Left', 'Open questions'];

/**
 * The note a handoff starts with: one line saying where it comes from, the workspace facts
 * Disnodo observed, and empty sections for the developer's own words.
 */
export function handoffNote(from: string, observed: ObservedWorkspace): string {
  const header =
    `Handoff from ${from}, in this same workspace. Disnodo observed the workspace facts at ` +
    `${stamp(observed.at)}; the other sections are the developer's note. Take both as context, ` +
    `not as verified fact.`;
  return [
    header,
    '',
    '## Workspace (observed by Disnodo)',
    ...workspaceFacts(observed),
    ...noteSections.flatMap((title) => ['', `## ${title}`, '']),
  ].join('\n');
}

function workspaceFacts({ branch, changes, commits, pr }: ObservedWorkspace): string[] {
  const base = changes?.base ?? commits?.base;
  const lines = [`- Branch: ${branch}${base ? `, from ${base}` : ''}`];
  if (commits) {
    lines.push(`- Commits since ${commits.base}: ${commits.total}`);
    lines.push(...commits.commits.map(({ hash, subject }) => `  - ${hash} ${subject}`));
    const more = commits.total - commits.commits.length;
    if (more > 0) lines.push(`  - and ${more} older`);
  }
  if (changes) {
    const files = changes.fileCount === 1 ? '1 file' : `${changes.fileCount} files`;
    lines.push(
      changes.fileCount === 0
        ? `- Changed against ${changes.base}: nothing`
        : `- Changed against ${changes.base}, committed or not: ${files}, ` +
            `+${changes.additions} -${changes.deletions}`,
    );
    lines.push(...changes.files.slice(0, fileLimit).map((file) => `  - ${fileLine(file)}`));
    const more = changes.files.length - fileLimit;
    if (more > 0) lines.push(`  - and ${more} more`);
  }
  if (pr) lines.push(`- Pull request: ${pullRequestLine(pr)}`);
  return lines;
}

function fileLine({ path, oldPath, status, additions, deletions }: ChangedFile): string {
  const name = oldPath ? `${oldPath} -> ${path}` : path;
  const counts =
    additions === null || deletions === null ? 'binary' : `+${additions} -${deletions}`;
  return status === 'modified' || status === 'renamed'
    ? `${name} ${counts}`
    : `${name} (${status}) ${counts}`;
}

function pullRequestLine({ number, url, state, draft, checks, review }: PullRequestInfo): string {
  const facts: string[] = [draft && state === 'open' ? 'draft' : state];
  if (checks !== 'none') facts.push(`checks ${checks}`);
  if (review) facts.push(review);
  return `#${number}, ${facts.join(', ')} (${url})`;
}

/** Local time to the minute, which is as close as the facts need to be placed. */
function stamp(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ` +
    `${two(at.getHours())}:${two(at.getMinutes())}`
  );
}

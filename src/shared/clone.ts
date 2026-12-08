/** A repository to clone: the URL Git is given and the folder name it gets. */
export interface CloneTarget {
  readonly url: string;
  readonly name: string;
}

/**
 * Reads what was pasted as a repository: an https or ssh URL, `git@host:owner/repo`, or the
 * GitHub shorthand `owner/repo`. Anything else, including text Git could read as an option,
 * is refused with undefined.
 */
export function cloneTarget(input: string): CloneTarget | undefined {
  const text = input.trim();
  if (!text || text.startsWith('-') || /\s/.test(text)) return undefined;
  let url: string;
  if (/^[\w.-]+\/[\w.-]+$/.test(text)) {
    url = `https://github.com/${text.replace(/\.git$/, '')}.git`;
  } else if (/^(https?|ssh|git):\/\/[^/]+\/.+/.test(text) || /^[\w.-]+@[\w.-]+:.+/.test(text)) {
    url = text;
  } else {
    return undefined;
  }
  const name = (url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '').replace(/\.git$/, '');
  if (!name || name === '.' || name === '..' || !/^[\w.-]+$/.test(name)) return undefined;
  return { url, name };
}

/**
 * Variables Git treats as local to a repository, as `git rev-parse
 * --local-env-vars` lists them. Inherited, they would point Git at another
 * repository or inject configuration into it.
 */
const gitLocalVariables = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
]);

/**
 * Variables that describe Disnodo's own runtime, plus the numbered entries
 * that GIT_CONFIG_COUNT refers to and the namespace Git works in.
 */
const hostOnlyVariable =
  /^(ELECTRON_|DISNODO_|NODE_ENV_ELECTRON_VITE$|CHROME_DESKTOP$|GIT_NAMESPACE$|GIT_CONFIG_(KEY|VALUE)_\d+$)/;

/** The environment a command started by Disnodo inherits from `base`. */
export function childEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !gitLocalVariables.has(key) && !hostOnlyVariable.test(key)) {
      env[key] = value;
    }
  }
  return env;
}

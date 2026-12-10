/** `git rev-parse --local-env-vars`: inherited, they would point Git at another repository or inject configuration. */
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

/** Disnodo's own runtime, plus the entries GIT_CONFIG_COUNT refers to and Git's namespace. */
const hostOnlyVariable =
  /^(ELECTRON_|DISNODO_|NODE_ENV_ELECTRON_VITE$|CHROME_DESKTOP$|GIT_NAMESPACE$|GIT_CONFIG_(KEY|VALUE)_\d+$)/;

export function childEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !gitLocalVariables.has(key) && !hostOnlyVariable.test(key)) {
      env[key] = value;
    }
  }
  return env;
}

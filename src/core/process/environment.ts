/**
 * Variables that describe Disnodo's own runtime, or would point Git at a
 * repository other than the working directory. Commands Disnodo starts never
 * inherit them.
 */
const hostOnlyVariable =
  /^(ELECTRON_|DISNODO_|NODE_ENV_ELECTRON_VITE$|CHROME_DESKTOP$|GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE)$)/;

/** The environment a command started by Disnodo inherits from `base`. */
export function childEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !hostOnlyVariable.test(key)) env[key] = value;
  }
  return env;
}

import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { RecipeDraft } from '@shared/workspace';

export const recipePath = '.disnodo/environment.json';

const recipeLimit = 64 * 1024;

/** What a reviewer could not see: control and format characters (bidi overrides), characters that draw nothing, and any blank but a plain space, which could pad a command out of sight. */
const hidden = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]|[^\S ]/u;

const visibleLine = (subject: string) =>
  z.string().refine((text) => !hidden.test(text), {
    error: `${subject} must be one line of visible text`,
  });

const recipeSchema = z
  .object({
    setup: visibleLine('setup').trim().min(1).optional(),
    run: visibleLine('run').trim().min(1).optional(),
    files: z.array(visibleLine('file paths').min(1)).default([]),
  })
  .strict();

function parseSchema(input: unknown): z.infer<typeof recipeSchema> {
  const result = recipeSchema.safeParse(input);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  if (!issue) throw new Error('The recipe is not valid');
  const prefix =
    issue.code === 'custom' || issue.path.length === 0 ? '' : `${issue.path.join('.')}: `;
  throw new Error(`${prefix}${issue.message}`, { cause: result.error });
}

export interface Recipe {
  readonly setup?: string | undefined;
  readonly run?: string | undefined;
  readonly files: readonly string[];
}

declare const approvedBrand: unique symbol;
/** A recipe the user approved, exactly as it will run. */
export type ApprovedRecipe = Recipe & { readonly [approvedBrand]: true };

export interface LoadedRecipe {
  readonly recipe: Recipe;
  /** Any change to the commands or files needs a new approval. */
  readonly fingerprint: string;
}

/** The hash of the file's exact bytes, or null when absent. */
export type RecipeRevision = string | null;

export class RecipeConflictError extends Error {}

/** Read from the trusted project root, never a workspace an agent could edit. `loaded` is undefined when there is none; a malformed recipe throws. */
export async function readRecipeFile(
  projectRoot: string,
): Promise<{ readonly revision: RecipeRevision; readonly loaded: LoadedRecipe | undefined }> {
  const text = await readRecipe(join(projectRoot, recipePath));
  if (text === undefined) return { revision: null, loaded: undefined };
  return { revision: revisionOf(text), loaded: parseRecipe(text) };
}

export async function recipeRevision(projectRoot: string): Promise<RecipeRevision> {
  const text = await readRecipe(join(projectRoot, recipePath));
  return text === undefined ? null : revisionOf(text);
}

function parseRecipe(text: string): LoadedRecipe {
  let parsed: z.infer<typeof recipeSchema>;
  try {
    parsed = parseSchema(JSON.parse(text));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${recipePath} is not a valid environment recipe: ${detail}`, { cause: error });
  }
  // Frozen: what was approved is what runs.
  const recipe: Recipe = Object.freeze({ ...parsed, files: Object.freeze([...parsed.files]) });
  return { recipe, fingerprint: fingerprintOf(recipe) };
}

function revisionOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function recipeFromDraft(draft: RecipeDraft): Recipe {
  const parsed = parseSchema({
    ...(draft.setup.trim() ? { setup: draft.setup } : {}),
    ...(draft.run.trim() ? { run: draft.run } : {}),
    files: draft.files.map((file) => file.trim()).filter(Boolean),
  });
  return { ...parsed, files: [...parsed.files] };
}

export function draftOf(recipe: Recipe): RecipeDraft {
  return { setup: recipe.setup ?? '', run: recipe.run ?? '', files: [...recipe.files] };
}

/** Writes the recipe only if the file is still at `expected`, by rename so a reader never sees half of it; the file and its directory may not be symlinks. */
export async function saveRecipe(
  projectRoot: string,
  recipe: Recipe,
  expected: RecipeRevision,
): Promise<LoadedRecipe> {
  const file = join(projectRoot, recipePath);
  const directory = dirname(file);
  try {
    if (!(await lstat(directory)).isDirectory()) {
      throw new Error(`${dirname(recipePath)} is not a plain directory`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await mkdir(directory);
  }
  if ((await recipeRevision(projectRoot)) !== expected) {
    throw new RecipeConflictError(`${recipePath} changed on disk since you opened it`);
  }
  const text = `${JSON.stringify(
    { setup: recipe.setup, run: recipe.run, files: recipe.files },
    null,
    2,
  )}\n`;
  const temporary = join(directory, `.environment.${randomUUID()}.tmp`);
  const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    // Accepted race: an editor that writes between the check and the rename loses that write.
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return parseRecipe(text);
}

export function setupFingerprintOf(recipe: Recipe): string {
  return createHash('sha256')
    .update(JSON.stringify([recipe.setup ?? null, recipe.files]))
    .digest('hex');
}

/** Read before anything is approved, so a symlink, device or oversized file is refused. */
async function readRecipe(file: string): Promise<string | undefined> {
  let handle: FileHandle;
  try {
    // NOFOLLOW refuses a symlink; NONBLOCK keeps a FIFO from blocking the open.
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ELOOP') throw new Error(`${recipePath} is not a regular file`, { cause: error });
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`${recipePath} is not a regular file`);
    const buffer = Buffer.alloc(recipeLimit + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      length += bytesRead;
      if (bytesRead === 0 || length === buffer.length) break;
    }
    if (length > recipeLimit) throw new Error(`${recipePath} is larger than 64 KiB`);
    return buffer.toString('utf8', 0, length);
  } finally {
    await handle.close();
  }
}

function fingerprintOf(recipe: Recipe): string {
  const canonical = JSON.stringify([recipe.setup ?? null, recipe.run ?? null, recipe.files]);
  return createHash('sha256').update(canonical).digest('hex');
}

export class RecipeApprovals {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  approved(projectId: string, loaded: LoadedRecipe): ApprovedRecipe | undefined {
    const row = this.#db
      .prepare('SELECT 1 FROM recipe_approvals WHERE project_id = ? AND fingerprint = ?')
      .get(projectId, loaded.fingerprint);
    return row ? (loaded.recipe as ApprovedRecipe) : undefined;
  }

  hasAny(projectId: string): boolean {
    return Boolean(
      this.#db
        .prepare('SELECT 1 FROM recipe_approvals WHERE project_id = ? LIMIT 1')
        .get(projectId),
    );
  }

  forget(projectId: string): void {
    this.#db.prepare('DELETE FROM recipe_approvals WHERE project_id = ?').run(projectId);
  }

  approve(projectId: string, loaded: LoadedRecipe): ApprovedRecipe {
    this.#db
      .prepare(
        'INSERT INTO recipe_approvals (project_id, fingerprint, approved_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      )
      .run(projectId, loaded.fingerprint, Date.now());
    return loaded.recipe as ApprovedRecipe;
  }
}

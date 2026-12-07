import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { RecipeDraft } from '@shared/workspace';

/** Where a project describes its environment, relative to its trusted root. */
export const recipePath = '.disnodo/environment.json';

/** Far more than any recipe needs; reading stops here. */
const recipeLimit = 64 * 1024;

/**
 * What a reviewer could not see: line breaks and other control characters,
 * format characters such as bidirectional overrides, characters that draw
 * nothing, and any blank but the plain space, which could pad the rest of a
 * command out of sight.
 */
const hidden = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]|[^\S ]/u;

const visibleLine = (subject: string) =>
  z.string().refine((text) => !hidden.test(text), {
    error: `${subject} must be one line of visible text`,
  });

const recipeSchema = z
  .object({
    /** Prepares a fresh workspace, e.g. installs dependencies. */
    setup: visibleLine('setup').trim().min(1).optional(),
    /** Starts the development service; receives PORT and DISNODO_PORT_* variables. */
    run: visibleLine('run').trim().min(1).optional(),
    /** Untracked files to copy from the project into each workspace, e.g. ".env". */
    files: z.array(visibleLine('file paths').min(1)).default([]),
  })
  .strict();

/** The recipe `input` describes; throws with the first problem, in words. */
function parseSchema(input: unknown): z.infer<typeof recipeSchema> {
  const result = recipeSchema.safeParse(input);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  if (!issue) throw new Error('The recipe is not valid');
  // Messages of our own name their subject.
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
/** A recipe the user has approved, exactly as it will run. */
export type ApprovedRecipe = Recipe & { readonly [approvedBrand]: true };

export interface LoadedRecipe {
  readonly recipe: Recipe;
  /** Identifies the recipe's exact commands and files; any change needs new approval. */
  readonly fingerprint: string;
}

/** The recipe file as last read: its exact bytes' hash, or null when absent. */
export type RecipeRevision = string | null;

/** A recipe changed on disk after the user last saw it. */
export class RecipeConflictError extends Error {}

/**
 * Reads the recipe from the project's trusted root, the main checkout, never
 * from a workspace an agent could edit. Undefined when the project has none.
 */
export async function loadRecipe(projectRoot: string): Promise<LoadedRecipe | undefined> {
  const text = await readRecipe(join(projectRoot, recipePath));
  return text === undefined ? undefined : parseRecipe(text);
}

/** The recipe and the revision it was read at; a malformed recipe throws. */
export async function readRecipeFile(
  projectRoot: string,
): Promise<{ readonly revision: RecipeRevision; readonly loaded: LoadedRecipe | undefined }> {
  const text = await readRecipe(join(projectRoot, recipePath));
  if (text === undefined) return { revision: null, loaded: undefined };
  return { revision: revisionOf(text), loaded: parseRecipe(text) };
}

/** The revision of the recipe file as it is now, valid or not. */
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
  // Frozen, so the value that was approved is exactly the value that runs.
  const recipe: Recipe = Object.freeze({ ...parsed, files: Object.freeze([...parsed.files]) });
  return { recipe, fingerprint: fingerprintOf(recipe) };
}

function revisionOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The recipe a draft describes; empty commands are left out. */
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

/**
 * Writes `recipe` to the project's recipe file, but only if the file is still
 * at `expected`, the revision the user edited. The file is replaced by a
 * rename, so a reader never sees half of it, and neither the file nor its
 * directory may be a symlink. Returns what was written, as read back.
 */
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

/** Identifies what setup depends on: its command and the files it copies. */
export function setupFingerprintOf(recipe: Recipe): string {
  return createHash('sha256')
    .update(JSON.stringify([recipe.setup ?? null, recipe.files]))
    .digest('hex');
}

/**
 * The recipe's text, read from a regular file and at most `recipeLimit`
 * bytes. Repository content is read before anything is approved, so a
 * symlink, device or oversized file is refused rather than read.
 */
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

/** Which recipe fingerprints each project's user has approved. */
export class RecipeApprovals {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The recipe, if this exact version was approved for the project. */
  approved(projectId: string, loaded: LoadedRecipe): ApprovedRecipe | undefined {
    const row = this.#db
      .prepare('SELECT 1 FROM recipe_approvals WHERE project_id = ? AND fingerprint = ?')
      .get(projectId, loaded.fingerprint);
    return row ? (loaded.recipe as ApprovedRecipe) : undefined;
  }

  /** Whether any version of the project's recipe was ever approved. */
  hasAny(projectId: string): boolean {
    return Boolean(
      this.#db
        .prepare('SELECT 1 FROM recipe_approvals WHERE project_id = ? LIMIT 1')
        .get(projectId),
    );
  }

  /** Drops every approval the project's recipes were given. */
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

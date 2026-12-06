import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

/** Where a project describes its environment, relative to its trusted root. */
export const recipePath = '.disnodo/environment.json';

/** Far more than any recipe needs; reading stops here. */
const recipeLimit = 64 * 1024;

const recipeSchema = z
  .object({
    /** Prepares a fresh workspace, e.g. installs dependencies. */
    setup: z.string().trim().min(1).optional(),
    /** Starts the development service; receives PORT and DISNODO_PORT_* variables. */
    run: z.string().trim().min(1).optional(),
    /** Untracked files to copy from the project into each workspace, e.g. ".env". */
    files: z.array(z.string().min(1)).default([]),
  })
  .strict();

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

/**
 * Reads the recipe from the project's trusted root, the main checkout, never
 * from a workspace an agent could edit. Undefined when the project has none.
 */
export async function loadRecipe(projectRoot: string): Promise<LoadedRecipe | undefined> {
  const text = await readRecipe(join(projectRoot, recipePath));
  if (text === undefined) return undefined;
  let parsed: z.infer<typeof recipeSchema>;
  try {
    parsed = recipeSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`${recipePath} is not a valid environment recipe`, { cause: error });
  }
  // Frozen, so the value that was approved is exactly the value that runs.
  const recipe: Recipe = Object.freeze({ ...parsed, files: Object.freeze([...parsed.files]) });
  return { recipe, fingerprint: fingerprintOf(recipe) };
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

  approve(projectId: string, loaded: LoadedRecipe): ApprovedRecipe {
    this.#db
      .prepare(
        'INSERT INTO recipe_approvals (project_id, fingerprint, approved_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      )
      .run(projectId, loaded.fingerprint, Date.now());
    return loaded.recipe as ApprovedRecipe;
  }
}

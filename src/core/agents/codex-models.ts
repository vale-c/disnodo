import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelChoice } from '@shared/agents';

/**
 * The models Codex offers in its own picker, from the list it caches in its home folder, each with
 * the effort levels it takes and whether it has fast mode. Empty when the cache is missing or unreadable: Codex then runs its
 * own default model.
 */
export async function codexModels(codexHome: string): Promise<ModelChoice[]> {
  let cache: unknown;
  try {
    cache = JSON.parse(await readFile(join(codexHome, 'models_cache.json'), 'utf8'));
  } catch {
    return [];
  }
  const models = (cache as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  return models.flatMap((entry: unknown): ModelChoice[] => {
    const model = entry as Record<string, unknown> | null;
    const slug = model?.['slug'];
    if (typeof slug !== 'string' || model?.['visibility'] !== 'list') return [];
    const name = typeof model['display_name'] === 'string' ? model['display_name'] : slug;
    const levels = Array.isArray(model['supported_reasoning_levels'])
      ? (model['supported_reasoning_levels'] as unknown[]).flatMap((level) => {
          const effort = (level as { effort?: unknown } | null)?.effort;
          return typeof effort === 'string' ? [effort] : [];
        })
      : [];
    const speeds = model['additional_speed_tiers'];
    const fast = Array.isArray(speeds) && speeds.includes('fast');
    return [{ id: slug, name, fast, ...(levels.length > 0 && { efforts: levels }) }];
  });
}

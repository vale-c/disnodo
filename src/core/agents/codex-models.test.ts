import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codexModels } from './codex-models';

let home: string | undefined;
afterEach(async () => {
  if (home) await rm(home, { recursive: true, force: true });
});

describe('codexModels', () => {
  it('says which models have fast mode, as Codex lists their speed tiers', async () => {
    home = await mkdtemp(join(tmpdir(), 'disnodo-codex-models-'));
    await writeFile(
      join(home, 'models_cache.json'),
      JSON.stringify({
        models: [
          { slug: 'gpt-fast', visibility: 'list', additional_speed_tiers: ['fast'] },
          { slug: 'gpt-plain', visibility: 'list', additional_speed_tiers: [] },
        ],
      }),
    );
    expect(await codexModels(home)).toEqual([
      { id: 'gpt-fast', name: 'gpt-fast', fast: true },
      { id: 'gpt-plain', name: 'gpt-plain', fast: false },
    ]);
  });
});

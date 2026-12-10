import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './database';
import { Preferences } from './preferences';

let folder: string;
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('Preferences', () => {
  it('keeps the last value set for a name across a restart', async () => {
    folder = await mkdtemp(join(tmpdir(), 'disnodo-preferences-'));
    const file = join(folder, 'state.db');
    let db = openDatabase(file);
    const preferences = new Preferences(db);
    expect(preferences.get('editor')).toBeUndefined();
    preferences.set('editor', 'vscode');
    preferences.set('editor', 'zed');
    db.close();

    db = openDatabase(file);
    expect(new Preferences(db).get('editor')).toBe('zed');
    db.close();
  });
});
